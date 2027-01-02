from __future__ import annotations

import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request
from starlette.concurrency import run_in_threadpool

from app.auth import get_current_user
from app.db import note_row_to_schema
from app.errors import ApiError
from app.schemas import ID_PATTERN, Note, NoteInput, NoteListResponse

router = APIRouter(prefix="/jobs", tags=["notes"])

_ID_RE = re.compile(ID_PATTERN)
_INVALID_NOTE_MESSAGE = "장면과 재생 위치, 메모를 확인해 주세요."


def _get_owned_job(request: Request, job_id: str, user_id: str) -> dict[str, Any]:
    if not _ID_RE.fullmatch(job_id):
        raise ApiError(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    job = request.app.state.db.get_job(job_id, user_id)
    if job is None:
        raise ApiError(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return job


@router.get("/{job_id}/notes", response_model=NoteListResponse)
def list_notes(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> NoteListResponse:
    _get_owned_job(request, job_id, user["id"])
    rows = request.app.state.db.list_notes(job_id)
    return NoteListResponse(items=[note_row_to_schema(row) for row in rows])


@router.post(
    "/{job_id}/notes",
    status_code=201,
    response_model=Note,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": NoteInput.model_json_schema()}},
        }
    },
)
async def create_note(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> Note:
    # Parsed here because FastAPI rejects malformed JSON before checking sign-in.
    try:
        payload = NoteInput.model_validate(await request.json())
    except ValueError as exc:  # Covers bad JSON, bad UTF-8 and failed validation.
        raise ApiError(400, "invalid_request", _INVALID_NOTE_MESSAGE) from exc
    # Database and file access would block the event loop.
    return await run_in_threadpool(_save_note, request, job_id, user, payload)


def _save_note(
    request: Request, job_id: str, user: dict[str, Any], payload: NoteInput
) -> Note:
    db = request.app.state.db
    storage = request.app.state.storage
    job = _get_owned_job(request, job_id, user["id"])

    if job["state"] in ("queued", "processing"):
        raise ApiError(409, "result_pending", "분석 결과를 준비하고 있습니다.")
    if job["state"] == "failed" or not job.get("result_key"):
        raise ApiError(409, "no_result", "분석 결과가 없습니다.")

    stripped_text = payload.text.strip()
    if not stripped_text or len(stripped_text) > 2000:
        raise ApiError(400, "invalid_request", _INVALID_NOTE_MESSAGE)

    result = storage.load_result_json(job["result_key"])
    scenes = result.get("scenes") or []
    scene = next(
        (item for item in scenes if item.get("id") == payload.scene_id),
        None,
    )
    if scene is None:
        raise ApiError(400, "invalid_request", _INVALID_NOTE_MESSAGE)

    duration_ms = int(result["clip"]["duration_ms"])
    start_ms = int(scene["start_ms"])
    end_ms = int(scene["end_ms"])

    if not (0 <= payload.t_ms <= duration_ms):
        raise ApiError(400, "invalid_request", _INVALID_NOTE_MESSAGE)

    if start_ms == end_ms:
        in_scene = payload.t_ms == start_ms
    else:
        in_scene = start_ms <= payload.t_ms < end_ms

    if not in_scene:
        raise ApiError(400, "invalid_request", _INVALID_NOTE_MESSAGE)

    row = db.create_note(
        note_id=f"note-{uuid.uuid4().hex[:12]}",
        job_id=job_id,
        scene_id=payload.scene_id,
        t_ms=payload.t_ms,
        author_id=user["id"],
        text=stripped_text,
    )
    return note_row_to_schema(row)
