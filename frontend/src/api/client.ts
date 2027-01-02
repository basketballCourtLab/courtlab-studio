import type {
  CapabilitiesResponse,
  DemoListResponse,
  DemoSummary,
  ErrorResponse,
  Job,
  JobListResponse,
  LoginInput,
  Note,
  NoteInput,
  NoteListResponse,
  QuarterChunksPageResponse,
  QuarterChunkSummary,
  QuarterJob,
  QuarterJobCreateInput,
  QuarterJobListResponse,
  QuarterJobManifest,
  QuarterUploadProgress,
  Result,
  SceneReviewInput,
  SceneReviewListResponse,
  SceneReviewRecord,
  SessionStatus,
  User,
} from "../types/api";
import { ApiClientError } from "./errors";
import { createJobOptions, staticApi, type CreateJobOptions } from "./staticClient";

export { ApiClientError };
export type { CreateJobOptions };

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const API_PREFIX = RAW_API_BASE ? `${RAW_API_BASE}/api` : "/api";
const USE_STATIC_MODE =
  !RAW_API_BASE &&
  (import.meta.env.VITE_STATIC_MODE === "1" ||
    import.meta.env.VITE_STATIC_MODE === "true");

function resolvePlaybackUrl<T extends string | null>(url: T): T | string {
  if (!url || !RAW_API_BASE) {
    return url;
  }
  if (/^https?:\/\//i.test(url) || url.startsWith("blob:")) {
    return url;
  }
  return `${RAW_API_BASE}${url.startsWith("/") ? url : `/${url}`}`;
}

function parseError(status: number, text: string): ApiClientError {
  let code = `http_${status}`;
  let message = `요청을 처리하지 못했습니다 (HTTP ${status}).`;

  try {
    const body = JSON.parse(text) as Partial<ErrorResponse> | null;
    if (body && typeof body === "object" && body.error) {
      if (typeof body.error.code === "string" && body.error.code.length > 0) {
        code = body.error.code;
      }
      if (typeof body.error.message === "string" && body.error.message.length > 0) {
        message = body.error.message;
      }
    }
  } catch {
    // Response body was not valid JSON; keep fallback status/message.
  }

  return new ApiClientError(status, code, message);
}

/** Like `request` for a form, but reports upload progress, which `fetch` cannot. */
function uploadForm<T>(
  path: string,
  form: FormData,
  onProgress: (pct: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_PREFIX}${path}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(parseError(xhr.status, xhr.responseText));
        return;
      }
      try {
        const body = JSON.parse(xhr.responseText) as T;
        onProgress(100);
        resolve(body);
      } catch (error) {
        reject(error);
      }
    };
    const fail = () => reject(new TypeError("Upload failed"));
    xhr.onerror = fail;
    xhr.onabort = fail;
    xhr.ontimeout = fail;
    xhr.send(form);
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const headers = new Headers(init?.headers);

  if (!isFormData && init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_PREFIX}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });

  if (!res.ok) {
    throw parseError(res.status, await res.text().catch(() => ""));
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

const quarterPath = (quarterJobId: string): string =>
  `/v2/quarter-jobs/${encodeURIComponent(quarterJobId)}`;

const httpApi = {
  capabilities(): Promise<CapabilitiesResponse> {
    return request<CapabilitiesResponse>("/capabilities", { method: "GET" });
  },

  me(): Promise<User> {
    return request<User>("/auth/me", { method: "GET" });
  },

  /** Session check that answers 200 for signed-out visitors too. */
  session(): Promise<SessionStatus> {
    return request<SessionStatus>("/auth/session", { method: "GET" });
  },

  login(input: LoginInput): Promise<User> {
    return request<User>("/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  logout(): Promise<void> {
    return request<void>("/auth/logout", { method: "POST" });
  },

  async listJobs(): Promise<Job[]> {
    const data = await request<JobListResponse>("/jobs", { method: "GET" });
    return data.items;
  },

  /** A string is the title. */
  createJob(file: File, options?: string | CreateJobOptions): Promise<Job> {
    const { title, gameLabel, teamLabel, quarterLabel, onProgress } = createJobOptions(options);
    const form = new FormData();
    form.append("video", file);
    const fields = {
      title,
      game_label: gameLabel,
      team_label: teamLabel,
      quarter_label: quarterLabel,
    };
    for (const [name, value] of Object.entries(fields)) {
      if (value) form.append(name, value);
    }
    if (onProgress) return uploadForm<Job>("/jobs", form, onProgress);
    return request<Job>("/jobs", {
      method: "POST",
      body: form,
    });
  },

  getJob(jobId: string): Promise<Job> {
    return request<Job>(`/jobs/${encodeURIComponent(jobId)}`, { method: "GET" });
  },

  retryJob(jobId: string): Promise<Job> {
    return request<Job>(`/jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" });
  },

  async listReviews(jobId: string): Promise<SceneReviewRecord[]> {
    const data = await request<SceneReviewListResponse>(
      `/jobs/${encodeURIComponent(jobId)}/reviews`,
      { method: "GET" }
    );
    return data.items;
  },

  createReview(jobId: string, input: SceneReviewInput): Promise<SceneReviewRecord> {
    return request<SceneReviewRecord>(`/jobs/${encodeURIComponent(jobId)}/reviews`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async getJobResult(jobId: string): Promise<Result> {
    const result = await request<Result>(`/jobs/${encodeURIComponent(jobId)}/result`, {
      method: "GET",
    });
    return {
      ...result,
      clip: {
        ...result.clip,
        playback_url: resolvePlaybackUrl(result.clip.playback_url),
      },
    };
  },

  async listNotes(jobId: string): Promise<Note[]> {
    const data = await request<NoteListResponse>(
      `/jobs/${encodeURIComponent(jobId)}/notes`,
      { method: "GET" }
    );
    return data.items;
  },

  createNote(jobId: string, input: NoteInput): Promise<Note> {
    return request<Note>(`/jobs/${encodeURIComponent(jobId)}/notes`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async listDemos(): Promise<DemoSummary[]> {
    const data = await request<DemoListResponse>("/demos", { method: "GET" });
    return data.items;
  },

  async getDemoResult(demoId: string): Promise<Result> {
    const result = await request<Result>(`/demos/${encodeURIComponent(demoId)}/result`, {
      method: "GET",
    });
    return {
      ...result,
      clip: {
        ...result.clip,
        playback_url: resolvePlaybackUrl(result.clip.playback_url),
      },
    };
  },

  async listDemoNotes(demoId: string): Promise<Note[]> {
    const data = await request<NoteListResponse>(
      `/demos/${encodeURIComponent(demoId)}/notes`,
      { method: "GET" }
    );
    return data.items;
  },

  async listQuarterJobs(): Promise<QuarterJob[]> {
    const data = await request<QuarterJobListResponse>("/v2/quarter-jobs", { method: "GET" });
    return data.items;
  },

  createQuarterJob(input: QuarterJobCreateInput): Promise<QuarterJob> {
    return request<QuarterJob>("/v2/quarter-jobs", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async getQuarterManifest(quarterJobId: string): Promise<QuarterJobManifest> {
    const manifest = await request<QuarterJobManifest>(quarterPath(quarterJobId), {
      method: "GET",
    });
    return {
      ...manifest,
      job: {
        ...manifest.job,
        playback_url: resolvePlaybackUrl(manifest.job.playback_url ?? null),
      },
    };
  },

  getQuarterUploadProgress(quarterJobId: string): Promise<QuarterUploadProgress> {
    return request<QuarterUploadProgress>(`${quarterPath(quarterJobId)}/upload`, {
      method: "GET",
    });
  },

  /** `offset` must equal the bytes the server already has. */
  uploadQuarterChunk(
    quarterJobId: string,
    offset: number,
    chunk: Blob | ArrayBuffer
  ): Promise<QuarterUploadProgress> {
    return request<QuarterUploadProgress>(`${quarterPath(quarterJobId)}/upload`, {
      method: "PUT",
      headers: {
        "Upload-Offset": String(offset),
        "Content-Type": "application/octet-stream",
      },
      body: chunk,
    });
  },

  getQuarterChunks(
    quarterJobId: string,
    params: { offset?: number; limit?: number; tMs?: number } = {}
  ): Promise<QuarterChunksPageResponse> {
    const qs = new URLSearchParams();
    if (params.offset !== undefined) qs.set("offset", String(params.offset));
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    if (params.tMs !== undefined) qs.set("t_ms", String(Math.max(0, Math.round(params.tMs))));
    const query = qs.toString();
    return request<QuarterChunksPageResponse>(
      `${quarterPath(quarterJobId)}/chunks${query ? `?${query}` : ""}`,
      { method: "GET" }
    );
  },

  retryQuarterChunk(quarterJobId: string, chunkIndex: number): Promise<QuarterChunkSummary> {
    return request<QuarterChunkSummary>(
      `${quarterPath(quarterJobId)}/chunks/${chunkIndex}/retry`,
      { method: "POST" }
    );
  },

  quarterVideoUrl(quarterJobId: string): string {
    return resolvePlaybackUrl(`/api${quarterPath(quarterJobId)}/video`);
  },
};

export const api: typeof httpApi = USE_STATIC_MODE ? staticApi : httpApi;
