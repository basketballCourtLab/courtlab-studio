export type ActionKey = "pass" | "drive" | "shot";
export type ViewMode = "actual" | ActionKey;
export type SortBy = "default" | "drive_score" | "openness" | "ade";
export type Point = [number, number] | null;
export type FramePlayers = Point[]; // length 10: 0..4 offense, 5..9 defense

export const ACTION_ORDER: readonly ActionKey[] = ["pass", "drive", "shot"] as const;

export interface BenchmarkMetrics {
  top_ade_m?: number;
  top_fde_m?: number;
  cv_ade_m?: number;
  drive_actor_ade_m?: number;
  cv_drive_actor_ade_m?: number;
  drive_ap?: number;
  drive_p10?: number;
  macro_f1?: number;
  policy_macro_f1?: number;
  actor_acc?: number;
  brier?: number;
  gpu_p95_ms?: number;
}

export interface HealthResponse {
  status: string;
  dataset_source: string;
  is_synthetic: boolean;
  model_name: string;
  model_checkpoint?: string | null;
  scene_count: number;
  job_count: number;
  review_count: number;
  benchmark?: BenchmarkMetrics | null;
  caveat?: string | null;
  /** Missing on servers older than this field, which always accept writes. */
  read_only?: boolean;
}

export interface FiltersResponse {
  games: string[];
  teams: string[];
  actions: ActionKey[];
  periods: number[];
  regions: string[];
  outcomes: string[];
  total_scenes: number;
}

export interface SpacingMetrics {
  attack_width_m: number | null;
  defense_width_m: number | null;
  attack_depth_m: number | null;
  nearest_defender_m: (number | null)[]; // length 5
  max_openness_m: number | null;
  most_open_slot: number | null; // 0..4
  avg_openness_m: number | null;
  missing_count: number;
}

export interface AnchorMetrics {
  attack_width_m: number | null;
  defense_width_m: number | null;
  max_openness_m: number | null;
  most_open_slot: number | null;
}

export interface SceneMeta {
  game_id?: string | null;
  chance_id?: string | null;
  possession_id?: string | null;
  period?: number | null;
  game_clock?: number | null;
  shot_clock?: number | null;
  off_team_id?: string | null;
  def_team_id?: string | null;
  home_score?: number | null;
  away_score?: number | null;
  pts_scored?: number | null;
  outcome?: string | null;
  has_screen?: boolean | null;
  has_off_ball_screen?: boolean | null;
  region?: string | null;
  event_location?: [number, number] | null;
  event_detail?: Record<string, unknown> | null;
  missing_history_rate?: number | null;
  missing_future_rate?: number | null;
  observed_ade_m?: number | null;
  cv_ade_m?: number | null;
  actor_ade_m?: number | null;
}

export interface SimilarRef {
  id: string;
  similarity: number;
  action: ActionKey | null;
  contrast_reason: string;
}

export interface SceneSummary {
  id: string;
  action: ActionKey | null;
  scores: [number, number, number] | null;
  policy_scores?: [number, number, number] | null;
  actor_probs?: number[] | null;
  actual_actor_slot?: number | null;
  anchor_metrics: AnchorMetrics;
  meta: SceneMeta;
  has_history: boolean;
  has_multi_mode: boolean;
}

export interface SceneListResponse {
  total: number;
  items: SceneSummary[];
}

export interface FrameMetricsBundle {
  actual_metrics: SpacingMetrics[];
  path_metrics: Record<ActionKey, SpacingMetrics[]>;
}

export interface SceneDetail {
  id: string;
  action: ActionKey | null;
  scores: [number, number, number] | null;
  policy_scores?: [number, number, number] | null;
  actual: FramePlayers[]; // length 1 or 6
  paths: [FramePlayers[], FramePlayers[], FramePlayers[]]; // [3][5][10][2]
  mode_weights?: number[][] | null; // [3][4]
  all_mode_paths?: FramePlayers[][][] | null; // [3][4][5][10][2]
  history?: FramePlayers[] | null; // [11][10]
  actor_probs?: number[] | null; // [5]
  actual_actor_slot?: number | null;
  similar_ids?: SimilarRef[] | null;
  meta: SceneMeta;
  frame_metrics?: FrameMetricsBundle | null;
}

export interface SimilarMatch {
  id: string;
  similarity: number;
  action: ActionKey | null;
  contrast_reason: string;
  scene: SceneDetail;
}

export interface SimilarResponse {
  query_scene_id: string;
  matches: SimilarMatch[];
}

export interface ActionStatsRow {
  action: string;
  count: number;
  share: number;
  avg_attack_width_m: number | null;
  avg_max_openness_m: number | null;
  avg_ade_m: number | null;
}

export interface StatsSummaryResponse {
  total_scenes: number;
  denominator_label: string;
  low_sample_warning: boolean;
  missing_history_rate: number | null;
  missing_future_rate: number | null;
  avg_attack_width_m: number | null;
  avg_defense_width_m: number | null;
  avg_max_openness_m: number | null;
  avg_observed_ade_m: number | null;
  avg_cv_ade_m: number | null;
  by_action: ActionStatsRow[];
  methodology_note?: string | null;
}

export interface SpatialEventPoint {
  id: string;
  action: ActionKey | null;
  x: number;
  y: number;
  outcome: string | null;
  pts_scored: number | null;
  has_screen: boolean | null;
  max_openness_m: number | null;
  game_id: string | null;
  period: number | null;
  game_clock: number | null;
}

export interface SpatialEventsResponse {
  total: number;
  points: SpatialEventPoint[];
}

export interface SceneFilterParams {
  game_id?: string;
  off_team_id?: string;
  action?: ActionKey | "";
  period?: number | "";
  has_screen?: boolean | null;
  region?: string;
  outcome?: string;
  job_id?: string;
  sort_by?: SortBy;
  limit?: number;
  offset?: number;
}

export type JobSourceType = "scenes_json" | "video_json";
export type JobStatus = "completed" | "review_pending" | "failed" | string;

export interface JobRecord {
  job_id: string;
  title?: string | null;
  status: JobStatus;
  source_type: JobSourceType;
  scene_count: number;
  created_at: string;
  expires_at?: string | null;
  error?: string | null;
  scene_ids?: string[];
}

export interface JobCreatePayload {
  title?: string;
  source_type: JobSourceType;
  payload: Record<string, unknown>;
}

export interface ReviewMetricsSnapshot {
  attack_width_a?: number | null;
  attack_width_b?: number | null;
  defense_width_a?: number | null;
  defense_width_b?: number | null;
  max_openness_a?: number | null;
  max_openness_b?: number | null;
  most_open_slot_a?: number | null;
  most_open_slot_b?: number | null;
  [key: string]: number | string | null | undefined;
}

export interface ReviewRecord {
  id: string;
  scene_id: string;
  job_id?: string | null;
  mode: ViewMode;
  compare_mode?: ViewMode | null;
  step: number;
  question: string | null;
  note: string;
  metrics_snapshot?: ReviewMetricsSnapshot | null;
  elapsed_sec?: number | null;
  created_at: string;
}

export interface ReviewCreatePayload {
  scene_id: string;
  job_id?: string | null;
  mode: ViewMode;
  compare_mode?: ViewMode | null;
  step: number;
  question: string;
  note: string;
  metrics_snapshot?: ReviewMetricsSnapshot | null;
  elapsed_sec?: number | null;
}

export interface LayerToggles {
  history: boolean;
  multiMode: boolean;
  actorProbs: boolean;
  nearestDefender: boolean;
  mostOpen: boolean;
}
