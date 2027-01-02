from __future__ import annotations

import json
import logging
import math
import os
import shlex
import subprocess
import tempfile
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from .config import Settings
from .db import Database
from .schemas import (
    Frame,
    PipelineMeta,
    QuarterChunkResult,
    Result,
    Scene,
    TacticalEventSuggestion,
)
from .storage import LocalStorage
from .tactics_geometry import (
    compute_extended_frame_metrics,
    consecutive_valid_run_length_at,
    consecutive_valid_run_lengths,
    find_consecutive_valid_windows,
    is_valid_10player_frame,
)
from .video import probe_mp4

logger = logging.getLogger(__name__)

_SAMPLING_INTERVAL_MS = 200
_MAX_FRAMES = 150
_WM18_MIN_VALID_FRAMES = 13
_MOCK_CAVEAT = (
    "업로드 영상을 추론한 결과가 아닌 합성(mock) 좌표입니다. "
    "WM-09 평가 기준에 따라 서비스 기본값을 유지합니다. "
    "가림 구간은 검토 필요로 표시되며 미검증 공 위치는 숨깁니다."
)

_DEFAULT_PLAYERS: list[dict[str, str]] = [
    {"id": "p01", "label": "1번", "role": "attack", "scene_slot": "A1"},
    {"id": "p02", "label": "2번", "role": "attack", "scene_slot": "A2"},
    {"id": "p03", "label": "3번", "role": "attack", "scene_slot": "A3"},
    {"id": "p04", "label": "4번", "role": "attack", "scene_slot": "A4"},
    {"id": "p05", "label": "5번", "role": "attack", "scene_slot": "A5"},
    {"id": "p06", "label": "1번", "role": "defense", "scene_slot": "B1"},
    {"id": "p07", "label": "2번", "role": "defense", "scene_slot": "B2"},
    {"id": "p08", "label": "3번", "role": "defense", "scene_slot": "B3"},
    {"id": "p09", "label": "4번", "role": "defense", "scene_slot": "B4"},
    {"id": "p10", "label": "5번", "role": "defense", "scene_slot": "B5"},
]

# Base court coordinates (x in [-14, 14], y in [-7.5, 7.5]) and gentle velocities (m/s).
_BASE_TRACKS: list[tuple[str, float, float, float, float]] = [
    ("p01", -4.2, -1.8, 1.15, 0.55),
    ("p02", 1.2, 4.8, 0.35, -0.25),
    ("p03", 4.1, -4.9, 0.45, 0.30),
    ("p04", 7.8, -1.9, -0.25, 0.35),
    ("p05", 9.8, 3.8, -0.20, -0.30),
    ("p06", -2.1, -1.9, 0.85, 0.30),
    ("p07", 2.9, 3.9, 0.25, -0.15),
    ("p08", 5.1, -3.9, 0.30, 0.25),
    ("p09", 8.9, -1.1, -0.20, 0.20),
    ("p10", 9.9, 2.1, -0.25, -0.15),
]


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _compute_metrics(positions: list[dict[str, Any]]) -> dict[str, float]:
    """Legacy three-metric reference; tests compare precomputed results to it."""
    attack_pts: list[tuple[float, float]] = []
    defense_pts: list[tuple[float, float]] = []

    for idx, entry in enumerate(positions):
        xy = entry["xy_m"]
        if xy is None:
            continue
        point = (float(xy[0]), float(xy[1]))
        if idx < 5:
            attack_pts.append(point)
        else:
            defense_pts.append(point)

    attack_ys = [pt[1] for pt in attack_pts]
    defense_ys = [pt[1] for pt in defense_pts]
    attack_width = max(attack_ys) - min(attack_ys)
    defense_width = max(defense_ys) - min(defense_ys)

    nearest_dists = [
        min(math.hypot(ax - dx, ay - dy) for dx, dy in defense_pts)
        for ax, ay in attack_pts
    ]
    mean_nearest = sum(nearest_dists) / len(nearest_dists)

    return {
        "attack_width_m": round(attack_width, 3),
        "defense_width_m": round(defense_width, 3),
        "attack_mean_nearest_defender_m": round(mean_nearest, 3),
    }


def _build_frame(
    t_ms: int,
    *,
    occluded_ids: set[str] | None = None,
    review_state: str = "ready",
    issues: list[str] | None = None,
) -> dict[str, Any]:
    t_sec = t_ms / 1000.0
    osc = math.sin(t_sec * 0.9)
    positions: list[dict[str, Any]] = []

    for player_id, x0, y0, vx, vy in _BASE_TRACKS:
        if occluded_ids and player_id in occluded_ids:
            positions.append({"player_id": player_id, "xy_m": None})
            continue
        x = round(_clamp(x0 + vx * osc, -13.5, 13.5), 2)
        y = round(_clamp(y0 + vy * osc, -7.0, 7.0), 2)
        positions.append({"player_id": player_id, "xy_m": [x, y]})

    frame_issues = list(issues or [])
    metrics = (
        compute_extended_frame_metrics(positions, _DEFAULT_PLAYERS)
        if review_state == "ready"
        else None
    )
    return {
        "t_ms": t_ms,
        "review_state": review_state,
        "issues": frame_issues,
        "positions": positions,
        "metrics": metrics,
        # WM-09's ball adoption gate is unmet, so ball positions stay hidden.
        "ball_xy_m": None,
        "observation_status": "missing" if occluded_ids else "observed",
    }


def _mock_candidates(
    scene_id: str, occluded_ids: set[str] | None = None
) -> list[dict[str, Any]]:
    return [
        {
            "candidate_id": f"mock-{scene_id}-{player['id']}",
            "suggested_slot": player["scene_slot"],
            "suggested_team": player["scene_slot"][0],
            "confidence": None,
            "source_track_id": f"mock-track-{player['id']}",
        }
        for player in _DEFAULT_PLAYERS
        if player["id"] not in (occluded_ids or set())
    ]


def _mock_tactical_events(
    scene: dict[str, Any], model_version: str
) -> list[dict[str, Any]] | None:
    frames = scene["frames"]
    centers = find_consecutive_valid_windows(frames, _WM18_MIN_VALID_FRAMES)
    if not centers:
        return None
    center = centers[0]
    half = _WM18_MIN_VALID_FRAMES // 2
    return [
        {
            "id": f"mock-event-{scene['id']}",
            "event_type": "off_ball_screen",
            "scene_id": scene["id"],
            "t_ms": frames[center]["t_ms"],
            "window_start_ms": frames[center - half]["t_ms"],
            "window_end_ms": frames[center + half]["t_ms"],
            "source": "fixture_example",
            "model_version": model_version,
            "confidence": None,
            "review_status": "candidate",
            "consecutive_valid_frames": consecutive_valid_run_length_at(frames, center),
            "caveat": (
                "합성(mock) 좌표로 만든 예시 후보이며 모델이 탐지한 결과가 아닙니다. "
                "코치 검토가 필요합니다."
            ),
        }
    ]


def _build_mock_result(
    job_id: str,
    title: str,
    duration_ms: int,
    *,
    wm18_tactics_enabled: bool = False,
    wm18_tactics_version: str = "wm18-tactics-v1",
) -> dict[str, Any]:
    clamped_duration_ms = max(1, min(30_000, int(duration_ms)))
    timestamps = list(range(0, clamped_duration_ms, _SAMPLING_INTERVAL_MS))[:_MAX_FRAMES]
    if not timestamps:
        timestamps = [0]

    scenes: list[dict[str, Any]] = []
    if clamped_duration_ms >= 1200 and len(timestamps) >= 2:
        split_idx = max(1, len(timestamps) // 2)
        scene1_ts = timestamps[:split_idx]
        scene2_ts = timestamps[split_idx:]
        split_ms = scene2_ts[0]
        occluded_ids = {"p09", "p10"}

        scenes.append(
            {
                "id": "scene-01",
                "title": "공격 전개 · 간격 확인",
                "start_ms": 0,
                "end_ms": split_ms,
                "review_state": "ready",
                "issues": [],
                "frames": [_build_frame(t_ms) for t_ms in scene1_ts],
                "prediction": None,
                "original_candidates": _mock_candidates("scene-01"),
            }
        )
        scenes.append(
            {
                "id": "scene-02",
                "title": "후반 구간 · 일부 선수 가림",
                "start_ms": split_ms,
                "end_ms": clamped_duration_ms,
                "review_state": "review_required",
                "issues": ["missing_players"],
                "frames": [
                    _build_frame(
                        t_ms,
                        occluded_ids=occluded_ids,
                        review_state="review_required",
                        issues=["missing_players"],
                    )
                    for t_ms in scene2_ts
                ],
                "prediction": None,
                "original_candidates": _mock_candidates("scene-02", occluded_ids),
            }
        )
    else:
        scenes.append(
            {
                "id": "scene-01",
                "title": "공격 전개 · 간격 확인",
                "start_ms": 0,
                "end_ms": clamped_duration_ms,
                "review_state": "ready",
                "issues": [],
                "frames": [_build_frame(t_ms) for t_ms in timestamps],
                "prediction": None,
                "original_candidates": _mock_candidates("scene-01"),
            }
        )

    for scene in scenes:
        scene["roster_review_status"] = "unreviewed"
        scene["calibration_status"] = "not_available"
        scene["tactical_events"] = (
            _mock_tactical_events(scene, wm18_tactics_version)
            if wm18_tactics_enabled
            else None
        )

    clip_id = f"clip-{job_id}"[:64]
    result = {
        "schema_version": 1,
        "job_id": job_id,
        "data_source": "user_video",
        "clip": {
            "id": clip_id,
            "title": title,
            "duration_ms": clamped_duration_ms,
            "playback_url": None,
        },
        "sampling": {
            "interval_ms": _SAMPLING_INTERVAL_MS,
            "court": {
                "length_m": 28,
                "width_m": 15,
                "origin": "center",
                "x_axis": "length",
                "y_axis": "width",
            },
        },
        "players": [dict(p) for p in _DEFAULT_PLAYERS],
        "scenes": scenes,
        "pipeline_meta": {
            "baseline_version": "wm09-service-default",
            "post_link_applied": False,  # The mock never runs post-link.
            "ball_status": "unverified_hidden",
            "source_attribution": "CourtLab WM-09 Upload Pipeline (mock)",
            "caveat": _MOCK_CAVEAT,
            "model_version": "mock-wm09-v1",
            "worker_mode": "mock",
            "is_synthetic": True,
            "calibration_status": "not_available",
            "roster_review_status": "unreviewed",
            "wm18_tactics_enabled": wm18_tactics_enabled,
            "wm18_tactics_version": (
                wm18_tactics_version if wm18_tactics_enabled else None
            ),
        },
    }
    processed_pct, valid_pct = _compute_result_coverage(
        Result.model_validate(result), clamped_duration_ms
    )
    result["pipeline_meta"]["processed_coverage_pct"] = processed_pct
    result["pipeline_meta"]["valid_10player_coverage_pct"] = valid_pct
    return result


def _validity_context(scene: Scene, result: Result | None) -> dict[str, Any]:
    meta = result.pipeline_meta if result is not None else None
    return {
        "scene_review_state": scene.review_state,
        "scene_issues": scene.issues,
        "scene_calibration_status": scene.calibration_status,
        "pipeline_calibration_status": meta.calibration_status if meta else None,
    }


def _is_valid_10player_frame(
    frame: Frame, scene: Scene, result: Result | None = None
) -> bool:
    return is_valid_10player_frame(
        frame.model_dump(), **_validity_context(scene, result)
    )


def _compute_result_coverage(result: Result, duration_ms: int) -> tuple[float, float]:
    """Percent of the clip's 200 ms samples that were processed, and fully valid."""
    expected = max(1, math.ceil(duration_ms / _SAMPLING_INTERVAL_MS))
    processed: set[int] = set()
    valid: set[int] = set()
    for scene in result.scenes:
        for frame in scene.frames:
            processed.add(frame.t_ms)
            if _is_valid_10player_frame(frame, scene, result):
                valid.add(frame.t_ms)
    return (
        min(100.0, round(100 * len(processed) / expected, 1)),
        min(100.0, round(100 * len(valid) / expected, 1)),
    )


def _enforce_metric_validity(result: Result) -> None:
    for scene in result.scenes:
        for frame in scene.frames:
            if not _is_valid_10player_frame(frame, scene, result):
                frame.metrics = None


def _events_in_valid_windows(
    events: list[TacticalEventSuggestion],
    scene_id: str,
    frames: Sequence[Frame],
    **context: Any,
) -> list[TacticalEventSuggestion]:
    """The events centred on a valid 13-frame window of their own scene.

    Run after metrics are enforced. ``context`` is the scene and pipeline state
    taken by ``is_valid_10player_frame``.
    """
    half_window_ms = _WM18_MIN_VALID_FRAMES // 2 * _SAMPLING_INTERVAL_MS
    rows = [frame.model_dump() for frame in frames]
    run_lengths = consecutive_valid_run_lengths(rows, _SAMPLING_INTERVAL_MS, **context)
    run_length_by_center = {
        rows[index]["t_ms"]: run_lengths[index]
        for index in find_consecutive_valid_windows(
            rows, _WM18_MIN_VALID_FRAMES, _SAMPLING_INTERVAL_MS, **context
        )
    }
    kept = []
    for event in events:
        if (
            event.scene_id != scene_id
            or event.t_ms not in run_length_by_center
            or event.window_start_ms != event.t_ms - half_window_ms
            or event.window_end_ms != event.t_ms + half_window_ms
        ):
            continue
        # The worker's own count is not trusted, and only a coach review may
        # confirm or reject a suggestion.
        event.consecutive_valid_frames = run_length_by_center[event.t_ms]
        event.review_status = "candidate"
        kept.append(event)
    return kept


def _enforce_tactics_gate(result: Result, settings: Settings) -> None:
    for scene in result.scenes:
        if not settings.wm18_tactics_enabled or not scene.tactical_events:
            scene.tactical_events = None
            continue
        scene.tactical_events = (
            _events_in_valid_windows(
                scene.tactical_events,
                scene.id,
                scene.frames,
                **_validity_context(scene, result),
            )
            or None
        )


def _clear_unverified_ball(result: Result) -> None:
    meta = result.pipeline_meta
    if meta is not None and meta.ball_status == "verified":
        return
    for scene in result.scenes:
        for frame in scene.frames:
            frame.ball_xy_m = None
        if scene.prediction is not None:
            for path in scene.prediction.paths:
                path.ball_positions_m = None


def sanitize_result(result: Result, settings: Settings) -> Result:
    """Apply the current validity rules to a result in memory; never saves it."""
    _clear_unverified_ball(result)
    _enforce_metric_validity(result)
    _enforce_tactics_gate(result, settings)
    return result


def quarter_chunk_scene_id(chunk_index: int) -> str:
    """The scene id that a quarter chunk's tactical events must carry."""
    return f"chunk-{chunk_index:04d}"


def sanitize_quarter_chunk(
    chunk: QuarterChunkResult, settings: Settings
) -> QuarterChunkResult:
    """Like sanitize_result, for one chunk; quarter ball positions are unverified."""
    for frame in chunk.frames:
        frame.ball_xy_m = None
        if not is_valid_10player_frame(frame.model_dump()):
            frame.metrics = None
    if not settings.wm18_tactics_enabled:
        chunk.tactical_events = []
    elif chunk.tactical_events:
        chunk.tactical_events = _events_in_valid_windows(
            chunk.tactical_events,
            quarter_chunk_scene_id(chunk.chunk_index),
            chunk.frames,
            scene_review_state=chunk.state,
        )
    return chunk


class JobWorker:
    def __init__(self, settings: Settings, db: Database, storage: LocalStorage) -> None:
        self.settings = settings
        self.db = db
        self.storage = storage
        self._executor = ThreadPoolExecutor(
            max_workers=2,
            thread_name_prefix="courtlab-worker",
        )

    def shutdown(self, wait: bool = True) -> None:
        self._executor.shutdown(wait=wait)

    def enqueue(self, job_id: str) -> None:
        self._executor.submit(self._process_job, job_id)

    def process_sync(self, job_id: str) -> None:
        self._process_job(job_id)

    def _run_external_command(self, video_path: Path) -> dict[str, Any]:
        command_template = self.settings.worker_command
        assert command_template is not None
        post_link = self.settings.wm09_post_link

        with tempfile.TemporaryDirectory(prefix="courtlab-cmd-") as tmp_dir:
            output_path = Path(tmp_dir) / "result.json"
            raw_tokens = shlex.split(command_template)
            if any("{post_link}" in tok for tok in raw_tokens):
                flag = "--post-link" if post_link else ""
                # Drop a bare placeholder when disabled instead of passing "".
                raw_tokens = [
                    tok.replace("{post_link}", flag)
                    for tok in raw_tokens
                    if flag or tok != "{post_link}"
                ]
            elif post_link:
                raw_tokens.append("--post-link")

            if any("{video}" in tok or "{output}" in tok for tok in raw_tokens):
                cmd = [
                    tok.replace("{video}", str(video_path)).replace(
                        "{output}", str(output_path)
                    )
                    for tok in raw_tokens
                ]
            else:
                cmd = [
                    *raw_tokens,
                    "--video",
                    str(video_path),
                    "--output",
                    str(output_path),
                ]

            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                env={
                    **os.environ,
                    "COURTLAB_WM09_POST_LINK": "1" if post_link else "0",
                },
            )
            if proc.returncode != 0:
                raise RuntimeError(
                    f"Worker command failed with exit code {proc.returncode}: {proc.stderr.strip()}"
                )
            if not output_path.is_file():
                raise RuntimeError("Worker command did not produce an output JSON file.")

            result_data = json.loads(output_path.read_text(encoding="utf-8"))

        if isinstance(result_data, dict) and result_data.get("pipeline_meta") is None:
            # Requesting post-link is not proof it ran; only the command can say so.
            result_data["pipeline_meta"] = PipelineMeta(
                baseline_version="wm09-service-default",
                post_link_applied=False,
                ball_status="unverified_hidden",
            ).model_dump(mode="json")
        return result_data

    def _process_job(self, job_id: str) -> None:
        job = self.db.get_job_internal(job_id)
        if not job:
            return

        worker_mode = self.settings.worker_mode
        self.db.update_job_state(
            job_id,
            "processing",
            worker_mode=worker_mode,
            is_synthetic=worker_mode == "mock",
        )

        # Never substitute synthetic results for a missing analysis command.
        if worker_mode == "command" and not self.settings.worker_command:
            self.db.update_job_state(
                job_id,
                "failed",
                error_code="analysis_failed",
                error_message=(
                    "외부 AI 워커 명령(COURTLAB_WORKER_COMMAND)이 설정되지 않았습니다."
                ),
            )
            return

        try:
            video_path = self.storage.resolve_path(job["video_key"])
            try:
                probe = probe_mp4(video_path, self.settings.max_duration_ms)
            except ValueError as exc:
                self.db.update_job_state(
                    job_id,
                    "failed",
                    error_code="unprocessable_video",
                    error_message=str(exc),
                )
                return

            if worker_mode == "command":
                result_data = self._run_external_command(video_path)
                pipeline_version = "command-v1"
            else:
                result_data = _build_mock_result(
                    job_id=job_id,
                    title=job["title"],
                    duration_ms=probe.duration_ms,
                    wm18_tactics_enabled=self.settings.wm18_tactics_enabled,
                    wm18_tactics_version=self.settings.wm18_tactics_version,
                )
                pipeline_version = "mock-v1"

            validated = sanitize_result(
                Result.model_validate(result_data), self.settings
            )
            processed_pct, valid_pct = _compute_result_coverage(
                validated, probe.duration_ms
            )
            if validated.pipeline_meta is not None:
                validated.pipeline_meta.processed_coverage_pct = processed_pct
                validated.pipeline_meta.valid_10player_coverage_pct = valid_pct
            serialized = validated.model_dump(mode="json")
            result_key = self.storage.save_result_json(job_id, serialized)

            has_ready_scene = any(
                scene.review_state == "ready" for scene in validated.scenes
            )
            final_state = "ready" if has_ready_scene else "review_required"

            self.db.update_job_state(
                job_id,
                final_state,
                result_key=result_key,
                duration_ms=probe.duration_ms,
                pipeline_version=pipeline_version,
                analysis_coverage_pct=processed_pct,
                valid_10player_coverage_pct=valid_pct,
                review_status="unreviewed",
                worker_mode=worker_mode,
                is_synthetic=(
                    self.settings.worker_mode == "mock"
                    or validated.data_source == "synthetic"
                ),
            )
        except Exception:
            logger.exception("Analysis failed for job %s", job_id)
            self.db.update_job_state(
                job_id,
                "failed",
                error_code="analysis_failed",
                error_message="영상 분석 중 오류가 발생했습니다.",
            )
