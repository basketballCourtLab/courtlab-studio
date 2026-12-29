"""Deployment limits, read from COURTLAB_* environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass

MIB = 1024 * 1024


def _positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    if not raw.isascii() or not raw.isdigit() or int(raw) < 1:
        # Refuse to start: silently ignoring a mistyped limit would leave the server unprotected.
        raise ValueError(f"{name} must be a positive integer, got {raw!r}")
    return int(raw)


def _flag(name: str) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("", "0", "false", "no", "off"):
        return False
    raise ValueError(f"{name} must be true or false, got {raw!r}")


@dataclass(frozen=True)
class Settings:
    max_upload_bytes: int = 15 * MIB
    max_jobs: int = 20
    max_reviews: int = 200
    read_only: bool = False
    allowed_origins: tuple[str, ...] = ()

    @classmethod
    def from_env(cls) -> Settings:
        origins = os.environ.get("COURTLAB_ALLOWED_ORIGINS", "").split(",")
        return cls(
            max_upload_bytes=_positive_int("COURTLAB_MAX_UPLOAD_BYTES", cls.max_upload_bytes),
            max_jobs=_positive_int("COURTLAB_MAX_JOBS", cls.max_jobs),
            max_reviews=_positive_int("COURTLAB_MAX_REVIEWS", cls.max_reviews),
            read_only=_flag("COURTLAB_READ_ONLY"),
            allowed_origins=tuple(o for origin in origins if (o := origin.strip().rstrip("/"))),
        )
