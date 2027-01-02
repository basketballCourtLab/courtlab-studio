from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import ValidationError

from app.auth import get_current_user
from app.db import scene_review_row_to_schema
from app.errors import ApiError
from app.routes.jobs import _get_owned_job
from app.schemas import (
    Result,
    SceneReviewInput,
    SceneReviewListResponse,
    SceneReviewRecord,
)
from app.worker import sanitize_result

router = APIRouter(prefix="/jobs", tags=["reviews"])

# Nested models are already published as components by the response schema.
_REVIEW_BODY_SCHEMA = SceneReviewInput.model_json_schema(
    ref_template="#/components/schemas/{model}"
)
_REVIEW_BODY_SCHEMA.pop("$defs", None)


async def _review_input(
    request: Request, _user: Annotated[dict[str, Any], Depends(get_current_user)]
) -> SceneReviewInput:
    # Parsed here because FastAPI rejects malformed JSON before checking sign-in.
    try:
        return SceneReviewInput.model_validate_json(await request.body())
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", "요청 형식을 확인해 주세요.") from exc


def _validate_review(payload: SceneReviewInput, result: dict[str, Any]) -> None:
    invalid = ApiError(400, "invalid_request", "검토 내용을 확인해 주세요.")

    scenes = result.get("scenes") or []
    scene = next((item for item in scenes if item["id"] == payload.scene_id), None)
    if scene is None:
        raise invalid

    player_ids = [item.player_id for item in payload.roster_assignments]
    slots = [item.scene_slot for item in payload.roster_assignments]
    if len(set(player_ids)) != len(player_ids) or len(set(slots)) != len(slots):
        raise invalid
    players = scene.get("scene_players") or result.get("players") or []
    if not set(player_ids) <= {player["id"] for player in players}:
        raise invalid
    if any(item.scene_slot[0] != item.team for item in payload.roster_assignments):
        raise invalid

    candidates = scene.get("original_candidates") or []
    candidate_ids = {
        item.candidate_id
        for item in payload.roster_assignments
        if item.candidate_id is not None
    }
    if not candidate_ids <= {candidate["candidate_id"] for candidate in candidates}:
        raise invalid
    if payload.roster_decision == "confirmed" and candidates and not player_ids:
        raise invalid

    known_events = {event["id"] for event in scene.get("tactical_events") or []}
    event_ids = [item.event_id for item in payload.tactical_event_decisions]
    if len(set(event_ids)) != len(event_ids) or not set(event_ids) <= known_events:
        raise invalid


@router.get("/{job_id}/reviews", response_model=SceneReviewListResponse)
def list_reviews(
    job_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> SceneReviewListResponse:
    _get_owned_job(request, job_id, user["id"])
    rows = request.app.state.db.list_scene_reviews(job_id)
    return SceneReviewListResponse(
        items=[scene_review_row_to_schema(row) for row in rows]
    )


@router.post(
    "/{job_id}/reviews",
    status_code=201,
    response_model=SceneReviewRecord,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": _REVIEW_BODY_SCHEMA}},
        }
    },
)
def create_review(
    job_id: str,
    request: Request,
    user: Annotated[dict[str, Any], Depends(get_current_user)],
    payload: Annotated[SceneReviewInput, Depends(_review_input)],
) -> SceneReviewRecord:
    db = request.app.state.db
    job = _get_owned_job(request, job_id, user["id"])

    if job["state"] in ("queued", "processing"):
        raise ApiError(409, "result_pending", "분석 결과를 준비하고 있습니다.")
    if job["state"] == "failed" or not job.get("result_key"):
        raise ApiError(409, "no_result", "분석 결과가 없습니다.")

    # Read-only: reviews live in the database so the original candidates survive.
    stored = request.app.state.storage.load_result_json(job["result_key"])
    # Check against what the coach was shown, without any suppressed events.
    result = sanitize_result(
        Result.model_validate(stored), request.app.state.settings
    ).model_dump(mode="json")
    _validate_review(payload, result)

    row = db.create_scene_review(
        review_id=f"review-{uuid.uuid4().hex[:12]}",
        job_id=job_id,
        scene_id=payload.scene_id,
        reviewer_id=user["id"],
        calibration_decision=payload.calibration_decision,
        roster_decision=payload.roster_decision,
        roster_assignments=[item.model_dump() for item in payload.roster_assignments],
        tactical_event_decisions=[
            item.model_dump() for item in payload.tactical_event_decisions
        ],
        comment=(payload.comment or "").strip() or None,
    )
    db.refresh_review_status(job_id, [scene["id"] for scene in result["scenes"]])
    return scene_review_row_to_schema(row)
