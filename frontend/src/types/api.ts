export type ErrorCode =
  | "invalid_request"
  | "unauthenticated"
  | "not_found"
  | "result_pending"
  | "no_result"
  | "file_too_large"
  | "unsupported_media"
  | "unprocessable_video"
  | "analysis_failed";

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

export interface Job {
  id: string;
  title: string;
  state: JobState;
  result_available: boolean;
  created_at: string;
  updated_at: string;
  error: ApiErrorBody | null;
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

export interface PipelineMeta {
  baseline_version: string;
  post_link_applied: boolean;
  ball_status: BallStatus;
  source_attribution?: string | null;
  caveat?: string | null;
}

export type PlayerRole = "attack" | "defense";

export interface Player {
  id: string;
  label: string;
  role: PlayerRole;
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

export interface Scene {
  id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  review_state: ReviewState;
  issues: ReviewIssue[];
  frames: Frame[];
  prediction: Prediction | null;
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
