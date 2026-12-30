from __future__ import annotations

import json
import math
import re
import shutil
import struct
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

from fastapi import Request
from fastapi.responses import Response, StreamingResponse

DECODE_ERROR_MESSAGE = "영상을 디코딩할 수 없습니다. H.264 MP4 파일인지 확인해 주세요."
DURATION_ERROR_MESSAGE = "최대 30초 길이의 클립만 분석할 수 있습니다."

_CHUNK_SIZE = 64 * 1024
_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


@dataclass(frozen=True)
class VideoProbeResult:
    duration_ms: int
    width: int | None
    height: int | None
    codec: str | None


def _has_ftyp_box(path: Path) -> bool:
    try:
        with path.open("rb") as fh:
            header = fh.read(64)
    except OSError:
        return False
    return len(header) >= 12 and b"ftyp" in header


def _parse_int_or_none(value: object) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        parsed = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _parse_duration_sec(value: object) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        parsed = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not math.isfinite(parsed) or parsed <= 0:
        return None
    return parsed


def _probe_with_ffprobe(path: Path, ffprobe_bin: str) -> VideoProbeResult:
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height,duration:format=duration",
        "-of",
        "json",
        str(path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError(DECODE_ERROR_MESSAGE) from exc

    if proc.returncode != 0:
        raise ValueError(DECODE_ERROR_MESSAGE)

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ValueError(DECODE_ERROR_MESSAGE) from exc

    streams = payload.get("streams")
    if not isinstance(streams, list) or not streams:
        raise ValueError(DECODE_ERROR_MESSAGE)

    stream = streams[0] if isinstance(streams[0], dict) else {}
    fmt = payload.get("format") if isinstance(payload.get("format"), dict) else {}

    duration_sec = _parse_duration_sec(fmt.get("duration"))
    if duration_sec is None:
        duration_sec = _parse_duration_sec(stream.get("duration"))
    if duration_sec is None:
        raise ValueError(DECODE_ERROR_MESSAGE)

    duration_ms = max(1, int(round(duration_sec * 1000)))
    width = _parse_int_or_none(stream.get("width"))
    height = _parse_int_or_none(stream.get("height"))
    codec_raw = stream.get("codec_name")
    codec = str(codec_raw) if isinstance(codec_raw, str) and codec_raw else None

    return VideoProbeResult(
        duration_ms=duration_ms,
        width=width,
        height=height,
        codec=codec,
    )


def _iter_mp4_boxes(fh, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    offset = start
    while offset + 8 <= end:
        fh.seek(offset)
        header = fh.read(8)
        if len(header) < 8:
            break
        size, box_type = struct.unpack(">I4s", header)
        header_len = 8
        if size == 1:
            ext = fh.read(8)
            if len(ext) < 8:
                break
            (size,) = struct.unpack(">Q", ext)
            header_len = 16
        elif size == 0:
            size = end - offset

        if size < header_len or offset + size > end:
            break

        yield box_type, offset + header_len, offset + size
        offset += size


def _probe_with_mvhd(path: Path) -> VideoProbeResult:
    file_size = path.stat().st_size
    has_ftyp = False
    moov_bounds: tuple[int, int] | None = None

    try:
        with path.open("rb") as fh:
            for box_type, payload_start, box_end in _iter_mp4_boxes(fh, 0, file_size):
                if box_type == b"ftyp":
                    has_ftyp = True
                elif box_type == b"moov":
                    moov_bounds = (payload_start, box_end)

            if not has_ftyp or moov_bounds is None:
                raise ValueError(DECODE_ERROR_MESSAGE)

            for box_type, payload_start, box_end in _iter_mp4_boxes(
                fh, moov_bounds[0], moov_bounds[1]
            ):
                if box_type != b"mvhd":
                    continue
                fh.seek(payload_start)
                version_flags = fh.read(4)
                if len(version_flags) < 4:
                    break
                version = version_flags[0]
                if version == 0:
                    data = fh.read(16)
                    if len(data) < 16:
                        break
                    _, _, timescale, duration = struct.unpack(">IIII", data)
                elif version == 1:
                    data = fh.read(28)
                    if len(data) < 28:
                        break
                    _, _, timescale, duration = struct.unpack(">QQIQ", data)
                else:
                    break

                if timescale <= 0 or duration <= 0:
                    raise ValueError(DECODE_ERROR_MESSAGE)

                duration_ms = max(1, int(round((duration / timescale) * 1000)))
                return VideoProbeResult(
                    duration_ms=duration_ms,
                    width=None,
                    height=None,
                    codec=None,
                )
    except OSError as exc:
        raise ValueError(DECODE_ERROR_MESSAGE) from exc

    raise ValueError(DECODE_ERROR_MESSAGE)


def probe_mp4(path: Path, max_duration_ms: int = 30_000) -> VideoProbeResult:
    if not path.is_file() or path.stat().st_size <= 0:
        raise ValueError(DECODE_ERROR_MESSAGE)

    if not _has_ftyp_box(path):
        raise ValueError(DECODE_ERROR_MESSAGE)

    ffprobe_bin = shutil.which("ffprobe")
    if ffprobe_bin:
        result = _probe_with_ffprobe(path, ffprobe_bin)
    else:
        result = _probe_with_mvhd(path)

    if result.duration_ms > max_duration_ms:
        raise ValueError(DURATION_ERROR_MESSAGE)

    return result


def _file_chunk_iterator(path: Path, start: int, length: int) -> Iterator[bytes]:
    with path.open("rb") as fh:
        fh.seek(start)
        remaining = length
        while remaining > 0:
            chunk = fh.read(min(_CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _parse_range_header(range_header: str, file_size: int) -> tuple[int, int] | None:
    match = _RANGE_RE.match(range_header.strip())
    if not match or file_size <= 0:
        return None

    start_str, end_str = match.groups()
    if not start_str and not end_str:
        return None

    if not start_str:
        # Suffix byte range: bytes=-N
        suffix = int(end_str)
        if suffix <= 0:
            return None
        start = max(0, file_size - suffix)
        end = file_size - 1
        return start, end

    start = int(start_str)
    if start >= file_size:
        return None

    if not end_str:
        end = file_size - 1
    else:
        end = min(int(end_str), file_size - 1)

    if end < start:
        return None

    return start, end


def stream_video_range(
    request: Request,
    video_path: Path,
    *,
    cache_control: str = "private, max-age=300",
) -> Response:
    file_size = video_path.stat().st_size
    base_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": cache_control,
    }

    range_header = request.headers.get("range")
    if not range_header:
        headers = {
            **base_headers,
            "Content-Length": str(file_size),
        }
        return StreamingResponse(
            _file_chunk_iterator(video_path, 0, file_size),
            status_code=200,
            media_type="video/mp4",
            headers=headers,
        )

    parsed_range = _parse_range_header(range_header, file_size)
    if parsed_range is None:
        return Response(
            status_code=416,
            headers={
                **base_headers,
                "Content-Range": f"bytes */{file_size}",
            },
        )

    start, end = parsed_range
    content_length = end - start + 1
    headers = {
        **base_headers,
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(content_length),
    }
    return StreamingResponse(
        _file_chunk_iterator(video_path, start, content_length),
        status_code=206,
        media_type="video/mp4",
        headers=headers,
    )
