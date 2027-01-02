import type {
  CapabilitiesResponse,
  DataSource,
  DemoListResponse,
  DemoSummary,
  ErrorCode,
  Frame,
  FrameMetrics,
  FramePosition,
  Job,
  JobReviewStatus,
  LoginInput,
  Note,
  NoteInput,
  Player,
  PublicDemoAllowlist,
  QuarterChunksPageResponse,
  QuarterChunkSummary,
  QuarterJob,
  QuarterJobManifest,
  QuarterUploadProgress,
  Result,
  ReviewIssue,
  Scene,
  SceneReviewInput,
  SceneReviewRecord,
  SessionStatus,
  User,
} from "../types/api";
import {
  computeObservedTeamMetrics,
  isSceneMeasurable,
  scenePlayers,
} from "../lib/coachMetrics";
import { ApiClientError } from "./errors";

const SESSION_KEY = "courtlab.static.v1.session";
const STATE_KEY = "courtlab.static.v1.state";
const MAX_UPLOAD_BYTES = 100_000_000;
const MAX_DURATION_MS = 30_000;
const SAMPLING_INTERVAL_MS = 200;
const MAX_FRAMES = 150;

export interface CreateJobOptions {
  title?: string;
  gameLabel?: string;
  teamLabel?: string;
  quarterLabel?: string;
  /** Upload progress, 0 to 100. */
  onProgress?: (pct: number) => void;
}

/** Trims the text fields; a blank one becomes undefined. A string is the title. */
export function createJobOptions(options?: string | CreateJobOptions): CreateJobOptions {
  const given = typeof options === "string" ? { title: options } : (options ?? {});
  const clean = (value?: string) => value?.trim() || undefined;
  return {
    title: clean(given.title),
    gameLabel: clean(given.gameLabel),
    teamLabel: clean(given.teamLabel),
    quarterLabel: clean(given.quarterLabel),
    onProgress: given.onProgress,
  };
}

const CAPABILITIES: CapabilitiesResponse = {
  worker_mode: "mock",
  pipeline_baseline: "wm09-service-default",
  wm09_post_link: false,
  wm18_tactics_enabled: false,
  wm18_tactics_version: "wm18-tactics-v1",
  quarter_mode_enabled: false,
  quarter_real_inference_enabled: false,
  limits: {
    clip_max_duration_ms: MAX_DURATION_MS,
    clip_max_upload_bytes: MAX_UPLOAD_BYTES,
    quarter_max_duration_ms: 1_800_000,
    quarter_max_upload_bytes: 2_000_000_000,
    quarter_chunk_duration_ms: 30_000,
    quarter_overlap_ms: 2000,
  },
};

/** True of every job here: without a server all coordinates are made up. */
const MOCK_JOB_META = {
  review_status: "unreviewed",
  worker_mode: "mock",
  is_synthetic: true,
  job_kind: "clip",
} satisfies Partial<Job>;

/** Same as _METRIC_BLOCKING_ISSUES in backend/app/worker.py. */
const METRIC_BLOCKING_ISSUES = new Set<ReviewIssue>([
  "missing_players",
  "uncalibrated",
]);

const ALLOWED_CONTENT_TYPES = new Set([
  "",
  "video/mp4",
  "application/octet-stream",
]);

const WM09_CAVEAT =
  "WM-09 평가 기준에 따라 서비스 기본값을 유지합니다. " +
  "가림 구간은 검토 필요로 표시되며 미검증 공 위치는 숨깁니다.";

interface DemoAccount {
  user: User;
  password: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    user: { id: "coach-a", email: "coach@courtlab.local", name: "김코치 (A팀)" },
    password: "courtlab-demo",
  },
  {
    user: { id: "coach-b", email: "coach-b@courtlab.local", name: "박코치 (B팀)" },
    password: "courtlab-demo",
  },
];

const DEFAULT_PLAYERS: Player[] = [
  { id: "p01", label: "1번", role: "attack" },
  { id: "p02", label: "2번", role: "attack" },
  { id: "p03", label: "3번", role: "attack" },
  { id: "p04", label: "4번", role: "attack" },
  { id: "p05", label: "5번", role: "attack" },
  { id: "p06", label: "1번", role: "defense" },
  { id: "p07", label: "2번", role: "defense" },
  { id: "p08", label: "3번", role: "defense" },
  { id: "p09", label: "4번", role: "defense" },
  { id: "p10", label: "5번", role: "defense" },
];

const BASE_TRACKS: readonly [string, number, number, number, number][] = [
  ["p01", -4.2, -1.8, 1.15, 0.55],
  ["p02", 1.2, 4.8, 0.35, -0.25],
  ["p03", 4.1, -4.9, 0.45, 0.3],
  ["p04", 7.8, -1.9, -0.25, 0.35],
  ["p05", 9.8, 3.8, -0.2, -0.3],
  ["p06", -2.1, -1.9, 0.85, 0.3],
  ["p07", 2.9, 3.9, 0.25, -0.15],
  ["p08", 5.1, -3.9, 0.3, 0.25],
  ["p09", 8.9, -1.1, -0.2, 0.2],
  ["p10", 9.9, 2.1, -0.25, -0.15],
];

interface StoredJob {
  owner_id: string;
  job: Job;
}

interface StaticStoreState {
  jobs: StoredJob[];
  results: Record<string, Result>;
  notes: Record<string, Note[]>;
  reviews: Record<string, SceneReviewRecord[]>;
}

const DEMO_JOB_TS = "2026-12-30T06:00:00Z";

function createDefaultState(): StaticStoreState {
  return {
    jobs: [
      {
        owner_id: "coach-a",
        job: {
          id: "demo-job-01",
          title: "합성 농구 예시",
          state: "ready",
          result_available: true,
          created_at: DEMO_JOB_TS,
          updated_at: DEMO_JOB_TS,
          error: null,
          duration_ms: 2400,
          analysis_coverage_pct: 100,
          valid_10player_coverage_pct: 50,
          ...MOCK_JOB_META,
        },
      },
    ],
    results: {},
    reviews: {},
    notes: {
      "demo-job-01": [
        {
          id: "demo-note-01",
          job_id: "demo-job-01",
          scene_id: "scene-01",
          t_ms: 400,
          text: "반대편 공격수의 위치와 가까운 수비수 간격을 다음 훈련에서 확인.",
          created_at: DEMO_JOB_TS,
        },
      ],
    },
  };
}

interface PublicDemo {
  summary: DemoSummary;
  result: Result;
}

/** The only sources a public static build may show, whatever the data files say. */
const PUBLIC_DEMO_ALLOWED_SOURCES = new Set<DataSource>(["fictional_curated_demo", "synthetic"]);

let memorySessionUserId: string | null = null;
let memoryState: StaticStoreState | null = null;
const liveBlobUrls = new Map<string, string>();
/** Sources of failed jobs, kept so they can be retried. */
const failedFiles = new Map<string, File>();
let demosCache: PublicDemo[] | null = null;
let fixtureResultCache: Result | null = null;

function assetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL ?? "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const clean = relativePath.replace(/^\/+/, "");
  return `${normalizedBase}${clean}`;
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

function getSessionUserId(): string | null {
  const stored = readStorage(SESSION_KEY);
  return stored ?? memorySessionUserId;
}

function setSessionUserId(userId: string | null): void {
  memorySessionUserId = userId;
  writeStorage(SESSION_KEY, userId);
}

function getCurrentUser(): User | null {
  const userId = getSessionUserId();
  if (!userId) {
    return null;
  }
  const found = DEMO_ACCOUNTS.find((account) => account.user.id === userId);
  return found ? { ...found.user } : null;
}

function requireUser(): User {
  const user = getCurrentUser();
  if (!user) {
    throw new ApiClientError(401, "unauthenticated", "로그인이 필요합니다.");
  }
  return user;
}

function loadState(): StaticStoreState {
  if (memoryState) {
    return memoryState;
  }
  const raw = readStorage(STATE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<StaticStoreState>;
      if (
        parsed &&
        Array.isArray(parsed.jobs) &&
        parsed.results &&
        typeof parsed.results === "object" &&
        parsed.notes &&
        typeof parsed.notes === "object"
      ) {
        memoryState = {
          // State saved by older versions has neither these job fields nor reviews.
          jobs: parsed.jobs.map((entry) => ({
            ...entry,
            job: { ...MOCK_JOB_META, ...entry.job },
          })),
          results: parsed.results,
          notes: parsed.notes,
          reviews: parsed.reviews ?? {},
        };
        return memoryState;
      }
    } catch {
      // Fall back to default seeded state.
    }
  }
  memoryState = createDefaultState();
  return memoryState;
}

function saveState(state: StaticStoreState): void {
  memoryState = state;
  writeStorage(STATE_KEY, JSON.stringify(state));
}

function apiError(status: number, code: ErrorCode, message: string): ApiClientError {
  return new ApiClientError(status, code, message);
}

async function fetchStaticJson<T>(relativePath: string): Promise<T> {
  const res = await fetch(assetUrl(relativePath), { method: "GET" });
  if (!res.ok) {
    throw apiError(404, "not_found", "요청한 데이터를 찾을 수 없습니다.");
  }
  return (await res.json()) as T;
}

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Same as ID_PATTERN in backend/app/schemas.py. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const ALLOWLIST_KEYS = new Set([
  "schema_version",
  "allow_unconfirmed_third_party_assets",
  "allowed_demo_ids",
  "excluded_training_sources",
  "notes",
]);

/** The backend's PublicDemoAllowlist schema, plus its rule that third-party assets stay off. */
function isPublicAllowlist(raw: unknown): raw is PublicDemoAllowlist {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return false;
  const list = raw as Record<string, unknown>;
  return (
    Object.keys(list).every((key) => ALLOWLIST_KEYS.has(key)) &&
    (list.schema_version === undefined || list.schema_version === 1) &&
    // Strict: "false", 0, null and a missing flag are all rejected.
    list.allow_unconfirmed_third_party_assets === false &&
    isStringList(list.allowed_demo_ids) &&
    list.allowed_demo_ids.every((id) => ID_PATTERN.test(id)) &&
    isStringList(list.excluded_training_sources) &&
    (list.notes === undefined || list.notes === null || typeof list.notes === "string")
  );
}

/** Ids that may be shown. Throws when the allowlist is missing, malformed or permits third-party assets. */
async function loadAllowlist(): Promise<Set<string>> {
  const raw = await fetchStaticJson<unknown>("data/demos/public_allowlist.json");
  if (!isPublicAllowlist(raw)) throw new SyntaxError("Invalid public_allowlist.json");
  return new Set(raw.allowed_demo_ids);
}

/** Drops every ball coordinate unless the ball was verified. */
function withoutUnverifiedBall(result: Result): Result {
  if (result.pipeline_meta?.ball_status === "verified") return result;
  return {
    ...result,
    scenes: result.scenes.map((scene) => ({
      ...scene,
      frames: scene.frames.map((frame) => ({ ...frame, ball_xy_m: null })),
      prediction: scene.prediction && {
        ...scene.prediction,
        paths: scene.prediction.paths.map((path) => ({ ...path, ball_positions_m: null })),
      },
    })),
  };
}

/**
 * A copy that is safe to show, whatever was stored: no unverified ball, no metrics on invalid
 * frames, and no tactical suggestions, as WM-18 is off here.
 */
function sanitizedResult(stored: Result): Result {
  const result = withoutUnverifiedBall(structuredClone(stored));
  return {
    ...result,
    scenes: result.scenes.map((scene) => {
      const measurable = isSceneMeasurable(result, scene);
      const players = scenePlayers(result, scene);
      return {
        ...scene,
        tactical_events: null,
        frames: scene.frames.map((frame) =>
          measurable && computeObservedTeamMetrics(players, frame)
            ? frame
            : { ...frame, metrics: null }
        ),
      };
    }),
  };
}

/** Throws when the result cannot be loaded or its source is not the public one its summary claims. */
async function loadDemo(summary: DemoSummary): Promise<PublicDemo> {
  const result = await fetchStaticJson<Result>(
    `data/demos/${encodeURIComponent(summary.id)}/result.json`
  );
  if (
    !PUBLIC_DEMO_ALLOWED_SOURCES.has(result.data_source) ||
    result.data_source !== summary.data_source
  ) {
    throw new Error(`Demo ${summary.id}: data source is not public or differs from the catalog`);
  }
  return { summary, result: withoutUnverifiedBall(result) };
}

/** Fails closed: without a valid allowlist there are no demos, and a demo that fails a check is left out. */
async function loadDemos(): Promise<PublicDemo[]> {
  if (demosCache) return demosCache;
  let allowedIds: Set<string>;
  try {
    allowedIds = await loadAllowlist();
  } catch (error) {
    // Not cached, so a network failure can recover.
    console.error("No valid demo allowlist; serving no demos", error);
    return [];
  }
  const { items } = await fetchStaticJson<DemoListResponse>("data/demos/catalog.json");
  const settled = await Promise.allSettled(
    items
      .filter(
        (item) => allowedIds.has(item.id) && PUBLIC_DEMO_ALLOWED_SOURCES.has(item.data_source)
      )
      .map(loadDemo)
  );
  const demos = settled.flatMap((entry) => {
    if (entry.status === "fulfilled") return [entry.value];
    console.error("Demo left out", entry.reason);
    return [];
  });
  // Cached only when complete, so a demo lost to a network failure can come back.
  if (demos.length === settled.length) demosCache = demos;
  return demos;
}

async function requireDemo(demoId: string): Promise<PublicDemo> {
  const demo = (await loadDemos()).find(({ summary }) => summary.id === demoId);
  if (!demo) {
    throw apiError(404, "not_found", "데모 경기를 찾을 수 없습니다.");
  }
  return demo;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function computeMetrics(positions: FramePosition[]): FrameMetrics {
  const attackPts: [number, number][] = [];
  const defensePts: [number, number][] = [];

  positions.forEach((entry, idx) => {
    if (!entry.xy_m) {
      return;
    }
    if (idx < 5) {
      attackPts.push(entry.xy_m);
    } else {
      defensePts.push(entry.xy_m);
    }
  });

  const attackYs = attackPts.map((pt) => pt[1]);
  const defenseYs = defensePts.map((pt) => pt[1]);
  const attackWidth = Math.max(...attackYs) - Math.min(...attackYs);
  const defenseWidth = Math.max(...defenseYs) - Math.min(...defenseYs);

  const nearestDists = attackPts.map(([ax, ay]) =>
    Math.min(...defensePts.map(([dx, dy]) => Math.hypot(ax - dx, ay - dy)))
  );
  const meanNearest =
    nearestDists.reduce((acc, dist) => acc + dist, 0) / nearestDists.length;

  return {
    attack_width_m: roundTo(attackWidth, 3),
    defense_width_m: roundTo(defenseWidth, 3),
    attack_mean_nearest_defender_m: roundTo(meanNearest, 3),
  };
}

function buildFrame(
  tMs: number,
  options?: {
    occludedIds?: Set<string>;
    reviewState?: "ready" | "review_required";
    issues?: Frame["issues"];
  }
): Frame {
  const reviewState = options?.reviewState ?? "ready";
  const occludedIds = options?.occludedIds;
  const osc = Math.sin((tMs / 1000) * 0.9);

  const positions: FramePosition[] = BASE_TRACKS.map(
    ([playerId, x0, y0, vx, vy]) => {
      if (occludedIds?.has(playerId)) {
        return { player_id: playerId, xy_m: null };
      }
      return {
        player_id: playerId,
        xy_m: [
          roundTo(clamp(x0 + vx * osc, -13.5, 13.5), 2),
          roundTo(clamp(y0 + vy * osc, -7.0, 7.0), 2),
        ],
      };
    }
  );

  return {
    t_ms: tMs,
    review_state: reviewState,
    issues: [...(options?.issues ?? [])],
    positions,
    metrics: reviewState === "ready" ? computeMetrics(positions) : null,
    ball_xy_m: null,
  };
}

/** Percent of the clip's samples that were processed, and that show all ten players. */
function computeCoverage(scenes: Scene[], durationMs: number): { processed: number; valid: number } {
  const expected = Math.max(1, Math.ceil(durationMs / SAMPLING_INTERVAL_MS));
  const processed = new Set<number>();
  const valid = new Set<number>();
  for (const scene of scenes) {
    for (const frame of scene.frames) {
      processed.add(frame.t_ms);
      if (
        frame.review_state === "ready" &&
        frame.positions.every((position) => position.xy_m !== null) &&
        ![...frame.issues, ...scene.issues].some((issue) => METRIC_BLOCKING_ISSUES.has(issue))
      ) {
        valid.add(frame.t_ms);
      }
    }
  }
  const pct = (count: number) => Math.min(100, roundTo((100 * count) / expected, 1));
  return { processed: pct(processed.size), valid: pct(valid.size) };
}

function buildMockResult(jobId: string, title: string, durationMs: number): Result {
  const clampedDurationMs = Math.max(1, Math.min(MAX_DURATION_MS, Math.round(durationMs)));
  const timestamps: number[] = [];
  for (
    let t = 0;
    t < clampedDurationMs && timestamps.length < MAX_FRAMES;
    t += SAMPLING_INTERVAL_MS
  ) {
    timestamps.push(t);
  }
  if (timestamps.length === 0) {
    timestamps.push(0);
  }

  const scenes: Scene[] = [];
  if (clampedDurationMs >= 1200 && timestamps.length >= 2) {
    const splitIdx = Math.max(1, Math.floor(timestamps.length / 2));
    const scene1Ts = timestamps.slice(0, splitIdx);
    const scene2Ts = timestamps.slice(splitIdx);
    const splitMs = scene2Ts[0];
    const occluded = new Set(["p09", "p10"]);

    scenes.push({
      id: "scene-01",
      title: "공격 전개 · 간격 확인",
      start_ms: 0,
      end_ms: splitMs,
      review_state: "ready",
      issues: [],
      frames: scene1Ts.map((t) => buildFrame(t)),
      prediction: null,
    });
    scenes.push({
      id: "scene-02",
      title: "후반 구간 · 일부 선수 가림",
      start_ms: splitMs,
      end_ms: clampedDurationMs,
      review_state: "review_required",
      issues: ["missing_players"],
      frames: scene2Ts.map((t) =>
        buildFrame(t, {
          occludedIds: occluded,
          reviewState: "review_required",
          issues: ["missing_players"],
        })
      ),
      prediction: null,
    });
  } else {
    scenes.push({
      id: "scene-01",
      title: "공격 전개 · 간격 확인",
      start_ms: 0,
      end_ms: clampedDurationMs,
      review_state: "ready",
      issues: [],
      frames: timestamps.map((t) => buildFrame(t)),
      prediction: null,
    });
  }

  const coverage = computeCoverage(scenes, clampedDurationMs);

  return {
    schema_version: 1,
    job_id: jobId,
    data_source: "user_video",
    clip: {
      id: `clip-${jobId}`.slice(0, 64),
      title,
      duration_ms: clampedDurationMs,
      playback_url: null,
    },
    sampling: {
      interval_ms: SAMPLING_INTERVAL_MS,
      court: {
        length_m: 28,
        width_m: 15,
        origin: "center",
        x_axis: "length",
        y_axis: "width",
      },
    },
    players: DEFAULT_PLAYERS.map((p) => ({ ...p })),
    scenes,
    pipeline_meta: {
      baseline_version: "wm09-service-default",
      post_link_applied: false,
      ball_status: "unverified_hidden",
      source_attribution: "CourtLab WM-09 Upload Pipeline (mock)",
      caveat: WM09_CAVEAT,
      worker_mode: "mock",
      is_synthetic: true,
      calibration_status: "not_available",
      roster_review_status: "unreviewed",
      processed_coverage_pct: coverage.processed,
      valid_10player_coverage_pct: coverage.valid,
    },
  };
}

function probeBrowserVideo(
  file: File,
  objectUrl: string
): Promise<{ ok: true; durationMs: number } | { ok: false; message: string }> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve({ ok: true, durationMs: 8000 });
      return;
    }

    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;

    let settled = false;
    const finish = (
      result: { ok: true; durationMs: number } | { ok: false; message: string }
    ) => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({ ok: true, durationMs: 8000 });
    }, 2500);

    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        finish({ ok: true, durationMs: 8000 });
        return;
      }
      const durationMs = Math.round(video.duration * 1000);
      if (durationMs > MAX_DURATION_MS) {
        finish({
          ok: false,
          message: "최대 30초 길이의 영상만 분석할 수 있습니다.",
        });
        return;
      }
      finish({ ok: true, durationMs });
    };

    video.onerror = () => {
      if (file.size < 1024) {
        finish({
          ok: false,
          message: "영상을 읽을 수 없습니다. 정상적인 MP4 파일인지 확인해 주세요.",
        });
      } else {
        finish({ ok: true, durationMs: 8000 });
      }
    };

    video.src = objectUrl;
  });
}

function randomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
}

function getOwnedJobRecord(jobId: string, userId: string): StoredJob {
  const state = loadState();
  const found = state.jobs.find(
    (entry) => entry.job.id === jobId && entry.owner_id === userId
  );
  if (!found) {
    throw apiError(404, "not_found", "분석 작업을 찾을 수 없습니다.");
  }
  return found;
}

/** Finishes `job` from its file: a result, or a failure that can be retried. */
async function analyzeFile(
  file: File,
  job: Job
): Promise<{ job: Job; result: Result | null }> {
  const objectUrl = URL.createObjectURL(file);
  const probe = await probeBrowserVideo(file, objectUrl);
  if (!probe.ok) {
    URL.revokeObjectURL(objectUrl);
    failedFiles.set(job.id, file);
    return {
      job: {
        ...job,
        state: "failed",
        result_available: false,
        error: { code: "unprocessable_video", message: probe.message },
      },
      result: null,
    };
  }

  failedFiles.delete(job.id);
  liveBlobUrls.set(job.id, objectUrl);
  const result = buildMockResult(job.id, job.title, probe.durationMs);
  return {
    job: {
      ...job,
      state: result.scenes.some((scene) => scene.review_state === "ready")
        ? "ready"
        : "review_required",
      result_available: true,
      error: null,
      duration_ms: result.clip.duration_ms,
      analysis_coverage_pct: result.pipeline_meta?.processed_coverage_pct ?? null,
      valid_10player_coverage_pct: result.pipeline_meta?.valid_10player_coverage_pct ?? null,
    },
    result,
  };
}

async function loadStoredResult(job: Job): Promise<Result> {
  if (job.state === "queued" || job.state === "processing") {
    throw apiError(409, "result_pending", "분석 결과를 준비하고 있습니다.");
  }
  if (job.state === "failed" || !job.result_available) {
    throw apiError(409, "no_result", "분석 결과가 없습니다.");
  }
  const stored = loadState().results[job.id];
  if (stored) return stored;
  if (job.id !== "demo-job-01") {
    throw apiError(409, "no_result", "분석 결과가 없습니다.");
  }
  fixtureResultCache ??= await fetchStaticJson<Result>("data/fixtures/demo_job_result.json");
  return fixtureResultCache;
}

/** Same rules as _validate_review in backend/app/routes/reviews.py. */
function isValidReview(input: SceneReviewInput, result: Result): boolean {
  const scene = result.scenes.find(({ id }) => id === input.scene_id);
  if (!scene || (input.comment?.length ?? 0) > 1000) return false;
  const assignments = input.roster_assignments ?? [];
  const playerIds = new Set(assignments.map((a) => a.player_id));
  const slots = new Set(assignments.map((a) => a.scene_slot));
  if (playerIds.size !== assignments.length || slots.size !== assignments.length) return false;
  const known = new Set(scenePlayers(result, scene).map((p) => p.id));
  const candidates = new Set((scene.original_candidates ?? []).map((c) => c.candidate_id));
  // Confirming a roster means assigning its candidates.
  if (input.roster_decision === "confirmed" && candidates.size > 0 && assignments.length === 0) {
    return false;
  }
  const events = new Set((scene.tactical_events ?? []).map((event) => event.id));
  const decided = (input.tactical_event_decisions ?? []).map((d) => d.event_id);
  return (
    assignments.every(
      (a) =>
        known.has(a.player_id) &&
        a.scene_slot[0] === a.team &&
        (a.candidate_id == null || candidates.has(a.candidate_id))
    ) &&
    new Set(decided).size === decided.length &&
    decided.every((id) => events.has(id))
  );
}

/** Same rules as refresh_review_status in backend/app/db.py. */
function reviewStatusOf(reviews: SceneReviewRecord[], scenes: Scene[]): JobReviewStatus {
  const latest = new Map<string, SceneReviewRecord>();
  for (const review of reviews) latest.set(review.scene_id, review);
  const decided = (review: SceneReviewRecord | undefined, decision: string) => [
    review?.calibration_decision === decision,
    review?.roster_decision === decision,
  ];
  if ([...latest.values()].some((r) => decided(r, "rejected").includes(true))) return "rejected";
  return scenes.every((scene) => !decided(latest.get(scene.id), "confirmed").includes(false))
    ? "confirmed"
    : "in_review";
}

/** Sign-in is checked first, then the feature gate, as on the server. */
function quarterDisabled(): never {
  requireUser();
  throw apiError(403, "feature_disabled", "쿼터 단위 분석 기능은 현재 비활성화되어 있습니다.");
}

export const staticApi = {
  async capabilities(): Promise<CapabilitiesResponse> {
    return structuredClone(CAPABILITIES);
  },

  async me(): Promise<User> {
    return requireUser();
  },

  async session(): Promise<SessionStatus> {
    const user = getCurrentUser();
    return user
      ? { authenticated: true, user }
      : { authenticated: false, user: null };
  },

  async login(input: LoginInput): Promise<User> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const matched = DEMO_ACCOUNTS.find(
      (account) =>
        account.user.email.toLowerCase() === normalizedEmail &&
        account.password === input.password
    );
    if (!matched) {
      throw apiError(
        401,
        "unauthenticated",
        "이메일 또는 비밀번호가 올바르지 않습니다."
      );
    }
    setSessionUserId(matched.user.id);
    return { ...matched.user };
  },

  async logout(): Promise<void> {
    setSessionUserId(null);
  },

  async listJobs(): Promise<Job[]> {
    const user = requireUser();
    const state = loadState();
    return state.jobs
      .filter((entry) => entry.owner_id === user.id)
      .map((entry) => ({ ...entry.job }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async createJob(file: File, options?: string | CreateJobOptions): Promise<Job> {
    const user = requireUser();
    const { title, gameLabel, teamLabel, quarterLabel, onProgress } = createJobOptions(options);
    if (!file || !file.name.trim()) {
      throw apiError(400, "invalid_request", "영상과 파일 정보를 확인해 주세요.");
    }

    const strippedTitle = title ?? "";
    if (strippedTitle.length > 120) {
      throw apiError(
        400,
        "invalid_request",
        "제목은 최대 120자까지 입력할 수 있습니다."
      );
    }

    for (const [label, max] of [
      [gameLabel, 120],
      [teamLabel, 120],
      [quarterLabel, 64],
    ] as const) {
      if (label && label.length > max) {
        throw apiError(
          400,
          "invalid_request",
          `경기·팀·쿼터 정보는 최대 ${max}자까지 입력할 수 있습니다.`
        );
      }
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      throw apiError(
        413,
        "file_too_large",
        "최대 100 MB 파일까지 업로드할 수 있습니다."
      );
    }

    const contentType = (file.type || "").split(";", 1)[0].trim().toLowerCase();
    const isMp4Name = file.name.toLowerCase().endsWith(".mp4");
    if (!ALLOWED_CONTENT_TYPES.has(contentType) && !isMp4Name) {
      throw apiError(415, "unsupported_media", "MP4 형식으로 업로드해 주세요.");
    }

    const stem = file.name.replace(/\.[^.]+$/, "").trim();
    const resolvedTitle =
      strippedTitle || (stem ? stem.slice(0, 120) : "업로드 클립");

    const timestamp = nowIso();
    const { job, result } = await analyzeFile(file, {
      id: `job-${randomHex(12)}`,
      title: resolvedTitle,
      state: "processing",
      result_available: false,
      created_at: timestamp,
      updated_at: timestamp,
      error: null,
      game_label: gameLabel ?? null,
      team_label: teamLabel ?? null,
      quarter_label: quarterLabel ?? null,
      ...MOCK_JOB_META,
    });

    const state = loadState();
    saveState({
      ...state,
      jobs: [{ owner_id: user.id, job }, ...state.jobs],
      results: result ? { ...state.results, [job.id]: result } : state.results,
      notes: { ...state.notes, [job.id]: [] },
    });
    onProgress?.(100);
    return { ...job };
  },

  async retryJob(jobId: string): Promise<Job> {
    const user = requireUser();
    const { job: failed } = getOwnedJobRecord(jobId, user.id);
    if (failed.state !== "failed") {
      throw apiError(409, "invalid_state", "실패한 업로드 작업만 다시 시도할 수 있습니다.");
    }
    // Files live in memory only, so after a reload there is nothing left to analyze.
    const file = failedFiles.get(jobId);
    if (!file) {
      throw apiError(
        409,
        "invalid_state",
        "원본 영상이 남아 있지 않습니다. 영상을 다시 업로드해 주세요."
      );
    }

    const { job, result } = await analyzeFile(file, { ...failed, updated_at: nowIso() });
    const state = loadState();
    saveState({
      ...state,
      jobs: state.jobs.map((entry) => (entry.job.id === jobId ? { ...entry, job } : entry)),
      results: result ? { ...state.results, [jobId]: result } : state.results,
    });
    return { ...job };
  },

  async listReviews(jobId: string): Promise<SceneReviewRecord[]> {
    const user = requireUser();
    getOwnedJobRecord(jobId, user.id);
    return structuredClone(loadState().reviews[jobId] ?? []).sort(
      (a, b) => a.scene_id.localeCompare(b.scene_id) || a.revision - b.revision
    );
  },

  /** Reviews are stored next to the result, never in it, so the original candidates survive. */
  async createReview(jobId: string, input: SceneReviewInput): Promise<SceneReviewRecord> {
    const user = requireUser();
    // Check against what the coach was shown, without any suppressed events.
    const result = sanitizedResult(
      await loadStoredResult(getOwnedJobRecord(jobId, user.id).job)
    );
    if (!isValidReview(input, result)) {
      throw apiError(400, "invalid_request", "검토 내용을 확인해 주세요.");
    }

    const state = loadState();
    const existing = state.reviews[jobId] ?? [];
    const timestamp = nowIso();
    const record: SceneReviewRecord = {
      id: `review-${randomHex(12)}`,
      job_id: jobId,
      scene_id: input.scene_id,
      revision:
        Math.max(
          0,
          ...existing.filter((r) => r.scene_id === input.scene_id).map((r) => r.revision)
        ) + 1,
      reviewer_id: user.id,
      calibration_decision: input.calibration_decision,
      roster_decision: input.roster_decision,
      roster_assignments: structuredClone(input.roster_assignments ?? []),
      tactical_event_decisions: structuredClone(input.tactical_event_decisions ?? []),
      original_candidates_preserved: true,
      comment: input.comment?.trim() || null,
      reviewed_at: timestamp,
    };
    const reviews = [...existing, record];
    const review_status = reviewStatusOf(reviews, result.scenes);
    saveState({
      ...state,
      jobs: state.jobs.map((entry) =>
        entry.job.id === jobId
          ? { ...entry, job: { ...entry.job, review_status, updated_at: timestamp } }
          : entry
      ),
      reviews: { ...state.reviews, [jobId]: reviews },
    });
    return structuredClone(record);
  },

  async getJob(jobId: string): Promise<Job> {
    const user = requireUser();
    const record = getOwnedJobRecord(jobId, user.id);
    return { ...record.job };
  },

  async getJobResult(jobId: string): Promise<Result> {
    const user = requireUser();
    const result = sanitizedResult(
      await loadStoredResult(getOwnedJobRecord(jobId, user.id).job)
    );
    const blobUrl = liveBlobUrls.get(jobId) ?? null;
    return {
      ...result,
      clip: {
        ...result.clip,
        playback_url: blobUrl,
      },
    };
  },

  async listNotes(jobId: string): Promise<Note[]> {
    const user = requireUser();
    getOwnedJobRecord(jobId, user.id);
    const state = loadState();
    return [...(state.notes[jobId] ?? [])];
  },

  async createNote(jobId: string, input: NoteInput): Promise<Note> {
    const user = requireUser();
    getOwnedJobRecord(jobId, user.id);
    const text = input.text.trim();
    if (!text || text.length > 500) {
      throw apiError(
        400,
        "invalid_request",
        "메모는 1~500자 사이로 입력해 주세요."
      );
    }

    const note: Note = {
      id: `note-${randomHex(10)}`,
      job_id: jobId,
      scene_id: input.scene_id,
      t_ms: Math.max(0, Math.round(input.t_ms)),
      text,
      created_at: nowIso(),
    };

    const state = loadState();
    const existing = state.notes[jobId] ?? [];
    saveState({
      ...state,
      notes: {
        ...state.notes,
        [jobId]: [...existing, note],
      },
    });
    return note;
  },

  async listDemos(): Promise<DemoSummary[]> {
    return (await loadDemos()).map(({ summary }) => ({ ...summary }));
  },

  async getDemoResult(demoId: string): Promise<Result> {
    const { summary, result } = await requireDemo(demoId);
    return {
      ...result,
      clip: {
        ...result.clip,
        playback_url: summary.has_video
          ? assetUrl(`data/demos/videos/${encodeURIComponent(demoId)}.mp4`)
          : null,
      },
    };
  },

  async listDemoNotes(demoId: string): Promise<Note[]> {
    await requireDemo(demoId);
    const payload = await fetchStaticJson<Note[] | { items: Note[] }>(
      `data/demos/${encodeURIComponent(demoId)}/notes.json`
    );
    return Array.isArray(payload) ? payload : payload.items;
  },

  async listQuarterJobs(): Promise<QuarterJob[]> {
    return quarterDisabled();
  },

  async createQuarterJob(): Promise<QuarterJob> {
    return quarterDisabled();
  },

  async getQuarterManifest(): Promise<QuarterJobManifest> {
    return quarterDisabled();
  },

  async getQuarterUploadProgress(): Promise<QuarterUploadProgress> {
    return quarterDisabled();
  },

  async uploadQuarterChunk(): Promise<QuarterUploadProgress> {
    return quarterDisabled();
  },

  async getQuarterChunks(): Promise<QuarterChunksPageResponse> {
    return quarterDisabled();
  },

  async retryQuarterChunk(): Promise<QuarterChunkSummary> {
    return quarterDisabled();
  },

  quarterVideoUrl(): string {
    return quarterDisabled();
  },
};
