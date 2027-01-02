from __future__ import annotations

from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StrictBool,
    field_validator,
    model_serializer,
)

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
    "feature_disabled",
    "invalid_state",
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

ObservationStatus = Literal["observed", "estimated", "missing", "unreviewed"]

CalibrationStatus = Literal["verified", "uncalibrated", "not_available"]

RosterReviewStatus = Literal["unreviewed", "confirmed", "rejected", "not_available"]

ReviewDecisionStatus = Literal["confirmed", "rejected", "unavailable"]

TacticalEventType = Literal["on_ball_screen", "off_ball_screen", "drive"]

TacticalEventSource = Literal["wm18_candidate", "fixture_example"]

TacticalEventReviewStatus = Literal["candidate", "confirmed", "rejected"]

WorkerMode = Literal["mock", "command"]

JobKind = Literal["clip", "quarter"]

QuarterJobState = Literal[
    "uploading",
    "queued",
    "processing",
    "partial_ready",
    "ready",
    "review_required",
    "failed",
]

ChunkState = Literal["queued", "processing", "ready", "review_required", "failed"]

RosterResetReason = Literal["initial", "cut_or_substitution", "gap"]

SceneSlot = Annotated[str, Field(pattern=r"^(A|B)[1-5]$")]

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
    game_label: str | None = Field(default=None, max_length=120)
    team_label: str | None = Field(default=None, max_length=120)
    quarter_label: str | None = Field(default=None, max_length=64)
    duration_ms: int | None = Field(default=None, ge=0)
    analysis_coverage_pct: float | None = Field(default=None, ge=0, le=100)
    valid_10player_coverage_pct: float | None = Field(default=None, ge=0, le=100)
    review_status: (
        Literal["unreviewed", "in_review", "confirmed", "rejected"] | None
    ) = None
    worker_mode: WorkerMode | None = None
    is_synthetic: bool | None = None
    job_kind: JobKind = "clip"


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
    scene_slot: SceneSlot | None = None


class FrameMetrics(StrictModel):
    attack_width_m: float = Field(ge=0)
    defense_width_m: float = Field(ge=0)
    attack_mean_nearest_defender_m: float = Field(ge=0)
    # WM-17 spacing metrics; absent from legacy results.
    attack_length_m: float | None = Field(default=None, ge=0)
    defense_length_m: float | None = Field(default=None, ge=0)
    attack_area_m2: float | None = Field(default=None, ge=0)
    defense_area_m2: float | None = Field(default=None, ge=0)
    attack_mean_teammate_distance_m: float | None = Field(default=None, ge=0)
    defense_mean_teammate_distance_m: float | None = Field(default=None, ge=0)
    defense_mean_nearest_opponent_m: float | None = Field(default=None, ge=0)
    player_nearest_opponent_m: dict[str, float] | None = None

    # Leave unset metrics out so legacy payloads serialize unchanged. No return
    # annotation: pydantic would otherwise replace the response JSON schema.
    @model_serializer(mode="wrap")
    def _omit_unset_metrics(self, handler: SerializerFunctionWrapHandler):
        return {key: value for key, value in handler(self).items() if value is not None}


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
    observation_status: ObservationStatus | None = None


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


class ReviewCandidate(StrictModel):
    candidate_id: Identifier
    suggested_slot: SceneSlot | None = None
    suggested_team: Literal["A", "B", "unknown"] = "unknown"
    confidence: float | None = Field(default=None, ge=0, le=1)
    source_track_id: str | None = Field(default=None, max_length=64)


class TacticalEventSuggestion(StrictModel):
    id: Identifier
    event_type: TacticalEventType
    scene_id: Identifier
    t_ms: int = Field(ge=0, le=1_800_000)
    window_start_ms: int = Field(ge=0, le=1_800_000)
    window_end_ms: int = Field(ge=0, le=1_800_000)
    source: TacticalEventSource
    model_version: str = Field(min_length=1, max_length=120)
    confidence: float | None = Field(default=None, ge=0, le=1)
    review_status: TacticalEventReviewStatus = "candidate"
    consecutive_valid_frames: int = Field(ge=0)
    caveat: str | None = Field(default=None, max_length=400)


class Scene(StrictModel):
    id: Identifier
    title: str = Field(min_length=1, max_length=120)
    start_ms: int = Field(ge=0, le=30000)
    end_ms: int = Field(ge=0, le=30000)
    review_state: ReviewState
    issues: list[IssueCode]
    frames: list[Frame] = Field(min_length=1, max_length=150)
    prediction: Prediction | None
    scene_players: list[Player] | None = None
    roster_review_status: RosterReviewStatus | None = None
    calibration_status: CalibrationStatus | None = None
    original_candidates: list[ReviewCandidate] | None = None
    tactical_events: list[TacticalEventSuggestion] | None = None


class RosterAssignment(StrictModel):
    player_id: Identifier
    scene_slot: SceneSlot
    team: Literal["A", "B"]
    role: PlayerRole
    candidate_id: Identifier | None = None


class TacticalEventDecision(StrictModel):
    event_id: Identifier
    decision: Literal["confirmed", "rejected"]


class SceneReviewInput(StrictModel):
    scene_id: Identifier
    calibration_decision: ReviewDecisionStatus
    roster_decision: ReviewDecisionStatus
    roster_assignments: list[RosterAssignment] = Field(
        default_factory=list, max_length=10
    )
    tactical_event_decisions: list[TacticalEventDecision] = Field(
        default_factory=list, max_length=50
    )
    comment: str | None = Field(default=None, max_length=1000)


class SceneReviewRecord(StrictModel):
    id: Identifier
    job_id: Identifier
    scene_id: Identifier
    revision: int = Field(ge=1)
    reviewer_id: str
    calibration_decision: ReviewDecisionStatus
    roster_decision: ReviewDecisionStatus
    roster_assignments: list[RosterAssignment]
    tactical_event_decisions: list[TacticalEventDecision]
    original_candidates_preserved: bool = True
    comment: str | None = None
    reviewed_at: str


class SceneReviewListResponse(StrictModel):
    items: list[SceneReviewRecord]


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
    model_version: str | None = Field(default=None, max_length=120)
    worker_mode: WorkerMode | None = None
    is_synthetic: bool | None = None
    calibration_status: CalibrationStatus | None = None
    roster_review_status: RosterReviewStatus | None = None
    processed_coverage_pct: float | None = Field(default=None, ge=0, le=100)
    valid_10player_coverage_pct: float | None = Field(default=None, ge=0, le=100)
    wm18_tactics_enabled: bool = False
    wm18_tactics_version: str | None = Field(default=None, max_length=64)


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


class CapabilitiesLimits(StrictModel):
    clip_max_duration_ms: int
    clip_max_upload_bytes: int
    quarter_max_duration_ms: int
    quarter_max_upload_bytes: int
    quarter_chunk_duration_ms: int
    quarter_overlap_ms: int


class CapabilitiesResponse(StrictModel):
    worker_mode: WorkerMode
    pipeline_baseline: str
    wm09_post_link: bool
    wm18_tactics_enabled: bool
    wm18_tactics_version: str
    quarter_mode_enabled: bool
    quarter_real_inference_enabled: bool
    limits: CapabilitiesLimits


# --- v2 quarter analysis ---


class StageTimings(StrictModel):
    upload_ms: int | None = None
    queue_ms: int | None = None
    decode_ms: int | None = None
    inference_ms: int | None = None
    calibration_ms: int | None = None
    review_ms: int | None = None
    publication_ms: int | None = None


class QuarterJobCreateInput(StrictModel):
    title: str = Field(min_length=1, max_length=120)
    total_bytes: int = Field(ge=1, le=2_000_000_000)
    expected_duration_ms: int | None = Field(default=None, ge=1, le=1_800_000)
    game_label: str | None = Field(default=None, max_length=120)
    team_label: str | None = Field(default=None, max_length=120)
    quarter_label: str | None = Field(default=None, max_length=64)
    chunk_duration_ms: int = Field(default=30_000, ge=5_000, le=30_000)
    overlap_ms: int = Field(default=2_000, ge=0, le=2_000)


class QuarterUploadProgress(StrictModel):
    quarter_job_id: Identifier
    uploaded_bytes: int = Field(ge=0)
    total_bytes: int = Field(ge=1)
    upload_complete: bool
    progress_pct: float = Field(ge=0, le=100)


class QuarterChunkSummary(StrictModel):
    chunk_index: int = Field(ge=0)
    canonical_start_ms: int = Field(ge=0, le=1_800_000)
    canonical_end_ms: int = Field(ge=0, le=1_800_000)
    context_start_ms: int = Field(ge=0, le=1_800_000)
    context_end_ms: int = Field(ge=0, le=1_800_000)
    state: ChunkState
    roster_reset_reason: RosterResetReason | None = None
    roster_review_required: bool = True
    processed_frames: int = Field(ge=0)
    valid_10player_frames: int = Field(ge=0)
    retry_count: int = Field(ge=0)
    error: ErrorDetails | None = None
    updated_at: str


class QuarterFrame(Frame):
    # Canonical original-video timestamp, not chunk-relative.
    t_ms: int = Field(ge=0, le=1_800_000)
    chunk_index: int = Field(ge=0)


class QuarterChunkResult(StrictModel):
    quarter_job_id: Identifier
    chunk_index: int = Field(ge=0)
    canonical_start_ms: int
    canonical_end_ms: int
    context_start_ms: int
    context_end_ms: int
    state: ChunkState
    roster_reset_reason: RosterResetReason | None = None
    roster_review_required: bool = True
    players: list[Player]
    frames: list[QuarterFrame]
    tactical_events: list[TacticalEventSuggestion] = Field(default_factory=list)
    deduplicated_overlap_frames: int = Field(default=0, ge=0)


class QuarterJob(StrictModel):
    id: Identifier
    title: str
    game_label: str | None = None
    team_label: str | None = None
    quarter_label: str | None = None
    state: QuarterJobState
    total_bytes: int
    uploaded_bytes: int
    upload_complete: bool
    duration_ms: int | None = None
    chunk_duration_ms: int
    overlap_ms: int
    chunk_count: int
    completed_chunks: int
    failed_chunks: int
    processed_coverage_pct: float = Field(ge=0, le=100)
    valid_10player_coverage_pct: float = Field(ge=0, le=100)
    is_synthetic: bool = True
    real_inference_enabled: bool = False
    pipeline_version: str
    playback_url: str | None = None
    partial_aggregation_warning: str
    timings: StageTimings | None = None
    error: ErrorDetails | None = None
    created_at: str
    updated_at: str


class QuarterJobManifest(StrictModel):
    job: QuarterJob
    chunks: list[QuarterChunkSummary]


class QuarterJobListResponse(StrictModel):
    items: list[QuarterJob]


class QuarterChunksPageResponse(StrictModel):
    quarter_job_id: Identifier
    offset: int
    limit: int
    total_chunks: int
    items: list[QuarterChunkResult]
