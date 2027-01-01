import type {
  DataSource,
  DemoListResponse,
  DemoSummary,
  ErrorCode,
  Frame,
  FrameMetrics,
  FramePosition,
  Job,
  LoginInput,
  Note,
  NoteInput,
  Player,
  PublicDemoAllowlist,
  Result,
  Scene,
  SessionStatus,
  User,
} from "../types/api";
import { ApiClientError } from "./errors";

const SESSION_KEY = "courtlab.static.v1.session";
const STATE_KEY = "courtlab.static.v1.state";
const MAX_UPLOAD_BYTES = 100_000_000;
const MAX_DURATION_MS = 30_000;
const SAMPLING_INTERVAL_MS = 200;
const MAX_FRAMES = 150;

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
        },
      },
    ],
    results: {},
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
          jobs: parsed.jobs,
          results: parsed.results,
          notes: parsed.notes,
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

export const staticApi = {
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

  async createJob(file: File, title?: string): Promise<Job> {
    const user = requireUser();
    if (!file || !file.name.trim()) {
      throw apiError(400, "invalid_request", "영상과 파일 정보를 확인해 주세요.");
    }

    const strippedTitle = title?.trim() ?? "";
    if (strippedTitle.length > 120) {
      throw apiError(
        400,
        "invalid_request",
        "제목은 최대 120자까지 입력할 수 있습니다."
      );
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

    const jobId = `job-${randomHex(12)}`;
    const timestamp = nowIso();
    const objectUrl = URL.createObjectURL(file);
    const probe = await probeBrowserVideo(file, objectUrl);

    const state = loadState();

    if (!probe.ok) {
      URL.revokeObjectURL(objectUrl);
      const failedJob: Job = {
        id: jobId,
        title: resolvedTitle,
        state: "failed",
        result_available: false,
        created_at: timestamp,
        updated_at: timestamp,
        error: {
          code: "unprocessable_video",
          message: probe.message,
        },
      };
      saveState({
        ...state,
        jobs: [{ owner_id: user.id, job: failedJob }, ...state.jobs],
      });
      return { ...failedJob };
    }

    liveBlobUrls.set(jobId, objectUrl);
    const result = buildMockResult(jobId, resolvedTitle, probe.durationMs);
    const hasReadyScene = result.scenes.some(
      (scene) => scene.review_state === "ready"
    );

    const readyJob: Job = {
      id: jobId,
      title: resolvedTitle,
      state: hasReadyScene ? "ready" : "review_required",
      result_available: true,
      created_at: timestamp,
      updated_at: timestamp,
      error: null,
    };

    saveState({
      ...state,
      jobs: [{ owner_id: user.id, job: readyJob }, ...state.jobs],
      results: {
        ...state.results,
        [jobId]: result,
      },
      notes: {
        ...state.notes,
        [jobId]: [],
      },
    });

    return { ...readyJob };
  },

  async getJob(jobId: string): Promise<Job> {
    const user = requireUser();
    const record = getOwnedJobRecord(jobId, user.id);
    return { ...record.job };
  },

  async getJobResult(jobId: string): Promise<Result> {
    const user = requireUser();
    const record = getOwnedJobRecord(jobId, user.id);
    if (record.job.state === "queued" || record.job.state === "processing") {
      throw apiError(409, "result_pending", "분석 결과를 준비하고 있습니다.");
    }
    if (record.job.state === "failed" || !record.job.result_available) {
      throw apiError(409, "no_result", "분석 결과가 없습니다.");
    }

    const state = loadState();
    let result = state.results[jobId];
    if (!result && jobId === "demo-job-01") {
      if (!fixtureResultCache) {
        fixtureResultCache = await fetchStaticJson<Result>(
          "data/fixtures/demo_job_result.json"
        );
      }
      result = fixtureResultCache;
    }

    if (!result) {
      throw apiError(409, "no_result", "분석 결과가 없습니다.");
    }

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
};
