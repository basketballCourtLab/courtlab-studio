"""Chunked analysis of one uploaded quarter.

No real inference runs here: frames are synthetic and every job says so.
"""

from __future__ import annotations

import json
import logging
import math
import threading
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from typing import Any

from .config import Settings
from .db import COMPLETED_CHUNK_STATES, Database, _parse_ts, _utc_now
from .schemas import QuarterChunkResult
from .storage import LocalStorage
from .video import DURATION_ERROR_MESSAGE, probe_mp4
from .worker import (
    _DEFAULT_PLAYERS,
    _SAMPLING_INTERVAL_MS,
    _build_frame,
    _mock_tactical_events,
    quarter_chunk_scene_id,
)

logger = logging.getLogger(__name__)

QUARTER_PIPELINE_VERSION = "mock-quarter-v1"
# Upper bound of canonical timestamps in the API schemas.
_SCHEMA_MAX_DURATION_MS = 1_800_000
_CHUNK_STAGES = (
    "queue_ms",
    "decode_ms",
    "inference_ms",
    "calibration_ms",
    "review_ms",
    "publication_ms",
)


def plan_quarter_chunks(
    duration_ms: int, chunk_duration_ms: int = 30_000, overlap_ms: int = 2_000
) -> list[dict[str, Any]]:
    """Split [0, duration_ms) into contiguous chunks with overlapping context.

    Adjacent contexts share at most overlap_ms in total, split across the two
    sides of their boundary. chunk_duration_ms bounds the whole context window,
    so each canonical interval is shorter by overlap_ms.
    """
    chunk_duration_ms = max(5_000, min(30_000, chunk_duration_ms))
    overlap_ms = max(0, min(2_000, overlap_ms))
    pad_before = overlap_ms // 2
    pad_after = overlap_ms - pad_before
    canonical_stride = max(1_000, chunk_duration_ms - overlap_ms)
    chunks = []
    for index, start in enumerate(range(0, duration_ms, canonical_stride)):
        end = min(duration_ms, start + canonical_stride)
        chunks.append(
            {
                "chunk_index": index,
                "canonical_start_ms": start,
                "canonical_end_ms": end,
                "context_start_ms": max(0, start - pad_before),
                "context_end_ms": min(duration_ms, end + pad_after),
                # Player slots are chunk-local, so each boundary needs a roster check.
                "roster_reset_reason": "initial" if index == 0 else "cut_or_substitution",
                "roster_review_required": True,
            }
        )
    return chunks


def deduplicate_chunk_frames(
    raw_frames: list[dict[str, Any]], canonical_start_ms: int, canonical_end_ms: int
) -> tuple[list[dict[str, Any]], int]:
    """Keep the first frame per timestamp inside the canonical interval."""
    by_time: dict[int, dict[str, Any]] = {}
    for frame in raw_frames:
        if canonical_start_ms <= frame["t_ms"] < canonical_end_ms:
            by_time.setdefault(frame["t_ms"], frame)
    kept = [by_time[t_ms] for t_ms in sorted(by_time)]
    return kept, len(raw_frames) - len(kept)


def compute_quarter_coverage(
    duration_ms: int, chunks: list[dict[str, Any]]
) -> tuple[float, float]:
    """Percent of the quarter processed, and with ten valid players."""
    completed = [chunk for chunk in chunks if chunk["state"] in COMPLETED_CHUNK_STATES]
    covered_ms = sum(c["canonical_end_ms"] - c["canonical_start_ms"] for c in completed)
    valid_frames = sum(c["valid_10player_frames"] for c in completed)
    expected_frames = max(1, math.ceil(duration_ms / _SAMPLING_INTERVAL_MS))

    def percent(part: int, whole: int) -> float:
        return max(0.0, min(100.0, round(100 * part / whole, 2)))

    return percent(covered_ms, max(1, duration_ms)), percent(valid_frames, expected_frames)


def _job_state(chunks: list[dict[str, Any]]) -> str:
    states = [chunk["state"] for chunk in chunks]
    completed = any(state in COMPLETED_CHUNK_STATES for state in states)
    if any(state in ("queued", "processing") for state in states):
        if completed:
            return "partial_ready"
        return "queued" if set(states) == {"queued"} else "processing"
    if "failed" in states:
        return "partial_ready" if completed else "failed"
    return "ready" if "ready" in states else "review_required"


def _build_synthetic_frames(chunk: dict[str, Any]) -> list[dict[str, Any]]:
    """5 Hz frames over the chunk's context; odd chunks end with missing players."""
    start, end = chunk["canonical_start_ms"], chunk["canonical_end_ms"]
    tail_start_ms = end - (end - start) // 3 if chunk["chunk_index"] % 2 else None
    step = _SAMPLING_INTERVAL_MS
    first_t_ms = math.ceil(chunk["context_start_ms"] / step) * step
    frames = []
    for t_ms in range(first_t_ms, chunk["context_end_ms"], step):
        if tail_start_ms is not None and t_ms >= tail_start_ms:
            frame = _build_frame(
                t_ms,
                occluded_ids={"p09", "p10"},
                review_state="review_required",
                issues=["missing_players"],
            )
        else:
            frame = _build_frame(t_ms)
        frames.append({**frame, "chunk_index": chunk["chunk_index"]})
    return frames


@contextmanager
def _timed(timings: dict[str, int], stage: str) -> Iterator[None]:
    started = time.perf_counter()
    try:
        yield
    finally:
        timings[stage] = round((time.perf_counter() - started) * 1000)


class QuarterJobWorker:
    def __init__(self, settings: Settings, db: Database, storage: LocalStorage) -> None:
        self.settings = settings
        self.db = db
        self.storage = storage
        self._progress_lock = threading.Lock()
        self._executor = ThreadPoolExecutor(
            max_workers=settings.quarter_max_concurrency,
            thread_name_prefix="courtlab-quarter",
        )

    def shutdown(self, wait: bool = True) -> None:
        # Without waiting, drop chunks that have not started yet.
        self._executor.shutdown(wait=wait, cancel_futures=not wait)

    def enqueue_chunk(self, quarter_job_id: str, chunk_index: int) -> None:
        self._executor.submit(
            self._process_chunk, quarter_job_id, chunk_index, time.perf_counter()
        )

    def recover_pending_chunks(self) -> int:
        """Enqueue chunks stranded by a restart; returns how many.

        Call once at startup, before new work: it assumes that no other process
        is analyzing chunks from this database.
        """
        pending = self.db.recover_unfinished_quarter_chunks()
        for quarter_job_id, chunk_index in pending:
            self.enqueue_chunk(quarter_job_id, chunk_index)
        return len(pending)

    def process_chunk_sync(self, quarter_job_id: str, chunk_index: int) -> None:
        self._process_chunk(quarter_job_id, chunk_index, None)

    def process_all_chunks_sync(self, quarter_job_id: str) -> None:
        for chunk in self.db.list_quarter_chunks(quarter_job_id):
            self.process_chunk_sync(quarter_job_id, chunk["chunk_index"])

    def plan_and_enqueue(
        self, quarter_job_id: str, *, auto_enqueue: bool = True
    ) -> list[dict[str, Any]]:
        """Plan chunks, then mark a fully stored upload complete.

        The job stays "uploading" until this finishes, and running it again is
        safe, so an interrupted call can be repeated.
        """
        job = self.db.get_quarter_job_internal(quarter_job_id)
        if job is None:
            return []
        stored_bytes = self.storage.get_file_size(job["video_key"])
        uploaded = bool(job["upload_complete"]) or stored_bytes == job["total_bytes"]
        uploaded_bytes = job["total_bytes"] if uploaded else job["uploaded_bytes"]
        try:
            duration_ms = self._resolve_duration_ms(job)
        except ValueError as exc:
            message = str(exc)
            if message == DURATION_ERROR_MESSAGE:
                minutes = self._max_duration_ms() / 60_000
                message = f"최대 {minutes:g}분 길이의 쿼터 영상만 분석할 수 있습니다."
            self.db.update_quarter_job_upload(quarter_job_id, uploaded_bytes, uploaded)
            self.db.update_quarter_job_progress(
                quarter_job_id,
                state="failed",
                processed_coverage_pct=0.0,
                valid_10player_coverage_pct=0.0,
                error_code="unprocessable_video",
                error_message=message,
            )
            return []

        # Chunks from an earlier plan keep their boundaries.
        chunks = self.db.list_quarter_chunks(
            quarter_job_id
        ) or self.db.create_quarter_chunks(
            quarter_job_id,
            plan_quarter_chunks(duration_ms, job["chunk_duration_ms"], job["overlap_ms"]),
        )
        timings = json.loads(job["timings_json"] or "{}")
        if uploaded and "upload_ms" not in timings:
            # created_at has one-second resolution.
            elapsed = _utc_now() - _parse_ts(job["created_at"])
            timings["upload_ms"] = max(0, round(elapsed.total_seconds() * 1000))
        self.db.update_quarter_job_upload(
            quarter_job_id,
            uploaded_bytes,
            uploaded,
            duration_ms=duration_ms,
            timings_json=json.dumps(timings),
        )
        self.refresh_job_progress(quarter_job_id)
        if auto_enqueue:
            for chunk in chunks:
                if chunk["state"] == "queued":
                    self.enqueue_chunk(quarter_job_id, chunk["chunk_index"])
        return chunks

    def _max_duration_ms(self) -> int:
        return min(self.settings.quarter_max_duration_ms, _SCHEMA_MAX_DURATION_MS)

    def _resolve_duration_ms(self, job: dict[str, Any]) -> int:
        path = self.storage.resolve_path(job["video_key"])
        # Benchmarks may plan from a declared duration without uploading a video.
        if (
            not job["upload_complete"]
            and job["duration_ms"]
            and (not path.is_file() or path.stat().st_size == 0)
        ):
            return job["duration_ms"]
        return probe_mp4(path, max_duration_ms=self._max_duration_ms()).duration_ms

    def refresh_job_progress(self, quarter_job_id: str) -> None:
        """Recompute the job's state, coverage and timings from its chunks."""
        # Serialize so an older snapshot cannot overwrite a newer one.
        with self._progress_lock:
            job = self.db.get_quarter_job_internal(quarter_job_id)
            chunks = self.db.list_quarter_chunks(quarter_job_id)
            if job is None or not chunks:
                return
            processed_pct, valid_pct = compute_quarter_coverage(
                job["duration_ms"], chunks
            )
            # Stage times are summed over chunks, so they can exceed elapsed time.
            timings = json.loads(job["timings_json"] or "{}")
            chunk_timings = [json.loads(chunk["timings_json"] or "{}") for chunk in chunks]
            for stage in _CHUNK_STAGES:
                values = [item[stage] for item in chunk_timings if stage in item]
                if values:
                    timings[stage] = sum(values)
            state = _job_state(chunks)
            failed = state == "failed"
            self.db.update_quarter_job_progress(
                quarter_job_id,
                state=state,
                processed_coverage_pct=processed_pct,
                valid_10player_coverage_pct=valid_pct,
                timings_json=json.dumps(timings),
                error_code="analysis_failed" if failed else None,
                error_message="모든 구간의 분석에 실패했습니다." if failed else None,
            )

    def _process_chunk(
        self, quarter_job_id: str, chunk_index: int, enqueued_at: float | None
    ) -> None:
        # Only queued chunks are claimed, so finished chunks never run again.
        chunk = self.db.claim_quarter_chunk(quarter_job_id, chunk_index)
        if chunk is None:
            return
        timings: dict[str, int] = {}
        if enqueued_at is not None:
            timings["queue_ms"] = round((time.perf_counter() - enqueued_at) * 1000)
        try:
            self.refresh_job_progress(quarter_job_id)
            self._analyze_chunk(quarter_job_id, chunk, timings)
        except Exception:
            logger.exception(
                "Analysis failed for quarter job %s chunk %s", quarter_job_id, chunk_index
            )
            self.db.update_quarter_chunk_state(
                quarter_job_id,
                chunk_index,
                "failed",
                timings_json=json.dumps(timings),
                error_code="analysis_failed",
                error_message="구간 분석 중 오류가 발생했습니다.",
            )
        self.refresh_job_progress(quarter_job_id)

    def _analyze_chunk(
        self, quarter_job_id: str, chunk: dict[str, Any], timings: dict[str, int]
    ) -> None:
        # Synthetic frames need no video decoding or court calibration.
        timings["decode_ms"] = 0
        timings["calibration_ms"] = 0
        with _timed(timings, "inference_ms"):
            raw_frames = _build_synthetic_frames(chunk)

        with _timed(timings, "review_ms"):
            frames, dropped = deduplicate_chunk_frames(
                raw_frames, chunk["canonical_start_ms"], chunk["canonical_end_ms"]
            )
            for frame in frames:
                frame["ball_xy_m"] = None
            valid_frames = sum(
                frame["review_state"] == "ready" and frame["metrics"] is not None
                for frame in frames
            )
            state = (
                "ready" if frames and valid_frames == len(frames) else "review_required"
            )
            events = None
            if self.settings.wm18_tactics_enabled:
                # Yields nothing without 13 consecutive valid frames.
                events = _mock_tactical_events(
                    {
                        "id": quarter_chunk_scene_id(chunk["chunk_index"]),
                        "frames": frames,
                    },
                    self.settings.wm18_tactics_version,
                )
            result = QuarterChunkResult(
                quarter_job_id=quarter_job_id,
                chunk_index=chunk["chunk_index"],
                canonical_start_ms=chunk["canonical_start_ms"],
                canonical_end_ms=chunk["canonical_end_ms"],
                context_start_ms=chunk["context_start_ms"],
                context_end_ms=chunk["context_end_ms"],
                state=state,
                roster_reset_reason=chunk["roster_reset_reason"],
                roster_review_required=bool(chunk["roster_review_required"]),
                players=_DEFAULT_PLAYERS,
                frames=frames,
                tactical_events=events or [],
                deduplicated_overlap_frames=dropped,
            )

        with _timed(timings, "publication_ms"):
            result_key = self.storage.save_quarter_chunk_json(
                quarter_job_id, chunk["chunk_index"], result.model_dump(mode="json")
            )
        self.db.update_quarter_chunk_state(
            quarter_job_id,
            chunk["chunk_index"],
            state,
            result_key=result_key,
            processed_frames=len(frames),
            valid_10player_frames=valid_frames,
            timings_json=json.dumps(timings),
        )
