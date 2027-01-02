from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any

from fastapi import UploadFile

from app.errors import ApiError

CHUNK_SIZE = 1024 * 1024  # 1 MiB


class LocalStorage:
    def __init__(self, base_dir: Path) -> None:
        self.base_dir = Path(base_dir).resolve()
        self._append_lock = threading.Lock()

    def ensure_dirs(self) -> None:
        for name in ("videos", "results", "quarter_videos", "quarter_chunks"):
            (self.base_dir / name).mkdir(parents=True, exist_ok=True)

    def resolve_path(self, key: str) -> Path:
        if not key or key.startswith("/") or "\\" in key:
            raise ValueError(f"Invalid storage key: {key!r}")
        resolved = (self.base_dir / key).resolve()
        try:
            resolved.relative_to(self.base_dir)
        except ValueError as exc:
            raise ValueError(f"Storage key escapes base_dir: {key!r}") from exc
        return resolved

    async def save_video_upload(
        self,
        job_id: str,
        upload_file: UploadFile,
        max_bytes: int,
    ) -> tuple[str, int]:
        self.ensure_dirs()
        key = f"videos/{job_id}.mp4"
        dest = self.resolve_path(key)
        total_bytes = 0
        header = bytearray()

        try:
            with dest.open("wb") as out:
                while True:
                    chunk = await upload_file.read(CHUNK_SIZE)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise ApiError(
                            413,
                            "file_too_large",
                            "최대 100 MB 파일까지 업로드할 수 있습니다.",
                        )
                    if len(header) < 32:
                        needed = 32 - len(header)
                        header.extend(chunk[:needed])
                    out.write(chunk)
        except ApiError:
            dest.unlink(missing_ok=True)
            raise
        except Exception:
            dest.unlink(missing_ok=True)
            raise

        if total_bytes == 0 or b"ftyp" not in bytes(header):
            dest.unlink(missing_ok=True)
            raise ApiError(
                415,
                "unsupported_media",
                "MP4 형식으로 업로드해 주세요.",
            )

        return key, total_bytes

    def save_result_json(self, job_id: str, data: dict[str, Any]) -> str:
        self.ensure_dirs()
        key = f"results/{job_id}.json"
        self._write_json_atomic(key, data)
        return key

    def _write_json_atomic(self, key: str, data: dict[str, Any]) -> None:
        dest = self.resolve_path(key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(data, ensure_ascii=False, indent=2)
        fd, tmp_name = tempfile.mkstemp(
            prefix=f".{dest.stem}.",
            suffix=".tmp",
            dir=str(dest.parent),
        )
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, dest)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

    def load_result_json(self, result_key: str) -> dict[str, Any]:
        path = self.resolve_path(result_key)
        with path.open("r", encoding="utf-8") as handle:
            return json.load(handle)

    def init_quarter_video(self, quarter_job_id: str) -> str:
        self.ensure_dirs()
        key = f"quarter_videos/{quarter_job_id}.mp4"
        self.resolve_path(key).write_bytes(b"")
        return key

    def get_file_size(self, video_key: str) -> int:
        """Size on disk, or 0 if missing. Waits for an append in progress."""
        path = self.resolve_path(video_key)
        with self._append_lock:
            return path.stat().st_size if path.is_file() else 0

    def append_quarter_video_chunk(
        self, video_key: str, offset: int, data: bytes, max_bytes: int
    ) -> int:
        """Append data at offset, which must be the current size; return the new size."""
        path = self.resolve_path(video_key)
        # Hold the lock so two uploads cannot both pass the offset check.
        with self._append_lock:
            size = path.stat().st_size if path.is_file() else 0
            if size != offset:
                raise ApiError(
                    409,
                    "invalid_state",
                    f"업로드 위치가 맞지 않습니다. 현재 위치: {size}",
                )
            new_size = offset + len(data)
            if new_size > max_bytes:
                raise ApiError(
                    413, "file_too_large", "등록한 파일 크기를 초과했습니다."
                )
            if offset == 0 and len(data) >= 12 and b"ftyp" not in data[:64]:
                raise ApiError(
                    415, "unsupported_media", "MP4 형식으로 업로드해 주세요."
                )
            try:
                with path.open("ab") as out:
                    out.write(data)
            except OSError:
                # Undo a partial write so the client can resume from offset.
                os.truncate(path, offset)
                raise
        return new_size

    def save_quarter_chunk_json(
        self, quarter_job_id: str, chunk_index: int, data: dict[str, Any]
    ) -> str:
        key = f"quarter_chunks/{quarter_job_id}/chunk-{chunk_index:04d}.json"
        self._write_json_atomic(key, data)
        return key

    def load_quarter_chunk_json(self, result_key: str) -> dict[str, Any]:
        return self.load_result_json(result_key)

    def exists(self, key: str) -> bool:
        try:
            return self.resolve_path(key).is_file()
        except ValueError:
            return False

    def delete(self, key: str) -> None:
        path = self.resolve_path(key)
        path.unlink(missing_ok=True)
