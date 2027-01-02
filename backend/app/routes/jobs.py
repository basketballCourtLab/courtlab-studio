from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from starlette.datastructures import FormData, UploadFile

from app.auth import get_current_user
from app.db import job_row_to_schema
from app.errors import ApiError
from app.schemas import ID_PATTERN, Job, JobListResponse, Result
from app.video import stream_video_range
from app.worker import sanitize_result

router = APIRouter(prefix="/jobs", tags=["jobs"])

_ID_RE = re.compile(ID_PATTERN)
_ALLOWED_CONTENT_TYPES = {"", "video/mp4", "application/octet-stream"}
_INVALID_UPLOAD_MESSAGE = "영상과 파일 정보를 확인해 주세요."
_TEXT_FIELDS = ("title", "game_label", "team_label", "quarter_label")
# The form is parsed by hand, so its schema is written by hand too.
_UPLOAD_BODY_SCHEMA = {
    "type": "object",
    "required": ["video"],
    "properties": {
        "video": {"type": "string", "format": "binary"},
        "title": {"type": "string", "maxLength": 120},
        "game_label": {"type": "string", "maxLength": 120},
        "team_label": {"type": "string", "maxLength": 120},
        "quarter_label": {"type": "string", "maxLength": 64},
    },
}


def _get_owned_job(request: Request, job_id: str, user_id: str) -> dict[str, Any]:
    if not _ID_RE.fullmatch(job_id):
        raise ApiError(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    job = request.app.state.db.get_job(job_id, user_id)
    if job is None:
        raise ApiError(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return job


def _clean_label(value: str | None, max_length: int) -> str | None:
    stripped = (value or "").strip()
    if len(stripped) > max_length:
        raise ApiError(
            400,
            "invalid_request",
            f"경기·팀·쿼터 정보는 최대 {max_length}자까지 입력할 수 있습니다.",
        )
    return stripped or None


@router.get("", response_model=JobListResponse)
def list_jobs(
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> JobListResponse:
    rows = request.app.state.db.list_jobs(user["id"], limit=50)
    return JobListResponse(items=[job_row_to_schema(row) for row in rows])


@router.post(
    "",
    status_code=202,
    response_model=Job,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"multipart/form-data": {"schema": _UPLOAD_BODY_SCHEMA}},
        }
    },
)
async def create_job(
    request: Request,
    response: Response,
    user: dict[str, Any] = Depends(get_current_user),
) -> Job:
    # Parsed here because FastAPI rejects malformed forms before checking sign-in.
    try:
        form = await request.form()
    except Exception as exc:  # Parsers raise several unrelated types.
        raise ApiError(400, "invalid_request", _INVALID_UPLOAD_MESSAGE) from exc
    try:
        return await _create_job_from_form(request, response, user, form)
    finally:
        await form.close()


async def _create_job_from_form(
    request: Request, response: Response, user: dict[str, Any], form: FormData
) -> Job:
    settings = request.app.state.settings
    storage = request.app.state.storage
    db = request.app.state.db

    video = form.get("video")
    texts = [form.get(name) for name in _TEXT_FIELDS]
    if (
        not isinstance(video, UploadFile)
        or not (video.filename or "").strip()
        or any(isinstance(text, UploadFile) for text in texts)
    ):
        raise ApiError(400, "invalid_request", _INVALID_UPLOAD_MESSAGE)
    title, game_label, team_label, quarter_label = texts

    if title is not None:
        stripped_title = title.strip()
        if len(stripped_title) > 120:
            raise ApiError(
                400,
                "invalid_request",
                "제목은 최대 120자까지 입력할 수 있습니다.",
            )
    else:
        stripped_title = ""

    if stripped_title:
        resolved_title = stripped_title
    else:
        stem = Path(video.filename).stem.strip()
        resolved_title = stem[:120] if stem else "업로드 클립"

    resolved_game_label = _clean_label(game_label, 120)
    resolved_team_label = _clean_label(team_label, 120)
    resolved_quarter_label = _clean_label(quarter_label, 64)

    # Allow small multipart framing overhead; exact video byte cap is enforced in save_video_upload.
    content_length_raw = request.headers.get("content-length")
    if content_length_raw:
        try:
            content_length = int(content_length_raw)
        except ValueError:
            content_length = 0
        if content_length > settings.max_upload_bytes + 65_536:
            raise ApiError(
                413,
                "file_too_large",
                "최대 100 MB 파일까지 업로드할 수 있습니다.",
            )

    raw_content_type = (video.content_type or "").split(";", 1)[0].strip().lower()
    if raw_content_type not in _ALLOWED_CONTENT_TYPES:
        raise ApiError(415, "unsupported_media", "MP4 형식으로 업로드해 주세요.")

    job_id = f"job-{uuid.uuid4().hex[:12]}"
    video_key, _ = await storage.save_video_upload(
        job_id,
        video,
        settings.max_upload_bytes,
    )

    pipeline_version = "command-v1" if settings.worker_mode == "command" else "mock-v1"
    row = db.create_job(
        job_id=job_id,
        owner_id=user["id"],
        title=resolved_title,
        video_key=video_key,
        pipeline_version=pipeline_version,
        game_label=resolved_game_label,
        team_label=resolved_team_label,
        quarter_label=resolved_quarter_label,
        worker_mode=settings.worker_mode,
        is_synthetic=settings.worker_mode == "mock",
    )

    if getattr(request.app.state, "start_worker", True):
        request.app.state.worker.enqueue(job_id)

    response.headers["Location"] = f"/api/jobs/{job_id}"
    return job_row_to_schema(row)


@router.get("/{job_id}", response_model=Job)
def get_job(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> Job:
    row = _get_owned_job(request, job_id, user["id"])
    return job_row_to_schema(row)


@router.post("/{job_id}/retry", status_code=202, response_model=Job)
def retry_job(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> Job:
    storage = request.app.state.storage
    job = _get_owned_job(request, job_id, user["id"])

    updated = None
    if (
        job["state"] == "failed"
        and job.get("video_key")
        and storage.exists(job["video_key"])
    ):
        # None when a concurrent retry already requeued the job.
        updated = request.app.state.db.reset_job_for_retry(job_id)
    if updated is None:
        raise ApiError(
            409,
            "invalid_state",
            "실패한 업로드 작업만 다시 시도할 수 있습니다.",
        )

    if getattr(request.app.state, "start_worker", True):
        request.app.state.worker.enqueue(job_id)
    return job_row_to_schema(updated)


@router.get("/{job_id}/result", response_model=Result)
def get_job_result(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> Result:
    settings = request.app.state.settings
    storage = request.app.state.storage
    job = _get_owned_job(request, job_id, user["id"])

    if job["state"] in ("queued", "processing"):
        raise ApiError(409, "result_pending", "분석 결과를 준비하고 있습니다.")
    if job["state"] == "failed" or not job.get("result_key"):
        raise ApiError(409, "no_result", "분석 결과가 없습니다.")

    result = storage.load_result_json(job["result_key"])

    playback_url: str | None = None
    if job.get("video_key") and storage.exists(job["video_key"]):
        playback_url = f"/api/jobs/{job_id}/video"
    elif (
        job_id == "demo-job-01"
        and settings.demo_video_path
        and settings.demo_video_path.is_file()
    ):
        playback_url = f"/api/jobs/{job_id}/video"

    if isinstance(result.get("clip"), dict):
        result["clip"]["playback_url"] = playback_url

    # The stored file may predate the current rules; it is left unchanged.
    return sanitize_result(Result.model_validate(result), settings)


@router.get("/{job_id}/video")
def get_job_video(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    settings = request.app.state.settings
    storage = request.app.state.storage
    job = _get_owned_job(request, job_id, user["id"])

    video_path: Path | None = None
    if job.get("video_key") and storage.exists(job["video_key"]):
        video_path = storage.resolve_path(job["video_key"])
    elif (
        job_id == "demo-job-01"
        and settings.demo_video_path
        and settings.demo_video_path.is_file()
    ):
        video_path = settings.demo_video_path

    if video_path is None or not video_path.is_file():
        raise ApiError(404, "not_found", "영상을 찾을 수 없습니다.")

    return stream_video_range(request, video_path)
