from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"

Identifier = Annotated[str, Field(pattern=ID_PATTERN)]

ErrorCode = Literal[
    "invalid_request",
    "unauthenticated",
    "not_found",
    "result_pending",
    "no_result",
    "file_too_large",
    "unsupported_media",
    "unprocessable_video",
    "analysis_failed",
]

JobState = Literal[
    "queued",
    "processing",
    "ready",
    "review_required",
    "failed",
]

ReviewState = Literal["ready", "review_required"]

IssueCode = Literal[
    "missing_players",
    "unstable_tracks",
    "uncalibrated",
    "quality_unreviewed",
]

PlayerRole = Literal["attack", "defense"]

PredictionAction = Literal["pass", "drive", "shot"]

DataSource = Literal[
    "synthetic",
    "user_video",
    "nba_sportvu_demo",
    "open_dataset_demo",
    "fictional_curated_demo",
]

PredictionSource = Literal["validated_model", "rule_based_rollout"]

BallStatus = Literal["verified", "unverified_hidden", "not_available"]

XYCoord = tuple[
    Annotated[float, Field(ge=-14, le=14)],
    Annotated[float, Field(ge=-7.5, le=7.5)],
]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ErrorDetails(StrictModel):
    code: ErrorCode
    message: str


class ErrorResponse(StrictModel):
    error: ErrorDetails


class Job(StrictModel):
    id: Identifier
    title: str = Field(min_length=1, max_length=120)
    state: JobState
    result_available: bool
    created_at: str
    updated_at: str
    error: ErrorDetails | None


class JobListResponse(StrictModel):
    items: list[Job] = Field(max_length=50)


class NoteInput(StrictModel):
    scene_id: Identifier
    t_ms: int = Field(ge=0, le=30000)
    text: str = Field(min_length=1, max_length=2000)


class Note(StrictModel):
    id: Identifier
    job_id: Identifier
    scene_id: Identifier
    t_ms: int = Field(ge=0, le=30000)
    text: str = Field(min_length=1, max_length=2000)
    created_at: str


class NoteListResponse(StrictModel):
    items: list[Note]


class Player(StrictModel):
    id: Identifier
    label: str = Field(min_length=1, max_length=120)
    role: PlayerRole


class FrameMetrics(StrictModel):
    attack_width_m: float = Field(ge=0)
    defense_width_m: float = Field(ge=0)
    attack_mean_nearest_defender_m: float = Field(ge=0)


class FramePosition(StrictModel):
    player_id: Identifier
    xy_m: XYCoord | None


class Frame(StrictModel):
    t_ms: int = Field(ge=0, le=30000)
    review_state: ReviewState
    issues: list[IssueCode]
    positions: list[FramePosition] = Field(min_length=10, max_length=10)
    metrics: FrameMetrics | None
    ball_xy_m: XYCoord | None = None


class PredictionPath(StrictModel):
    action: PredictionAction
    positions_m: list[Annotated[list[XYCoord], Field(min_length=10, max_length=10)]] = (
        Field(min_length=5, max_length=5)
    )
    # Pass conditioning; set only with reliable labels and model support.
    target_player_id: Identifier | None = None
    # Predicted ball at +0.2s..+1.0s; individual steps may be null.
    ball_positions_m: list[XYCoord | None] | None = Field(
        default=None, min_length=5, max_length=5
    )


class Prediction(StrictModel):
    label: Literal["experimental"]
    model_version: str = Field(min_length=1, max_length=120)
    anchor_ms: int = Field(ge=0, le=30000)
    step_ms: Literal[200]
    paths: list[PredictionPath] = Field(min_length=1, max_length=3)
    prediction_source: PredictionSource = "rule_based_rollout"


class Scene(StrictModel):
    id: Identifier
    title: str = Field(min_length=1, max_length=120)
    start_ms: int = Field(ge=0, le=30000)
    end_ms: int = Field(ge=0, le=30000)
    review_state: ReviewState
    issues: list[IssueCode]
    frames: list[Frame] = Field(min_length=1, max_length=150)
    prediction: Prediction | None


class ClipInfo(StrictModel):
    id: Identifier
    title: str = Field(min_length=1, max_length=120)
    duration_ms: int = Field(ge=1, le=30000)
    playback_url: str | None


class CourtSpec(StrictModel):
    length_m: Literal[28]
    width_m: Literal[15]
    origin: Literal["center"]
    x_axis: Literal["length"]
    y_axis: Literal["width"]


class SamplingSpec(StrictModel):
    interval_ms: Literal[200]
    court: CourtSpec


class PipelineMeta(StrictModel):
    baseline_version: str = Field(min_length=1, max_length=64)
    post_link_applied: bool = False
    ball_status: BallStatus = "unverified_hidden"
    source_attribution: str | None = Field(default=None, max_length=240)
    caveat: str | None = Field(default=None, max_length=400)


class Result(StrictModel):
    schema_version: Literal[1]
    job_id: Identifier
    data_source: DataSource
    clip: ClipInfo
    sampling: SamplingSpec
    players: list[Player]
    scenes: list[Scene]
    pipeline_meta: PipelineMeta | None = None

    @field_validator("players")
    @classmethod
    def _validate_players_count(cls, value: list[Player]) -> list[Player]:
        if len(value) not in (0, 10):
            raise ValueError("players must contain either 0 or 10 items")
        return value


class DemoSummary(StrictModel):
    id: Identifier
    title: str = Field(min_length=1, max_length=120)
    matchup: str = Field(min_length=1, max_length=64)
    game_date: str = Field(min_length=1, max_length=32)
    quarter_label: str = Field(min_length=1, max_length=64)
    summary: str = Field(min_length=1, max_length=240)
    highlight_tag: str = Field(min_length=1, max_length=64)
    data_source: DataSource
    source_attribution: str = Field(min_length=1, max_length=240)
    duration_ms: int = Field(ge=1, le=30000)
    scene_count: int = Field(ge=0, le=50)
    note_count: int = Field(ge=0, le=200)
    has_video: bool = False


class DemoListResponse(StrictModel):
    items: list[DemoSummary]


class PublicDemoAllowlist(StrictModel):
    schema_version: Literal[1] = 1
    allow_unconfirmed_third_party_assets: StrictBool
    allowed_demo_ids: list[Identifier]
    excluded_training_sources: list[str]
    notes: str | None = None


class LoginInput(StrictModel):
    email: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class UserResponse(StrictModel):
    id: str
    email: str
    name: str


class SessionStatusResponse(StrictModel):
    authenticated: bool
    user: UserResponse | None
