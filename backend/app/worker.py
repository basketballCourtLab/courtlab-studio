from __future__ import annotations

import json
import logging
import math
import os
import shlex
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from .config import Settings
from .db import Database
from .schemas import PipelineMeta, Result
from .storage import LocalStorage
from .video import probe_mp4

logger = logging.getLogger(__name__)

_SAMPLING_INTERVAL_MS = 200
_MAX_FRAMES = 150
_WM09_CAVEAT = (
    "WM-09 평가 기준에 따라 서비스 기본값을 유지합니다. "
    "가림 구간은 검토 필요로 표시되며 미검증 공 위치는 숨깁니다."
)

_DEFAULT_PLAYERS: list[dict[str, str]] = [
    {"id": "p01", "label": "1번", "role": "attack"},
    {"id": "p02", "label": "2번", "role": "attack"},
    {"id": "p03", "label": "3번", "role": "attack"},
    {"id": "p04", "label": "4번", "role": "attack"},
    {"id": "p05", "label": "5번", "role": "attack"},
    {"id": "p06", "label": "1번", "role": "defense"},
    {"id": "p07", "label": "2번", "role": "defense"},
    {"id": "p08", "label": "3번", "role": "defense"},
    {"id": "p09", "label": "4번", "role": "defense"},
    {"id": "p10", "label": "5번", "role": "defense"},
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
    metrics = _compute_metrics(positions) if review_state == "ready" else None
    return {
        "t_ms": t_ms,
        "review_state": review_state,
        "issues": frame_issues,
        "positions": positions,
        "metrics": metrics,
        # WM-09's ball adoption gate is unmet, so ball positions stay hidden.
        "ball_xy_m": None,
    }


def _build_mock_result(
    job_id: str,
    title: str,
    duration_ms: int,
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
                        occluded_ids={"p09", "p10"},
                        review_state="review_required",
                        issues=["missing_players"],
                    )
                    for t_ms in scene2_ts
                ],
                "prediction": None,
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
            }
        )

    clip_id = f"clip-{job_id}"[:64]
    return {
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
            "caveat": _WM09_CAVEAT,
        },
    }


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

        self.db.update_job_state(job_id, "processing")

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

            if self.settings.worker_mode == "command" and self.settings.worker_command:
                result_data = self._run_external_command(video_path)
                pipeline_version = "command-v1"
            else:
                result_data = _build_mock_result(
                    job_id=job_id,
                    title=job["title"],
                    duration_ms=probe.duration_ms,
                )
                pipeline_version = "mock-v1"

            validated = Result.model_validate(result_data)
            _clear_unverified_ball(validated)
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
            )
        except Exception:
            logger.exception("Analysis failed for job %s", job_id)
            self.db.update_job_state(
                job_id,
                "failed",
                error_code="analysis_failed",
                error_message="영상 분석 중 오류가 발생했습니다.",
            )
