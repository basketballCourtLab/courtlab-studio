"""CourtLab Possession Studio API. Run: uvicorn app.main:app --port 8000"""

from __future__ import annotations

import logging
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .guard import WriteGuard
from .routes import jobs, reviews, scenes, stats
from .store import LimitReachedError, NotFoundError, Store

logger = logging.getLogger("courtlab")

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
TIMING_HEADER = "X-Process-Time-Ms"


def create_app(store: Store | None = None) -> FastAPI:
    app = FastAPI(title="CourtLab Possession Studio API", version="1.0.0")
    app.state.store = store or Store()
    settings = app.state.store.settings

    app.add_middleware(WriteGuard, settings=settings)

    # The API has no authentication, so only pages served from this machine, or from an origin
    # listed in COURTLAB_ALLOWED_ORIGINS, may call it from a browser. Added after the guard so
    # its refusals carry CORS headers too.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[TIMING_HEADER],
    )

    # Added last so it is outermost and also times CORS preflights and failures.
    @app.middleware("http")
    async def add_process_time(request: Request, call_next):
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("Unhandled error on %s %s", request.method, request.url.path)
            response = JSONResponse({"detail": "Internal server error"}, status_code=500)
        response.headers[TIMING_HEADER] = f"{(time.perf_counter() - start) * 1000:.2f}"
        return response

    @app.exception_handler(NotFoundError)
    async def not_found(_: Request, exc: NotFoundError):
        return JSONResponse({"detail": str(exc)}, status_code=404)

    @app.exception_handler(LimitReachedError)
    async def limit_reached(_: Request, exc: LimitReachedError):
        return JSONResponse({"detail": str(exc)}, status_code=429)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError):
        # FastAPI's default echoes the input, which can be a multi-MB upload or contain NaN.
        errors = [{key: e[key] for key in ("loc", "msg", "type")} for e in exc.errors()]
        return JSONResponse({"detail": errors}, status_code=422)

    for module in (scenes, stats, jobs, reviews):
        app.include_router(module.router, prefix="/api")

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str):
        index = FRONTEND_DIST / "index.html"
        if path == "api" or path.startswith("api/") or not index.is_file():
            raise HTTPException(404, "Not found")
        asset = (FRONTEND_DIST / path).resolve()
        if asset.is_file() and asset.is_relative_to(FRONTEND_DIST.resolve()):
            return FileResponse(asset)
        return FileResponse(index)

    return app


app = create_app()
