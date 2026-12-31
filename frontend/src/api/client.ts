import type {
  DemoListResponse,
  DemoSummary,
  ErrorResponse,
  Job,
  JobListResponse,
  LoginInput,
  Note,
  NoteInput,
  NoteListResponse,
  Result,
  SessionStatus,
  User,
} from "../types/api";
import { ApiClientError } from "./errors";
import { staticApi } from "./staticClient";

export { ApiClientError };

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const API_PREFIX = RAW_API_BASE ? `${RAW_API_BASE}/api` : "/api";
const USE_STATIC_MODE =
  !RAW_API_BASE &&
  (import.meta.env.VITE_STATIC_MODE === "1" ||
    import.meta.env.VITE_STATIC_MODE === "true");

function resolvePlaybackUrl(url: string | null): string | null {
  if (!url || !RAW_API_BASE) {
    return url;
  }
  if (/^https?:\/\//i.test(url) || url.startsWith("blob:")) {
    return url;
  }
  return `${RAW_API_BASE}${url.startsWith("/") ? url : `/${url}`}`;
}

async function parseError(res: Response): Promise<ApiClientError> {
  let code = `http_${res.status}`;
  let message = `요청을 처리하지 못했습니다 (HTTP ${res.status}).`;

  try {
    const body = (await res.json()) as Partial<ErrorResponse> | null;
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

  return new ApiClientError(res.status, code, message);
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
    throw await parseError(res);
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

const httpApi = {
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

  createJob(file: File, title?: string): Promise<Job> {
    const form = new FormData();
    form.append("video", file);
    if (title !== undefined && title.trim().length > 0) {
      form.append("title", title.trim());
    }
    return request<Job>("/jobs", {
      method: "POST",
      body: form,
    });
  },

  getJob(jobId: string): Promise<Job> {
    return request<Job>(`/jobs/${encodeURIComponent(jobId)}`, { method: "GET" });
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
};

export const api = USE_STATIC_MODE ? staticApi : httpApi;
