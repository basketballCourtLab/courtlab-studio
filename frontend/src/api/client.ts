import type {
  FiltersResponse,
  HealthResponse,
  JobCreatePayload,
  JobRecord,
  ReviewCreatePayload,
  ReviewRecord,
  SceneDetail,
  SceneFilterParams,
  SceneListResponse,
  SimilarResponse,
  SpatialEventsResponse,
  StatsSummaryResponse,
} from "../types/studio";
import { normalizeScene } from "../lib/court";
import { createStaticApi } from "./staticStore";

const STATIC_MODE = import.meta.env.VITE_STATIC_MODE === "1";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export interface LatencySnapshot {
  p95Ms: number | null;
  lastMs: number | null;
  lastServerMs: number | null;
  sampleCount: number;
}

const latencySamples: number[] = [];
const MAX_SAMPLES = 100;
let lastMs: number | null = null;
let lastServerMs: number | null = null;

type LatencyListener = (snapshot: LatencySnapshot) => void;
const listeners = new Set<LatencyListener>();

export function getLatencySnapshot(): LatencySnapshot {
  let p95Ms: number | null = null;
  if (latencySamples.length > 0) {
    const sorted = [...latencySamples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    p95Ms = sorted[idx];
  }
  return {
    p95Ms,
    lastMs,
    lastServerMs,
    sampleCount: latencySamples.length,
  };
}

export function subscribeLatency(listener: LatencyListener): () => void {
  listeners.add(listener);
  listener(getLatencySnapshot());
  return () => {
    listeners.delete(listener);
  };
}

function recordLatency(clientMs: number, serverMs: number | null) {
  lastMs = clientMs;
  lastServerMs = serverMs;
  latencySamples.push(clientMs);
  if (latencySamples.length > MAX_SAMPLES) {
    latencySamples.shift();
  }
  const snap = getLatencySnapshot();
  for (const l of listeners) l(snap);
}

/** Encode each `/` segment separately so FastAPI `:path` routes receive valid nested scene IDs. */
export function encodeSceneIdPath(sceneId: string): string {
  return sceneId
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function buildFilterQuery(params: SceneFilterParams): string {
  const qs = new URLSearchParams();
  if (params.game_id) qs.set("game_id", params.game_id);
  if (params.off_team_id) qs.set("off_team_id", params.off_team_id);
  if (params.action) qs.set("action", params.action);
  if (params.period !== undefined && params.period !== "") qs.set("period", String(params.period));
  if (params.has_screen !== undefined && params.has_screen !== null) {
    qs.set("has_screen", String(params.has_screen));
  }
  if (params.region) qs.set("region", params.region);
  if (params.outcome) qs.set("outcome", params.outcome);
  if (params.job_id) qs.set("job_id", params.job_id);
  if (params.sort_by && params.sort_by !== "default") qs.set("sort_by", params.sort_by);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.offset !== undefined) qs.set("offset", String(params.offset));
  const str = qs.toString();
  return str ? `?${str}` : "";
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const t0 = performance.now();
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const clientMs = performance.now() - t0;
  const serverHeader = res.headers.get("X-Process-Time-Ms");
  const serverMs = serverHeader ? Number.parseFloat(serverHeader) : null;
  recordLatency(clientMs, Number.isFinite(serverMs) ? serverMs : null);

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === "string") detail = errBody.detail;
      else if (errBody?.detail) detail = JSON.stringify(errBody.detail);
      else if (typeof errBody?.error === "string") detail = errBody.error;
    } catch {
      // keep HTTP status
    }
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

const httpApi = {
  getHealth: () => requestJson<HealthResponse>(`${API_BASE}/api/health`),

  getFilters: (jobId?: string) => {
    const qs = jobId ? `?job_id=${encodeURIComponent(jobId)}` : "";
    return requestJson<FiltersResponse>(`${API_BASE}/api/filters${qs}`);
  },

  getScenes: (params: SceneFilterParams = {}) =>
    requestJson<SceneListResponse>(`${API_BASE}/api/scenes${buildFilterQuery({ limit: 250, ...params })}`),

  getSceneDetail: (sceneId: string, jobId?: string) => {
    const qs = jobId ? `?job_id=${encodeURIComponent(jobId)}` : "";
    return requestJson<SceneDetail>(`${API_BASE}/api/scenes/${encodeSceneIdPath(sceneId)}${qs}`).then(normalizeScene);
  },

  getSimilarScenes: (sceneId: string, topK = 3, preferContrast = true, jobId?: string) => {
    const jobPart = jobId ? `&job_id=${encodeURIComponent(jobId)}` : "";
    return requestJson<SimilarResponse>(
      `${API_BASE}/api/scenes/${encodeSceneIdPath(sceneId)}/similar?top_k=${topK}&prefer_contrast=${preferContrast}${jobPart}`
    ).then((res) => ({
      ...res,
      matches: res.matches.map((m) => ({ ...m, scene: normalizeScene(m.scene) })),
    }));
  },

  getStatsSummary: (params: SceneFilterParams = {}) =>
    requestJson<StatsSummaryResponse>(`${API_BASE}/api/stats/summary${buildFilterQuery(params)}`),

  getSpatialEvents: (params: SceneFilterParams = {}) =>
    requestJson<SpatialEventsResponse>(`${API_BASE}/api/stats/events${buildFilterQuery(params)}`),

  listJobs: () => requestJson<JobRecord[]>(`${API_BASE}/api/jobs`),

  getJob: (jobId: string) =>
    requestJson<JobRecord>(`${API_BASE}/api/jobs/${encodeURIComponent(jobId)}`),

  createJob: (body: JobCreatePayload) =>
    requestJson<JobRecord>(`${API_BASE}/api/jobs`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  listReviews: () => requestJson<ReviewRecord[]>(`${API_BASE}/api/reviews`),

  createReview: (body: ReviewCreatePayload) =>
    requestJson<ReviewRecord>(`${API_BASE}/api/reviews`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteReview: (reviewId: string) =>
    requestJson<void>(`${API_BASE}/api/reviews/${encodeURIComponent(reviewId)}`, {
      method: "DELETE",
    }),

  async downloadReviewsExport(): Promise<void> {
    const t0 = performance.now();
    const res = await fetch(`${API_BASE}/api/reviews/export`);
    const clientMs = performance.now() - t0;
    const serverHeader = res.headers.get("X-Process-Time-Ms");
    const serverMs = serverHeader ? Number.parseFloat(serverHeader) : null;
    recordLatency(clientMs, Number.isFinite(serverMs) ? serverMs : null);
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "review.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

export const api = STATIC_MODE ? createStaticApi(recordLatency) : httpApi;
