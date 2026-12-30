"""Public, read-only demo endpoints. These intentionally require no login."""

from __future__ import annotations

import re

from fastapi import APIRouter, Request, Response

from app.demos import DemoRepository
from app.errors import ApiError
from app.schemas import ID_PATTERN, DemoListResponse, NoteListResponse, Result
from app.video import stream_video_range

router = APIRouter(prefix="/demos", tags=["demos"])

_ID_RE = re.compile(ID_PATTERN)


def _demo_not_found() -> ApiError:
    return ApiError(404, "not_found", "데모 경기를 찾을 수 없습니다.")


def _get_repository(request: Request, demo_id: str) -> DemoRepository:
    if not _ID_RE.fullmatch(demo_id):
        raise _demo_not_found()
    return request.app.state.demos


@router.get("", response_model=DemoListResponse)
def list_demos(request: Request) -> DemoListResponse:
    return DemoListResponse(items=request.app.state.demos.list_demos())


@router.get("/{demo_id}/result", response_model=Result)
def get_demo_result(demo_id: str, request: Request) -> Result:
    result = _get_repository(request, demo_id).get_result(demo_id)
    if result is None:
        raise _demo_not_found()
    return result


@router.get("/{demo_id}/notes", response_model=NoteListResponse)
def get_demo_notes(demo_id: str, request: Request) -> NoteListResponse:
    notes = _get_repository(request, demo_id).get_notes(demo_id)
    if notes is None:
        raise _demo_not_found()
    return NoteListResponse(items=notes)


@router.get("/{demo_id}/video")
def get_demo_video(demo_id: str, request: Request) -> Response:
    demos = _get_repository(request, demo_id)
    # Only catalogued demos are public, even if a stray video file exists.
    if demos.get_notes(demo_id) is None:
        raise _demo_not_found()
    video_path = demos.resolve_video_path(demo_id)
    if video_path is None:
        raise ApiError(404, "not_found", "데모 영상을 찾을 수 없습니다.")
    return stream_video_range(
        request, video_path, cache_control="public, max-age=3600"
    )
