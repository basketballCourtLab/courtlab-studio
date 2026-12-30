from __future__ import annotations

from typing import Any

from fastapi import Request

from app.errors import ApiError

SESSION_COOKIE = "courtlab_session"


def get_current_user(request: Request) -> dict[str, Any]:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise ApiError(401, "unauthenticated", "로그인이 필요합니다.")
    user = request.app.state.db.get_user_by_session(token)
    if user is None:
        raise ApiError(401, "unauthenticated", "로그인이 필요합니다.")
    return user
