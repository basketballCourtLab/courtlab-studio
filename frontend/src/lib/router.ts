import { useEffect, useState } from "react";

export type AppRoute =
  | { name: "login" }
  | { name: "demo"; demoId: string | null; sceneId: string | null; tMs: number | null }
  | { name: "jobs" }
  | { name: "job-detail"; jobId: string; sceneId: string | null; tMs: number | null };

const NAVIGATE_EVENT = "courtlab:navigate";

function getBasePath(): string {
  const raw = import.meta.env.BASE_URL ?? "/";
  if (!raw || raw === "/") {
    return "";
  }
  return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

function stripBasePath(pathname: string): string {
  const base = getBasePath();
  if (base && (pathname === base || pathname.startsWith(`${base}/`))) {
    const stripped = pathname.slice(base.length);
    return stripped || "/";
  }
  return pathname || "/";
}

function withBasePath(path: string): string {
  const base = getBasePath();
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalized}`;
}

/** A malformed escape such as `%E0` stays as typed, so the page can report "not found". */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Reads the shared `?scene=...&t=...` query. */
function parseMoment(search: string): { sceneId: string | null; tMs: number | null } {
  const params = new URLSearchParams(search);
  const sceneParam = params.get("scene");
  const parsed = Number.parseInt(params.get("t") ?? "", 10);
  return {
    sceneId: sceneParam && sceneParam.trim().length > 0 ? sceneParam : null,
    tMs: Number.isFinite(parsed) && parsed >= 0 ? parsed : null,
  };
}

export function parseRoute(loc?: Location): AppRoute {
  const target = loc ?? window.location;
  const pathname = stripBasePath(target.pathname).replace(/\/+$/, "") || "/";

  if (pathname === "/login") {
    return { name: "login" };
  }

  if (pathname === "/demos") {
    return { name: "demo", demoId: null, ...parseMoment(target.search) };
  }

  const demoMatch = pathname.match(/^\/demos\/([^/]+)$/);
  if (demoMatch) {
    return {
      name: "demo",
      demoId: decodeSegment(demoMatch[1]),
      ...parseMoment(target.search),
    };
  }

  const jobMatch = pathname.match(/^\/jobs\/([^/]+)$/);
  if (jobMatch) {
    return {
      name: "job-detail",
      jobId: decodeSegment(jobMatch[1]),
      ...parseMoment(target.search),
    };
  }

  return { name: "jobs" };
}

export function navigate(path: string, options?: { replace?: boolean }): void {
  const url = withBasePath(path);
  if (options?.replace) {
    window.history.replaceState(null, "", url);
  } else {
    window.history.pushState(null, "", url);
  }
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT));
}

export function useRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute());

  useEffect(() => {
    const handleChange = () => {
      setRoute(parseRoute());
    };
    window.addEventListener("popstate", handleChange);
    window.addEventListener(NAVIGATE_EVENT, handleChange);
    return () => {
      window.removeEventListener("popstate", handleChange);
      window.removeEventListener(NAVIGATE_EVENT, handleChange);
    };
  }, []);

  return route;
}

interface MomentParams {
  sceneId?: string | null;
  tMs?: number | null;
}

function withMoment(base: string, params?: MomentParams): string {
  if (!params) {
    return base;
  }

  const qs = new URLSearchParams();
  if (params.sceneId) {
    qs.set("scene", params.sceneId);
  }
  if (params.tMs !== undefined && params.tMs !== null && Number.isFinite(params.tMs)) {
    qs.set("t", String(Math.max(0, Math.round(params.tMs))));
  }

  const query = qs.toString();
  return query ? `${base}?${query}` : base;
}

export function buildJobUrl(jobId: string, params?: MomentParams): string {
  return withMoment(`/jobs/${encodeURIComponent(jobId)}`, params);
}

export function buildDemoUrl(demoId: string, params?: MomentParams): string {
  return withMoment(`/demos/${encodeURIComponent(demoId)}`, params);
}
