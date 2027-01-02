export type ErrorCode =
  | "invalid_request"
  | "unauthenticated"
  | "not_found"
  | "result_pending"
  | "no_result"
  | "file_too_large"
  | "unsupported_media"
  | "unprocessable_video"
  | "analysis_failed"
  | "feature_disabled"
  | "invalid_state";

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
}

export interface ErrorResponse {
  error: ApiErrorBody;
}

export type JobState =
  | "queued"
  | "processing"
  | "ready"
  | "review_required"
  | "failed";

export type WorkerMode = "mock" | "command";

export type JobKind = "clip" | "quarter";

export type JobReviewStatus = "unreviewed" | "in_review" | "confirmed" | "rejected";

export interface Job {
  id: string;
  title: string;
  state: JobState;
  result_available: boolean;
  created_at: string;
  updated_at: string;
  error: ApiErrorBody | null;
  game_label?: string | null;
  team_label?: string | null;
  quarter_label?: string | null;
  duration_ms?: number | null;
  analysis_coverage_pct?: number | null;
  valid_10player_coverage_pct?: number | null;
  review_status?: JobReviewStatus | null;
  worker_mode?: WorkerMode | null;
  is_synthetic?: boolean | null;
  /** Omitted: clip. */
  job_kind?: JobKind;
}

export interface JobListResponse {
  items: Job[];
}

export interface NoteInput {
  scene_id: string;
  t_ms: number;
  text: string;
}

export interface Note {
  id: string;
  job_id: string;
  scene_id: string;
  t_ms: number;
  text: string;
  created_at: string;
}

export interface NoteListResponse {
  items: Note[];
}

export type DataSource =
  | "synthetic"
  | "user_video"
  | "nba_sportvu_demo"
  | "open_dataset_demo"
  | "fictional_curated_demo";

export type BallStatus = "verified" | "unverified_hidden" | "not_available";

export type ObservationStatus = "observed" | "estimated" | "missing" | "unreviewed";

export type CalibrationStatus = "verified" | "uncalibrated" | "not_available";

export type RosterReviewStatus =
  | "unreviewed"
  | "confirmed"
  | "rejected"
  | "not_available";

export interface PipelineMeta {
  baseline_version: string;
  post_link_applied: boolean;
  ball_status: BallStatus;
  source_attribution?: string | null;
  caveat?: string | null;
  model_version?: string | null;
  worker_mode?: WorkerMode | null;
  is_synthetic?: boolean | null;
  calibration_status?: CalibrationStatus | null;
  roster_review_status?: RosterReviewStatus | null;
  processed_coverage_pct?: number | null;
  valid_10player_coverage_pct?: number | null;
  /** Omitted: false. */
  wm18_tactics_enabled?: boolean;
  wm18_tactics_version?: string | null;
}

export type PlayerRole = "attack" | "defense";

export type TeamSide = "A" | "B";

export type SceneSlot = `${TeamSide}${1 | 2 | 3 | 4 | 5}`;

export interface Player {
  id: string;
  label: string;
  role: PlayerRole;
  scene_slot?: SceneSlot | null;
}

export type ReviewState = "ready" | "review_required";

export type ReviewIssue =
  | "missing_players"
  | "unstable_tracks"
  | "uncalibrated"
  | "quality_unreviewed";

export interface FrameMetrics {
  attack_width_m: number;
  defense_width_m: number;
  attack_mean_nearest_defender_m: number;
  attack_length_m?: number | null;
  defense_length_m?: number | null;
  attack_area_m2?: number | null;
  defense_area_m2?: number | null;
  attack_mean_teammate_distance_m?: number | null;
  defense_mean_teammate_distance_m?: number | null;
  defense_mean_nearest_opponent_m?: number | null;
  /** Keyed by player_id. */
  player_nearest_opponent_m?: Record<string, number> | null;
}

export interface FramePosition {
  player_id: string;
  xy_m: [number, number] | null;
}

export interface Frame {
  t_ms: number;
  review_state: ReviewState;
  issues: ReviewIssue[];
  positions: FramePosition[];
  metrics: FrameMetrics | null;
  ball_xy_m?: [number, number] | null;
  observation_status?: ObservationStatus | null;
}

export type PredictionAction = "pass" | "drive" | "shot";

export type PredictionSource = "validated_model" | "rule_based_rollout";

export interface PredictionPath {
  action: PredictionAction;
  positions_m: [number, number][][];
  /** Who a pass goes to. */
  target_player_id?: string | null;
  /** Ball at +0.2s ... +1.0s; single steps may be unknown. */
  ball_positions_m?: ([number, number] | null)[] | null;
}

export interface Prediction {
  label: "experimental";
  model_version: string;
  anchor_ms: number;
  step_ms: 200;
  paths: PredictionPath[];
  /** Omitted: rule_based_rollout. */
  prediction_source?: PredictionSource;
}

export type ReviewDecisionStatus = "confirmed" | "rejected" | "unavailable";

export type TacticalEventType = "on_ball_screen" | "off_ball_screen" | "drive";

export type TacticalEventSource = "wm18_candidate" | "fixture_example";

export type TacticalEventReviewStatus = "candidate" | "confirmed" | "rejected";

export interface ReviewCandidate {
  candidate_id: string;
  suggested_slot?: SceneSlot | null;
  /** Omitted: unknown. */
  suggested_team?: TeamSide | "unknown";
  confidence?: number | null;
  source_track_id?: string | null;
}

export interface TacticalEventSuggestion {
  id: string;
  event_type: TacticalEventType;
  scene_id: string;
  t_ms: number;
  window_start_ms: number;
  window_end_ms: number;
  source: TacticalEventSource;
  model_version: string;
  confidence?: number | null;
  /** Omitted: candidate. */
  review_status?: TacticalEventReviewStatus;
  consecutive_valid_frames: number;
  caveat?: string | null;
}

export interface Scene {
  id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  review_state: ReviewState;
  issues: ReviewIssue[];
  frames: Frame[];
  prediction: Prediction | null;
  scene_players?: Player[] | null;
  roster_review_status?: RosterReviewStatus | null;
  calibration_status?: CalibrationStatus | null;
  original_candidates?: ReviewCandidate[] | null;
  tactical_events?: TacticalEventSuggestion[] | null;
}

export interface RosterAssignment {
  player_id: string;
  scene_slot: SceneSlot;
  team: TeamSide;
  role: PlayerRole;
  candidate_id?: string | null;
}

export interface TacticalEventDecision {
  event_id: string;
  decision: "confirmed" | "rejected";
}

export interface SceneReviewInput {
  scene_id: string;
  calibration_decision: ReviewDecisionStatus;
  roster_decision: ReviewDecisionStatus;
  roster_assignments?: RosterAssignment[];
  tactical_event_decisions?: TacticalEventDecision[];
  comment?: string | null;
}

export interface SceneReviewRecord {
  id: string;
  job_id: string;
  scene_id: string;
  revision: number;
  reviewer_id: string;
  calibration_decision: ReviewDecisionStatus;
  roster_decision: ReviewDecisionStatus;
  roster_assignments: RosterAssignment[];
  tactical_event_decisions: TacticalEventDecision[];
  /** Omitted: true. */
  original_candidates_preserved?: boolean;
  comment?: string | null;
  reviewed_at: string;
}

export interface SceneReviewListResponse {
  items: SceneReviewRecord[];
}

export interface ClipInfo {
  id: string;
  title: string;
  duration_ms: number;
  playback_url: string | null;
}

export interface CourtSpec {
  length_m: 28;
  width_m: 15;
  origin: "center";
  x_axis: "length";
  y_axis: "width";
}

export interface SamplingSpec {
  interval_ms: 200;
  court: CourtSpec;
}

export interface Result {
  schema_version: 1;
  job_id: string;
  data_source: DataSource;
  clip: ClipInfo;
  sampling: SamplingSpec;
  players: Player[];
  scenes: Scene[];
  pipeline_meta?: PipelineMeta | null;
}

export interface DemoSummary {
  id: string;
  title: string;
  matchup: string;
  game_date: string;
  quarter_label: string;
  summary: string;
  highlight_tag: string;
  data_source: DataSource;
  source_attribution: string;
  duration_ms: number;
  scene_count: number;
  note_count: number;
  has_video: boolean;
}

export interface DemoListResponse {
  items: DemoSummary[];
}

/** data/demos/public_allowlist.json */
export interface PublicDemoAllowlist {
  schema_version: 1;
  allow_unconfirmed_third_party_assets: boolean;
  allowed_demo_ids: string[];
  excluded_training_sources: string[];
  notes?: string | null;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface SessionStatus {
  authenticated: boolean;
  user: User | null;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface CapabilitiesLimits {
  clip_max_duration_ms: number;
  clip_max_upload_bytes: number;
  quarter_max_duration_ms: number;
  quarter_max_upload_bytes: number;
  quarter_chunk_duration_ms: number;
  quarter_overlap_ms: number;
}

export interface CapabilitiesResponse {
  worker_mode: WorkerMode;
  pipeline_baseline: string;
  wm09_post_link: boolean;
  wm18_tactics_enabled: boolean;
  wm18_tactics_version: string;
  quarter_mode_enabled: boolean;
  quarter_real_inference_enabled: boolean;
  limits: CapabilitiesLimits;
}

export type QuarterJobState =
  | "uploading"
  | "queued"
  | "processing"
  | "partial_ready"
  | "ready"
  | "review_required"
  | "failed";

export type ChunkState =
  | "queued"
  | "processing"
  | "ready"
  | "review_required"
  | "failed";

export type RosterResetReason = "initial" | "cut_or_substitution" | "gap";

export interface StageTimings {
  upload_ms?: number | null;
  queue_ms?: number | null;
  decode_ms?: number | null;
  inference_ms?: number | null;
  calibration_ms?: number | null;
  review_ms?: number | null;
  publication_ms?: number | null;
}

export interface QuarterJobCreateInput {
  title: string;
  total_bytes: number;
  expected_duration_ms?: number | null;
  game_label?: string | null;
  team_label?: string | null;
  quarter_label?: string | null;
  /** Omitted: 30000. */
  chunk_duration_ms?: number;
  /** Omitted: 2000. */
  overlap_ms?: number;
}

export interface QuarterUploadProgress {
  quarter_job_id: string;
  uploaded_bytes: number;
  total_bytes: number;
  upload_complete: boolean;
  progress_pct: number;
}

export interface QuarterChunkSummary {
  chunk_index: number;
  canonical_start_ms: number;
  canonical_end_ms: number;
  context_start_ms: number;
  context_end_ms: number;
  state: ChunkState;
  roster_reset_reason?: RosterResetReason | null;
  /** Omitted: true. */
  roster_review_required?: boolean;
  processed_frames: number;
  valid_10player_frames: number;
  retry_count: number;
  error?: ApiErrorBody | null;
  updated_at: string;
}

/** t_ms is the timestamp in the original video, not chunk-relative. */
export interface QuarterFrame extends Frame {
  chunk_index: number;
}

export interface QuarterChunkResult {
  quarter_job_id: string;
  chunk_index: number;
  canonical_start_ms: number;
  canonical_end_ms: number;
  context_start_ms: number;
  context_end_ms: number;
  state: ChunkState;
  roster_reset_reason?: RosterResetReason | null;
  /** Omitted: true. */
  roster_review_required?: boolean;
  players: Player[];
  frames: QuarterFrame[];
  tactical_events?: TacticalEventSuggestion[];
  deduplicated_overlap_frames?: number;
}

export interface QuarterJob {
  id: string;
  title: string;
  game_label?: string | null;
  team_label?: string | null;
  quarter_label?: string | null;
  state: QuarterJobState;
  total_bytes: number;
  uploaded_bytes: number;
  upload_complete: boolean;
  duration_ms?: number | null;
  chunk_duration_ms: number;
  overlap_ms: number;
  chunk_count: number;
  completed_chunks: number;
  failed_chunks: number;
  processed_coverage_pct: number;
  valid_10player_coverage_pct: number;
  /** Omitted: true. */
  is_synthetic?: boolean;
  /** Omitted: false. */
  real_inference_enabled?: boolean;
  pipeline_version: string;
  playback_url?: string | null;
  partial_aggregation_warning: string;
  timings?: StageTimings | null;
  error?: ApiErrorBody | null;
  created_at: string;
  updated_at: string;
}

export interface QuarterJobManifest {
  job: QuarterJob;
  chunks: QuarterChunkSummary[];
}

export interface QuarterJobListResponse {
  items: QuarterJob[];
}

export interface QuarterChunksPageResponse {
  quarter_job_id: string;
  offset: number;
  limit: number;
  total_chunks: number;
  items: QuarterChunkResult[];
}
