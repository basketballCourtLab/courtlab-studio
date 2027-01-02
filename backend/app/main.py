from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.config import REPO_ROOT, Settings
from app.db import Database
from app.demos import DemoRepository
from app.errors import ApiError, error_json
from app.quarter_worker import QuarterJobWorker
from app.routes import auth as auth_routes
from app.routes import demos as demos_routes
from app.routes import jobs as jobs_routes
from app.routes import notes as notes_routes
from app.routes import quarter_jobs as quarter_jobs_routes
from app.routes import reviews as reviews_routes
from app.schemas import CapabilitiesResponse
from app.storage import LocalStorage
from app.worker import JobWorker

logger = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    start_worker: bool = True,
) -> FastAPI:
    resolved_settings = settings or Settings.from_env()
    db = Database(resolved_settings.db_path)
    storage = LocalStorage(resolved_settings.storage_dir)
    worker = JobWorker(resolved_settings, db, storage)
    quarter_worker = QuarterJobWorker(resolved_settings, db, storage)
    demos = DemoRepository(
        resolved_settings.demo_dir,
        resolved_settings.demo_videos_dir,
        resolved_settings.demo_allowlist_path,
        allow_unrestricted=resolved_settings.allow_unrestricted_demos,
    )

    # Initialize eagerly so non-lifespan TestClient usage works out of the box.
    db.init()
    storage.ensure_dirs()
    db.seed_demo_data(storage, resolved_settings.fixture_path)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        db.init()
        storage.ensure_dirs()
        db.seed_demo_data(storage, resolved_settings.fixture_path)
        if start_worker and resolved_settings.quarter_mode_enabled:
            recovered = quarter_worker.recover_pending_chunks()
            if recovered:
                logger.info("Requeued %d unfinished quarter chunks", recovered)
        try:
            yield
        finally:
            worker.shutdown(wait=False)
            quarter_worker.shutdown(wait=False)

    fastapi_app = FastAPI(
        title="CourtLab Prototype API",
        version="1.0.0",
        lifespan=lifespan,
    )

    fastapi_app.state.settings = resolved_settings
    fastapi_app.state.db = db
    fastapi_app.state.storage = storage
    fastapi_app.state.worker = worker
    fastapi_app.state.quarter_worker = quarter_worker
    fastapi_app.state.demos = demos
    fastapi_app.state.start_worker = start_worker

    fastapi_app.add_middleware(
        CORSMiddleware,
        allow_credentials=True,
        allow_origins=list(resolved_settings.allowed_origins),
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @fastapi_app.exception_handler(ApiError)
    async def handle_api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return error_json(exc.status_code, exc.code, exc.message)

    @fastapi_app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request,
        _exc: RequestValidationError,
    ) -> JSONResponse:
        return error_json(400, "invalid_request", "요청 형식을 확인해 주세요.")

    @fastapi_app.exception_handler(Exception)
    async def handle_unexpected_error(
        _request: Request,
        exc: Exception,
    ) -> JSONResponse:
        logger.exception("Unhandled server error", exc_info=exc)
        return error_json(500, "analysis_failed", "서버 오류가 발생했습니다.")

    @fastapi_app.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "worker_mode": resolved_settings.worker_mode,
            "pipeline_baseline": "wm09-service-default",
            "wm09_post_link": resolved_settings.wm09_post_link,
            "demo_count": demos.count(),
        }

    @fastapi_app.get("/api/capabilities", response_model=CapabilitiesResponse)
    def capabilities() -> dict[str, Any]:
        return {
            "worker_mode": resolved_settings.worker_mode,
            "pipeline_baseline": "wm09-service-default",
            "wm09_post_link": resolved_settings.wm09_post_link,
            "wm18_tactics_enabled": resolved_settings.wm18_tactics_enabled,
            "wm18_tactics_version": resolved_settings.wm18_tactics_version,
            "quarter_mode_enabled": resolved_settings.quarter_mode_enabled,
            # What actually runs, whatever the setting says: no real worker exists.
            "quarter_real_inference_enabled": False,
            "limits": {
                "clip_max_duration_ms": resolved_settings.max_duration_ms,
                "clip_max_upload_bytes": resolved_settings.max_upload_bytes,
                "quarter_max_duration_ms": resolved_settings.quarter_max_duration_ms,
                "quarter_max_upload_bytes": resolved_settings.quarter_max_upload_bytes,
                "quarter_chunk_duration_ms": (
                    resolved_settings.quarter_chunk_duration_ms
                ),
                "quarter_overlap_ms": resolved_settings.quarter_overlap_ms,
            },
        }

    fastapi_app.include_router(auth_routes.router, prefix="/api")
    fastapi_app.include_router(jobs_routes.router, prefix="/api")
    fastapi_app.include_router(notes_routes.router, prefix="/api")
    fastapi_app.include_router(reviews_routes.router, prefix="/api")
    fastapi_app.include_router(quarter_jobs_routes.router, prefix="/api")
    fastapi_app.include_router(demos_routes.router, prefix="/api")

    dist_dir = (REPO_ROOT / "frontend" / "dist").resolve()

    @fastapi_app.get("/{path:path}", include_in_schema=False)
    def spa_fallback(path: str):
        if path == "api" or path.startswith("api/"):
            return error_json(404, "not_found", "요청한 경로를 찾을 수 없습니다.")
        if dist_dir.is_dir():
            candidate = (dist_dir / path).resolve()
            try:
                candidate.relative_to(dist_dir)
            except ValueError:
                candidate = dist_dir / "index.html"
            if path and candidate.is_file():
                return FileResponse(candidate)
            index_file = dist_dir / "index.html"
            if index_file.is_file():
                return FileResponse(index_file)
        return error_json(404, "not_found", "요청한 경로를 찾을 수 없습니다.")

    return fastapi_app


app = create_app()
