from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request, Response

from app.auth import SESSION_COOKIE, get_current_user
from app.errors import ApiError
from app.schemas import LoginInput, SessionStatusResponse, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=UserResponse)
def login(
    payload: LoginInput,
    request: Request,
    response: Response,
) -> UserResponse:
    db = request.app.state.db
    settings = request.app.state.settings
    user = db.verify_user(payload.email, payload.password)
    if user is None:
        raise ApiError(
            401,
            "unauthenticated",
            "이메일 또는 비밀번호가 올바르지 않습니다.",
        )

    token = db.create_session(user["id"], settings.session_ttl_hours)
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )
    return UserResponse(id=user["id"], email=user["email"], name=user["name"])


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response) -> Response:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        request.app.state.db.delete_session(token)
    response.delete_cookie(key=SESSION_COOKIE, path="/")
    response.status_code = 204
    return response


@router.get("/me", response_model=UserResponse)
def me(user: dict[str, Any] = Depends(get_current_user)) -> UserResponse:
    return UserResponse(id=user["id"], email=user["email"], name=user["name"])


@router.get("/session", response_model=SessionStatusResponse)
def session_status(request: Request) -> SessionStatusResponse:
    """Report login state without a 401, so anonymous page loads stay quiet."""
    token = request.cookies.get(SESSION_COOKIE)
    user = request.app.state.db.get_user_by_session(token) if token else None
    if user is None:
        return SessionStatusResponse(authenticated=False, user=None)
    return SessionStatusResponse(
        authenticated=True,
        user=UserResponse(id=user["id"], email=user["email"], name=user["name"]),
    )
