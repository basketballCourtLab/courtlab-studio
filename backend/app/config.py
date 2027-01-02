from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

REPO_ROOT = Path(__file__).resolve().parents[2]


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(value: str | None) -> tuple[str, ...]:
    if not value:
        return ()
    return tuple(origin.strip() for origin in value.split(",") if origin.strip())


@dataclass(frozen=True)
class Settings:
    db_path: Path
    storage_dir: Path
    fixture_path: Path
    demo_video_path: Path | None = None
    max_upload_bytes: int = 100_000_000
    max_duration_ms: int = 30_000
    worker_mode: Literal["mock", "command"] = "mock"
    worker_command: str | None = None
    session_ttl_hours: int = 168
    cookie_secure: bool = False
    allowed_origins: tuple[str, ...] = ()
    demo_dir: Path = REPO_ROOT / "data" / "demos"
    demo_videos_dir: Path | None = None
    # None: use demo_dir / "public_allowlist.json".
    demo_allowlist_path: Path | None = None
    # Local development and tests only: skips the public demo source policy.
    allow_unrestricted_demos: bool = False
    wm09_post_link: bool = False
    # Coach analysis workspace: every feature gate is off by default.
    wm18_tactics_enabled: bool = False
    wm18_tactics_version: str = "wm18-tactics-v1"
    quarter_mode_enabled: bool = False
    quarter_real_inference_enabled: bool = False
    quarter_max_upload_bytes: int = 2_000_000_000
    quarter_max_duration_ms: int = 1_800_000
    quarter_chunk_duration_ms: int = 30_000
    quarter_overlap_ms: int = 2_000
    quarter_max_concurrency: int = 2

    @classmethod
    def from_env(cls) -> Settings:
        db_path = Path(
            os.getenv("COURTLAB_DB_PATH", str(REPO_ROOT / "data" / "courtlab.db"))
        )
        storage_dir = Path(
            os.getenv("COURTLAB_STORAGE_DIR", str(REPO_ROOT / "data" / "storage"))
        )
        fixture_path = Path(
            os.getenv(
                "COURTLAB_FIXTURE_PATH",
                str(REPO_ROOT / "data" / "fixtures" / "demo_job_result.json"),
            )
        )
        raw_demo_video = os.getenv("COURTLAB_DEMO_VIDEO_PATH")
        demo_video_path = Path(raw_demo_video) if raw_demo_video else None

        demo_dir = Path(
            os.getenv("COURTLAB_DEMO_DIR") or str(REPO_ROOT / "data" / "demos")
        )
        raw_demo_videos_dir = os.getenv("COURTLAB_DEMO_VIDEOS_DIR")
        demo_videos_dir = Path(raw_demo_videos_dir) if raw_demo_videos_dir else None
        raw_demo_allowlist = os.getenv("COURTLAB_DEMO_ALLOWLIST_PATH")
        demo_allowlist_path = Path(raw_demo_allowlist) if raw_demo_allowlist else None

        raw_worker_mode = os.getenv("COURTLAB_WORKER_MODE", "mock").strip().lower()
        worker_mode: Literal["mock", "command"] = (
            "command" if raw_worker_mode == "command" else "mock"
        )
        worker_command = os.getenv("COURTLAB_WORKER_COMMAND") or None

        return cls(
            db_path=db_path,
            storage_dir=storage_dir,
            fixture_path=fixture_path,
            demo_video_path=demo_video_path,
            max_upload_bytes=int(os.getenv("COURTLAB_MAX_UPLOAD_BYTES", "100000000")),
            max_duration_ms=int(os.getenv("COURTLAB_MAX_DURATION_MS", "30000")),
            worker_mode=worker_mode,
            worker_command=worker_command,
            session_ttl_hours=int(os.getenv("COURTLAB_SESSION_TTL_HOURS", "168")),
            cookie_secure=_parse_bool(os.getenv("COURTLAB_COOKIE_SECURE"), False),
            allowed_origins=_parse_origins(os.getenv("COURTLAB_ALLOWED_ORIGINS")),
            demo_dir=demo_dir,
            demo_videos_dir=demo_videos_dir,
            demo_allowlist_path=demo_allowlist_path,
            allow_unrestricted_demos=_parse_bool(
                os.getenv("COURTLAB_ALLOW_UNRESTRICTED_DEMOS"), False
            ),
            wm09_post_link=_parse_bool(os.getenv("COURTLAB_WM09_POST_LINK"), False),
            wm18_tactics_enabled=_parse_bool(
                os.getenv("COURTLAB_WM18_TACTICS_ENABLED"), False
            ),
            wm18_tactics_version=(
                os.getenv("COURTLAB_WM18_TACTICS_VERSION") or "wm18-tactics-v1"
            ),
            quarter_mode_enabled=_parse_bool(
                os.getenv("COURTLAB_QUARTER_MODE_ENABLED"), False
            ),
            quarter_real_inference_enabled=_parse_bool(
                os.getenv("COURTLAB_QUARTER_REAL_INFERENCE_ENABLED"), False
            ),
            quarter_max_upload_bytes=int(
                os.getenv("COURTLAB_QUARTER_MAX_UPLOAD_BYTES", "2000000000")
            ),
            quarter_max_duration_ms=int(
                os.getenv("COURTLAB_QUARTER_MAX_DURATION_MS", "1800000")
            ),
            quarter_chunk_duration_ms=int(
                os.getenv("COURTLAB_QUARTER_CHUNK_DURATION_MS", "30000")
            ),
            quarter_overlap_ms=min(
                2_000, max(0, int(os.getenv("COURTLAB_QUARTER_OVERLAP_MS", "2000")))
            ),
            quarter_max_concurrency=max(
                1, int(os.getenv("COURTLAB_QUARTER_MAX_CONCURRENCY", "2"))
            ),
        )
