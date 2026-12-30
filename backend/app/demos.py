from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .schemas import ID_PATTERN, DemoSummary, Note, Result

logger = logging.getLogger(__name__)

_ID_RE = re.compile(ID_PATTERN)


@dataclass(frozen=True)
class _DemoEntry:
    summary: DemoSummary
    result: Result
    notes: list[Note]


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _unwrap_items(payload: Any, source: Path) -> list[Any]:
    items = payload.get("items") if isinstance(payload, dict) else payload
    if not isinstance(items, list):
        raise ValueError(f'{source} must be a JSON list or {{"items": [...]}}')
    return items


class DemoRepository:
    """Read-only public demo catalog, validated once at startup.

    Invalid entries are logged and skipped so bad demo data cannot take down
    the authenticated job API.
    """

    def __init__(self, demo_dir: Path, demo_videos_dir: Path | None = None) -> None:
        self.demo_dir = demo_dir
        self.demo_videos_dir = demo_videos_dir
        self._demos: dict[str, _DemoEntry] = {}
        self._load()

    def _load(self) -> None:
        catalog_path = self.demo_dir / "catalog.json"
        if not catalog_path.is_file():
            return

        try:
            raw_entries = _unwrap_items(_read_json(catalog_path), catalog_path)
        except (OSError, ValueError):
            logger.exception("Failed to load demo catalog %s", catalog_path)
            return

        for raw_entry in raw_entries:
            try:
                entry = self._load_entry(raw_entry)
            except (OSError, ValueError):
                logger.exception("Skipping invalid demo entry in %s", catalog_path)
                continue
            if entry.summary.id in self._demos:
                logger.error("Skipping duplicate demo id %s", entry.summary.id)
                continue
            self._demos[entry.summary.id] = entry

    def _load_entry(self, raw_entry: Any) -> _DemoEntry:
        summary = DemoSummary.model_validate(raw_entry)
        entry_dir = self.demo_dir / summary.id
        result = Result.model_validate(_read_json(entry_dir / "result.json"))

        notes_path = entry_dir / "notes.json"
        notes: list[Note] = []
        if notes_path.is_file():
            notes = [
                Note.model_validate(item)
                for item in _unwrap_items(_read_json(notes_path), notes_path)
            ]
        return _DemoEntry(summary=summary, result=result, notes=notes)

    def count(self) -> int:
        return len(self._demos)

    def resolve_video_path(self, demo_id: str) -> Path | None:
        if not _ID_RE.fullmatch(demo_id):
            return None

        candidates: list[tuple[Path, Path]] = []
        if self.demo_videos_dir is not None:
            candidates.append((self.demo_videos_dir, Path(f"{demo_id}.mp4")))
        candidates.append((self.demo_dir, Path("videos") / f"{demo_id}.mp4"))
        candidates.append((self.demo_dir, Path(demo_id) / "video.mp4"))

        for base_dir, relative_path in candidates:
            # Resolving first means neither a symlinked file nor a symlinked
            # subdirectory can escape the trusted base directory.
            resolved = (base_dir / relative_path).resolve()
            if resolved.is_relative_to(base_dir.resolve()) and resolved.is_file():
                return resolved
        return None

    def list_demos(self) -> list[DemoSummary]:
        return [
            entry.summary.model_copy(
                update={
                    "has_video": self.resolve_video_path(demo_id) is not None,
                    "note_count": len(entry.notes),
                }
            )
            for demo_id, entry in self._demos.items()
        ]

    def get_result(self, demo_id: str) -> Result | None:
        entry = self._demos.get(demo_id)
        if entry is None:
            return None
        payload = entry.result.model_dump(mode="json")
        has_video = self.resolve_video_path(demo_id) is not None
        payload["clip"]["playback_url"] = (
            f"/api/demos/{demo_id}/video" if has_video else None
        )
        return Result.model_validate(payload)

    def get_notes(self, demo_id: str) -> list[Note] | None:
        entry = self._demos.get(demo_id)
        return None if entry is None else list(entry.notes)
