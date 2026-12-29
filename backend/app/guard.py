"""ASGI guard for API writes: read-only mode and request size limits.

It runs before routing, because FastAPI reads and parses the whole body before
any route dependency gets a chance to refuse the request.
"""

from __future__ import annotations

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Settings

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
# Every other write is a coach note. Its text fields allow about 12,000 characters.
MAX_SMALL_BODY_BYTES = 256 * 1024


class WriteGuard:
    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] in SAFE_METHODS or not scope["path"].startswith("/api/"):
            return await self.app(scope, receive, send)

        if self.settings.read_only:
            response = JSONResponse({"detail": "This server is read-only."}, status_code=403)
            return await response(scope, receive, send)

        limit = self.settings.max_upload_bytes
        if scope["path"].rstrip("/") != "/api/jobs":
            limit = min(limit, MAX_SMALL_BODY_BYTES)
        too_large = f"Request body is larger than the {limit} byte limit."

        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            response = JSONResponse({"detail": too_large}, status_code=413)
            return await response(scope, receive, send)

        received = 0

        async def limited_receive() -> Message:
            # Chunked uploads declare no length, so count what actually arrives.
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise HTTPException(413, too_large)
            return message

        await self.app(scope, limited_receive, send)
