"""Benchmark the quarter prototype on 1-, 5-, 20- and 30-minute inputs.

    PYTHONPATH=backend backend/.venv/bin/python scripts/benchmark_quarter.py

This measures chunk planning, overlap deduplication, JSON storage, SQLite and the
thread pool. It does NOT measure video analysis: the video is a tiny placeholder,
its duration is supplied instead of probed, and the frames are synthetic.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest.mock import patch

from app.config import REPO_ROOT, Settings
from app.db import Database
from app.quarter_worker import QUARTER_PIPELINE_VERSION, QuarterJobWorker
from app.storage import LocalStorage
from app.video import VideoProbeResult

DURATIONS_MS = (60_000, 300_000, 1_200_000, 1_800_000)
SAMPLING_INTERVAL_MS = 200
STAGES = (
    "upload_ms",
    "queue_ms",
    "decode_ms",
    "inference_ms",
    "calibration_ms",
    "review_ms",
    "publication_ms",
)
COLUMNS = (
    "duration_min",
    "chunk_count",
    "total_frames",
    "deduplicated_overlap_frames",
    "processed_coverage_pct",
    "valid_10player_coverage_pct",
    *STAGES,
    "wall_ms",
)
# An MP4 file-type box and padding; there is no video in it.
PLACEHOLDER_MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + bytes(1000)
NOTES = [
    "Synthetic duration probe: probe_mp4 is replaced and returns the target duration "
    "for a 1 KB placeholder file, so no video of that length was encoded or read.",
    "decode_ms and calibration_ms are 0 because the prototype does not run those "
    "stages, not because they are fast.",
    "inference_ms is the time to generate synthetic frames on the CPU, not model "
    "inference.",
    "upload_ms is a local write of the placeholder, not a network upload.",
    "queue_ms and the later stages are summed over all chunks. Chunks wait and run "
    "concurrently, so these sums can exceed wall_ms.",
    "Stage times are rounded to whole milliseconds per chunk before summing.",
    "Coverage describes the synthetic frames, not analysis quality.",
]


def run_duration(duration_ms: int, work_dir: Path) -> dict[str, Any]:
    settings = Settings(
        db_path=work_dir / "benchmark.db",
        storage_dir=work_dir / "storage",
        fixture_path=REPO_ROOT / "data" / "fixtures" / "demo_job_result.json",
        quarter_mode_enabled=True,
        quarter_real_inference_enabled=False,
        quarter_chunk_duration_ms=30_000,
        quarter_overlap_ms=2_000,
    )
    db = Database(settings.db_path)
    try:
        db.init()
        storage = LocalStorage(settings.storage_dir)
        storage.ensure_dirs()
        db.seed_demo_data(storage, settings.fixture_path)  # Creates the job's owner.
        return _run_job(duration_ms, settings, db, storage)
    finally:
        db.close()


def _run_job(
    duration_ms: int, settings: Settings, db: Database, storage: LocalStorage
) -> dict[str, Any]:
    job_id = f"benchmark-{duration_ms}"
    size = len(PLACEHOLDER_MP4)
    worker = QuarterJobWorker(settings, db, storage)
    probe = VideoProbeResult(
        duration_ms=duration_ms, width=None, height=None, codec=None
    )

    started = time.perf_counter()
    try:
        video_key = storage.init_quarter_video(job_id)
        db.create_quarter_job(
            quarter_job_id=job_id,
            owner_id="coach-a",
            title=f"Benchmark {duration_ms} ms",
            video_key=video_key,
            total_bytes=size,
            pipeline_version=QUARTER_PIPELINE_VERSION,
            chunk_duration_ms=settings.quarter_chunk_duration_ms,
            overlap_ms=settings.quarter_overlap_ms,
        )
        upload_started = time.perf_counter()
        storage.append_quarter_video_chunk(video_key, 0, PLACEHOLDER_MP4, size)
        upload_ms = round((time.perf_counter() - upload_started) * 1000)
        # Recorded here because the worker's own figure has one-second resolution.
        db.update_quarter_job_upload(
            job_id, size, True, timings_json=json.dumps({"upload_ms": upload_ms})
        )
        with patch("app.quarter_worker.probe_mp4", return_value=probe):
            worker.plan_and_enqueue(job_id)
    finally:
        worker.shutdown(wait=True)  # Returns once every chunk has finished.
    wall_ms = round((time.perf_counter() - started) * 1000)

    job = db.get_quarter_job_internal(job_id)
    chunks = db.list_quarter_chunks(job_id)
    unfinished = [c for c in chunks if c["state"] not in ("ready", "review_required")]
    if not chunks or unfinished:
        raise RuntimeError(f"{job_id}: {len(unfinished)} of {len(chunks)} chunks failed")

    results = [storage.load_quarter_chunk_json(c["result_key"]) for c in chunks]
    times = [frame["t_ms"] for result in results for frame in result["frames"]]
    if times != list(range(0, duration_ms, SAMPLING_INTERVAL_MS)):
        raise RuntimeError(f"{job_id}: frames are missing, duplicated or out of order")

    timings = json.loads(job["timings_json"])
    return {
        "duration_min": duration_ms / 60_000,
        "chunk_count": len(chunks),
        "total_frames": len(times),
        "deduplicated_overlap_frames": sum(
            result["deduplicated_overlap_frames"] for result in results
        ),
        "processed_coverage_pct": job["processed_coverage_pct"],
        "valid_10player_coverage_pct": job["valid_10player_coverage_pct"],
        **{stage: timings[stage] for stage in STAGES},
        "wall_ms": wall_ms,
    }


def run_benchmark() -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="courtlab-benchmark-") as tmp:
        root = Path(tmp)
        # Unreported, so the first row does not include one-time start-up costs.
        run_duration(DURATIONS_MS[0], root / "warmup")
        results = [run_duration(ms, root / str(ms)) for ms in DURATIONS_MS]
    return {
        "benchmark_mode": "mock_cpu_prototype",
        "gpu_inference_measured": False,
        "real_quarter_gate_enabled": False,
        "missing_dependency": (
            "Real courtlab-ai GPU video inference worker (YOLO11s + BoT-SORT + "
            "calibration + WM-18/19) is not connected in this environment."
        ),
        "duration_probe": "synthetic",
        "measured_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "platform": platform.platform(),
        "chunk_duration_ms": 30_000,
        "overlap_ms": 2_000,
        "max_concurrency": Settings.quarter_max_concurrency,
        "notes": NOTES,
        "results": results,
    }


def to_markdown(report: dict[str, Any]) -> str:
    def row(cells: Any) -> str:
        return "| " + " | ".join(cells) + " |"

    lines = [
        "## Quarter prototype benchmark",
        "",
        *(
            f"- {key}: {json.dumps(report[key])}"
            for key in (
                "benchmark_mode",
                "gpu_inference_measured",
                "real_quarter_gate_enabled",
                "missing_dependency",
            )
        ),
        "",
        row(COLUMNS),
        row("---:" for _ in COLUMNS),
        *(row(f"{item[c]:g}" for c in COLUMNS) for item in report["results"]),
        "",
        *(f"- {note}" for note in report["notes"]),
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Benchmark the mock quarter pipeline (no real video analysis)."
    )
    parser.add_argument("--json-out", type=Path, help="also write the report as JSON")
    args = parser.parse_args()

    report = run_benchmark()
    print(to_markdown(report))
    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        print(f"\nWrote {args.json_out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
