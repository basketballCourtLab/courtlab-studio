from __future__ import annotations

import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Path, Query, Request, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app.auth import get_current_user
from app.db import (
    COMPLETED_CHUNK_STATES,
    quarter_chunk_row_to_schema,
    quarter_job_row_to_schema,
)
from app.errors import ApiError
from app.quarter_worker import QUARTER_PIPELINE_VERSION
from app.schemas import (
    ID_PATTERN,
    QuarterChunkResult,
    QuarterChunksPageResponse,
    QuarterChunkSummary,
    QuarterJob,
    QuarterJobCreateInput,
    QuarterJobListResponse,
    QuarterJobManifest,
    QuarterUploadProgress,
)
from app.video import stream_video_range
from app.worker import sanitize_quarter_chunk

router = APIRouter(prefix="/v2/quarter-jobs", tags=["quarter-jobs"])

_ID_RE = re.compile(ID_PATTERN)
# Large request bodies are appended in parts of about this size.
_WRITE_SIZE = 8 * 1024 * 1024


def _quarter_user(
    request: Request, user: dict[str, Any] = Depends(get_current_user)
) -> dict[str, Any]:
    """Sign-in is checked first, then the feature gate."""
    if not request.app.state.settings.quarter_mode_enabled:
        raise ApiError(
            403,
            "feature_disabled",
            "쿼터 단위 분석 기능은 현재 비활성화되어 있습니다.",
        )
    return user


def _owned_job(
    quarter_job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(_quarter_user),
) -> dict[str, Any]:
    job = None
    if _ID_RE.fullmatch(quarter_job_id):
        job = request.app.state.db.get_quarter_job(quarter_job_id, user["id"])
    if job is None:
        raise ApiError(404, "not_found", "분석 작업을 찾을 수 없습니다.")
    return job


CurrentUser = Annotated[dict[str, Any], Depends(_quarter_user)]
OwnedJob = Annotated[dict[str, Any], Depends(_owned_job)]


def _too_large() -> ApiError:
    return ApiError(413, "file_too_large", "업로드할 수 있는 파일 크기를 초과했습니다.")


async def _create_input(request: Request, _user: CurrentUser) -> QuarterJobCreateInput:
    # Parsed here because FastAPI rejects malformed JSON before checking sign-in.
    try:
        return QuarterJobCreateInput.model_validate_json(await request.body())
    except ValidationError as exc:
        if any(
            error["loc"] == ("total_bytes",) and error["type"] == "less_than_equal"
            for error in exc.errors()
        ):
            raise _too_large() from exc
        raise ApiError(400, "invalid_request", "쿼터 정보를 확인해 주세요.") from exc


def _has_video(request: Request, job: dict[str, Any]) -> bool:
    return bool(job["upload_complete"]) and request.app.state.storage.exists(
        job["video_key"]
    )


def _job_schema(
    request: Request, job: dict[str, Any], chunks: list[dict[str, Any]]
) -> QuarterJob:
    return quarter_job_row_to_schema(job, chunks, has_video=_has_video(request, job))


def _upload_progress(job: dict[str, Any]) -> QuarterUploadProgress:
    return QuarterUploadProgress(
        quarter_job_id=job["id"],
        uploaded_bytes=job["uploaded_bytes"],
        total_bytes=job["total_bytes"],
        upload_complete=bool(job["upload_complete"]),
        progress_pct=round(100 * job["uploaded_bytes"] / job["total_bytes"], 2),
    )


def _reconcile_upload(request: Request, job: dict[str, Any]) -> dict[str, Any]:
    """Match an unfinished upload to the file on disk; plan it if all bytes arrived.

    Recovers from a stop between writing the file, updating the database and
    planning the chunks.
    """
    if job["state"] != "uploading":
        return job
    state = request.app.state
    size = state.storage.get_file_size(job["video_key"])
    if size != job["uploaded_bytes"]:
        job = state.db.sync_quarter_upload_bytes(job["id"], job["uploaded_bytes"], size)
    if size == job["total_bytes"] and job["state"] == "uploading":
        job = _finish_upload(request, job["id"])
    return job


def _finish_upload(request: Request, quarter_job_id: str) -> dict[str, Any]:
    state = request.app.state
    state.quarter_worker.plan_and_enqueue(
        quarter_job_id, auto_enqueue=state.start_worker
    )
    return state.db.get_quarter_job_internal(quarter_job_id)


@router.get("", response_model=QuarterJobListResponse)
def list_quarter_jobs(request: Request, user: CurrentUser) -> QuarterJobListResponse:
    db = request.app.state.db
    return QuarterJobListResponse(
        items=[
            _job_schema(request, job, db.list_quarter_chunks(job["id"]))
            for job in db.list_quarter_jobs(user["id"])
        ]
    )


@router.post(
    "",
    status_code=201,
    response_model=QuarterJob,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": QuarterJobCreateInput.model_json_schema()}
            },
        }
    },
)
def create_quarter_job(
    request: Request,
    response: Response,
    user: CurrentUser,
    body: Annotated[QuarterJobCreateInput, Depends(_create_input)],
) -> QuarterJob:
    settings = request.app.state.settings
    if body.total_bytes > settings.quarter_max_upload_bytes:
        raise _too_large()

    # Omitted values follow the server limits, which may be below the schema defaults.
    chunk_duration_ms = (
        body.chunk_duration_ms
        if "chunk_duration_ms" in body.model_fields_set
        else min(body.chunk_duration_ms, settings.quarter_chunk_duration_ms)
    )
    overlap_ms = (
        body.overlap_ms
        if "overlap_ms" in body.model_fields_set
        else min(body.overlap_ms, settings.quarter_overlap_ms)
    )
    title = body.title.strip()
    if (
        not title
        or (body.expected_duration_ms or 0) > settings.quarter_max_duration_ms
        or chunk_duration_ms > settings.quarter_chunk_duration_ms
        or overlap_ms > settings.quarter_overlap_ms
    ):
        raise ApiError(
            400, "invalid_request", "제목, 영상 길이, 구간 설정을 확인해 주세요."
        )

    quarter_job_id = f"quarter-{uuid.uuid4().hex[:12]}"
    job = request.app.state.db.create_quarter_job(
        quarter_job_id=quarter_job_id,
        owner_id=user["id"],
        title=title,
        video_key=request.app.state.storage.init_quarter_video(quarter_job_id),
        total_bytes=body.total_bytes,
        # No real pipeline exists yet, whatever the real-inference setting says.
        pipeline_version=QUARTER_PIPELINE_VERSION,
        is_synthetic=True,
        real_inference_enabled=False,
        chunk_duration_ms=chunk_duration_ms,
        overlap_ms=overlap_ms,
        duration_ms=body.expected_duration_ms,
        game_label=(body.game_label or "").strip() or None,
        team_label=(body.team_label or "").strip() or None,
        quarter_label=(body.quarter_label or "").strip() or None,
    )
    response.headers["Location"] = f"/api/v2/quarter-jobs/{quarter_job_id}"
    return _job_schema(request, job, [])


@router.get("/{quarter_job_id}", response_model=QuarterJobManifest)
def get_quarter_job(request: Request, job: OwnedJob) -> QuarterJobManifest:
    job = _reconcile_upload(request, job)
    chunks = request.app.state.db.list_quarter_chunks(job["id"])
    return QuarterJobManifest(
        job=_job_schema(request, job, chunks),
        chunks=[quarter_chunk_row_to_schema(chunk) for chunk in chunks],
    )


@router.get("/{quarter_job_id}/upload", response_model=QuarterUploadProgress)
def get_quarter_upload(request: Request, job: OwnedJob) -> QuarterUploadProgress:
    return _upload_progress(_reconcile_upload(request, job))


@router.put("/{quarter_job_id}/upload", response_model=QuarterUploadProgress)
async def upload_quarter_part(request: Request, job: OwnedJob) -> QuarterUploadProgress:
    state = request.app.state
    try:
        offset = int(request.headers.get("upload-offset", "0"))
    except ValueError:
        offset = -1
    if offset < 0:
        raise ApiError(400, "invalid_request", "업로드 위치를 확인해 주세요.")
    was_uploading = job["state"] == "uploading"
    job = await run_in_threadpool(_reconcile_upload, request, job)
    if job["upload_complete"] and was_uploading:
        # All bytes were already stored; only the last step had been missed.
        return _upload_progress(job)
    if job["upload_complete"]:
        raise ApiError(409, "invalid_state", "이미 업로드가 완료된 작업입니다.")
    if offset != job["uploaded_bytes"]:
        raise ApiError(
            409,
            "invalid_state",
            f"업로드 위치가 맞지 않습니다. 현재 위치: {job['uploaded_bytes']}",
        )

    total_bytes = job["total_bytes"]
    too_large = ApiError(413, "file_too_large", "등록한 파일 크기를 초과했습니다.")
    content_length = request.headers.get("content-length", "")
    if content_length.isdecimal() and offset + int(content_length) > total_bytes:
        raise too_large

    def append(position: int, data: bytes) -> dict[str, Any]:
        new_size = state.storage.append_quarter_video_chunk(
            job["video_key"], position, data, total_bytes
        )
        return state.db.sync_quarter_upload_bytes(job["id"], position, new_size)

    # Saving as we go bounds memory and lets a dropped connection resume.
    updated = job
    buffer = bytearray()
    async for data in request.stream():
        buffer.extend(data)
        if updated["uploaded_bytes"] + len(buffer) > total_bytes:
            raise too_large
        if len(buffer) >= _WRITE_SIZE:
            updated = await run_in_threadpool(
                append, updated["uploaded_bytes"], bytes(buffer)
            )
            buffer.clear()
    if buffer:
        updated = await run_in_threadpool(
            append, updated["uploaded_bytes"], bytes(buffer)
        )
    if updated is job:
        raise ApiError(400, "invalid_request", "업로드할 데이터가 없습니다.")

    if updated["uploaded_bytes"] == total_bytes:
        # Planning also marks the upload complete.
        updated = await run_in_threadpool(_finish_upload, request, job["id"])
    return _upload_progress(updated)


@router.get("/{quarter_job_id}/chunks", response_model=QuarterChunksPageResponse)
def list_quarter_chunks(
    request: Request,
    job: OwnedJob,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=10)] = 5,
    t_ms: Annotated[int | None, Query(ge=0)] = None,
) -> QuarterChunksPageResponse:
    settings, storage = request.app.state.settings, request.app.state.storage
    chunks = request.app.state.db.list_quarter_chunks(job["id"])
    if t_ms is None:
        selected = chunks[offset : offset + limit]
    elif chunks and t_ms == job["duration_ms"]:
        selected = chunks[-1:]
    else:
        selected = [
            chunk
            for chunk in chunks
            if chunk["canonical_start_ms"] <= t_ms < chunk["canonical_end_ms"]
        ]
    return QuarterChunksPageResponse(
        quarter_job_id=job["id"],
        offset=offset,
        limit=limit,
        total_chunks=len(chunks),
        items=[
            sanitize_quarter_chunk(
                QuarterChunkResult.model_validate(
                    storage.load_quarter_chunk_json(chunk["result_key"])
                ),
                settings,
            )
            for chunk in selected
            if chunk["state"] in COMPLETED_CHUNK_STATES
        ],
    )


@router.post(
    "/{quarter_job_id}/chunks/{chunk_index}/retry",
    status_code=202,
    response_model=QuarterChunkSummary,
)
def retry_quarter_chunk(
    request: Request,
    job: OwnedJob,
    chunk_index: Annotated[int, Path(ge=0, le=1_000_000)],
) -> QuarterChunkSummary:
    state = request.app.state
    chunk = state.db.reset_quarter_chunk_for_retry(job["id"], chunk_index)
    if chunk is None:
        if state.db.get_quarter_chunk(job["id"], chunk_index) is None:
            raise ApiError(404, "not_found", "분석 구간을 찾을 수 없습니다.")
        raise ApiError(
            409, "invalid_state", "실패한 구간만 다시 시도할 수 있습니다."
        )
    state.quarter_worker.refresh_job_progress(job["id"])
    if state.start_worker:
        state.quarter_worker.enqueue_chunk(job["id"], chunk_index)
    return quarter_chunk_row_to_schema(chunk)


@router.get("/{quarter_job_id}/video")
def get_quarter_video(request: Request, job: OwnedJob) -> Response:
    if not _has_video(request, job):
        raise ApiError(404, "not_found", "영상을 찾을 수 없습니다.")
    return stream_video_range(
        request, request.app.state.storage.resolve_path(job["video_key"])
    )
