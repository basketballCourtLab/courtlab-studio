"""Pydantic v2 models: CONTRACT v1 input files and the REST API (ARCHITECTURE.md sections 3, 5)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, FiniteFloat, model_validator

Action = Literal["pass", "drive", "shot"]
Mode = Literal["actual", "pass", "drive", "shot"]
SortBy = Literal["default", "drive_score", "openness", "ade"]
ACTIONS: tuple[Action, ...] = ("pass", "drive", "shot")


def _partial_point_is_missing(value: Any) -> Any:
    """[x, null] / [null, null] is an unobserved player, not a coordinate."""
    if isinstance(value, (list, tuple)) and len(value) == 2 and None in value:
        return None
    return value


XY = Annotated[list[FiniteFloat], Field(min_length=2, max_length=2)]
Point = Annotated[XY | None, BeforeValidator(_partial_point_is_missing)]
Frame = Annotated[list[Point], Field(min_length=10, max_length=10)]
FuturePath = Annotated[list[Frame], Field(min_length=5, max_length=5)]
Probs3 = Annotated[list[FiniteFloat], Field(min_length=3, max_length=3)]
Probs5 = Annotated[list[FiniteFloat], Field(min_length=5, max_length=5)]


# --- CONTRACT v1 file -------------------------------------------------------


class SceneMeta(BaseModel):
    model_config = ConfigDict(extra="allow", coerce_numbers_to_str=True)

    game_id: str | None = None
    chance_id: str | None = None
    possession_id: str | None = None
    period: int | None = None
    game_clock: FiniteFloat | None = None
    shot_clock: FiniteFloat | None = None
    off_team_id: str | None = None
    def_team_id: str | None = None
    home_score: int | None = None
    away_score: int | None = None
    pts_scored: int | None = None
    outcome: str | None = None
    has_screen: bool | None = None
    has_off_ball_screen: bool | None = None
    region: str | None = None
    event_location: Point = None
    event_detail: dict[str, Any] | None = None
    missing_history_rate: FiniteFloat | None = None
    missing_future_rate: FiniteFloat | None = None
    observed_ade_m: FiniteFloat | None = None
    cv_ade_m: FiniteFloat | None = None
    actor_ade_m: FiniteFloat | None = None


class SimilarRef(BaseModel):
    id: str
    similarity: FiniteFloat
    action: Action | None = None
    contrast_reason: str = ""


class SceneBase(BaseModel):
    """Fields shared by an imported scene and the API's SceneDetail."""

    id: str = Field(min_length=1)
    action: Action | None = None
    scores: Probs3 | None = None
    policy_scores: Probs3 | None = None
    actual: list[Frame]
    paths: Annotated[list[FuturePath], Field(min_length=3, max_length=3)]
    mode_weights: Annotated[list[list[FiniteFloat]], Field(min_length=3, max_length=3)] | None = None
    all_mode_paths: Annotated[list[list[FuturePath]], Field(min_length=3, max_length=3)] | None = None
    history: Annotated[list[Frame], Field(min_length=11, max_length=11)] | None = None
    actor_probs: Probs5 | None = None
    actual_actor_slot: Annotated[int, Field(ge=0, le=4)] | None = None
    similar_ids: list[SimilarRef] = []
    meta: SceneMeta = Field(default_factory=SceneMeta)


class SceneInput(SceneBase):
    @model_validator(mode="before")
    @classmethod
    def _normalize_optional(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        data = dict(data)
        for key in ("similar_ids", "meta"):
            if data.get(key) is None:
                data.pop(key, None)
        if data.get("actual_actor_slot") == -1:  # exporter's "no actor" sentinel
            data["actual_actor_slot"] = None
        return data

    @model_validator(mode="after")
    def _check_actual_length(self) -> SceneInput:
        if len(self.actual) not in (1, 6):
            raise ValueError(f"actual must have 1 or 6 frames, got {len(self.actual)}")
        return self


class SceneFile(BaseModel):
    version: Literal[1]
    dataset_info: dict[str, Any] = {}
    scenes: list[SceneInput]

    @model_validator(mode="after")
    def _check_unique_ids(self) -> SceneFile:
        ids = [scene.id for scene in self.scenes]
        if len(set(ids)) != len(ids):
            raise ValueError("scene ids must be unique")
        return self


# --- Scenes -----------------------------------------------------------------


class FrameMetrics(BaseModel):
    attack_width_m: float | None
    defense_width_m: float | None
    attack_depth_m: float | None
    nearest_defender_m: list[float | None]
    max_openness_m: float | None
    most_open_slot: int | None
    avg_openness_m: float | None
    missing_count: int


class PathMetrics(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    pass_: list[FrameMetrics] = Field(alias="pass")
    drive: list[FrameMetrics]
    shot: list[FrameMetrics]


class SceneFrameMetrics(BaseModel):
    actual_metrics: list[FrameMetrics]
    path_metrics: PathMetrics


class SceneSummary(BaseModel):
    id: str
    action: Action | None
    scores: list[float] | None
    policy_scores: list[float] | None
    actor_probs: list[float] | None
    actual_actor_slot: int | None
    anchor_metrics: FrameMetrics
    meta: SceneMeta
    has_history: bool
    has_multi_mode: bool


class SceneList(BaseModel):
    total: int
    items: list[SceneSummary]


class SceneDetail(SceneBase):
    frame_metrics: SceneFrameMetrics


class SimilarMatch(SimilarRef):
    scene: SceneDetail


class SimilarResponse(BaseModel):
    query_scene_id: str
    matches: list[SimilarMatch]


# --- Health, filters, stats -------------------------------------------------


class Health(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    status: str
    dataset_source: str
    is_synthetic: bool
    model_name: str | None
    model_checkpoint: str | None
    scene_count: int
    job_count: int
    review_count: int
    benchmark: dict[str, Any]
    caveat: str | None
    read_only: bool


class FilterOptions(BaseModel):
    games: list[str]
    teams: list[str]
    actions: list[Action]
    periods: list[int]
    regions: list[str]
    outcomes: list[str]
    total_scenes: int


class ActionStats(BaseModel):
    action: Action
    count: int
    share: float | None
    avg_attack_width_m: float | None
    avg_max_openness_m: float | None
    avg_ade_m: float | None
    low_sample_warning: bool


class StatsSummary(BaseModel):
    total_scenes: int
    denominator_label: str
    low_sample_warning: bool
    missing_history_rate: float | None
    missing_future_rate: float | None
    avg_attack_width_m: float | None
    avg_defense_width_m: float | None
    avg_max_openness_m: float | None
    avg_observed_ade_m: float | None
    avg_cv_ade_m: float | None
    sample_counts: dict[str, int] = Field(description="Scenes with a non-null value behind each average")
    unlabeled_action_count: int
    by_action: list[ActionStats]
    methodology_note: str


class EventPoint(BaseModel):
    id: str
    action: Action | None
    x: float
    y: float
    outcome: str | None
    pts_scored: int | None
    has_screen: bool | None
    max_openness_m: float | None
    game_id: str | None
    period: int | None
    game_clock: float | None


class EventsResponse(BaseModel):
    total: int = Field(description="Number of points returned")
    unlocated_count: int = Field(description="Matching scenes omitted because no event location is known")
    points: list[EventPoint]


# --- Jobs -------------------------------------------------------------------


class JobCreate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    source_type: Literal["scenes_json", "video_json"]
    payload: dict[str, Any]


class Job(BaseModel):
    job_id: str
    title: str
    status: Literal["completed", "review_pending"]
    source_type: Literal["scenes_json", "video_json"]
    scene_count: int
    created_at: datetime
    expires_at: datetime
    error: str | None = None


class JobDetail(Job):
    scene_ids: list[str]


# --- Reviews ----------------------------------------------------------------


class ReviewCreate(BaseModel):
    scene_id: str = Field(min_length=1)
    job_id: str | None = None
    mode: Mode
    compare_mode: Mode | None = None
    step: int = Field(ge=0, le=5)
    question: str | None = Field(default=None, max_length=2000)
    note: str = Field(default="", max_length=10000)
    metrics_snapshot: dict[str, FiniteFloat | None] | None = None
    elapsed_sec: Annotated[FiniteFloat, Field(ge=0)] | None = None


class Review(ReviewCreate):
    id: str
    created_at: datetime
