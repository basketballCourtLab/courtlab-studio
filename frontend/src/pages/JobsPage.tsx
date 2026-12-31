import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronRight, Clock, Film, Loader2 } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { ClipUploader } from "../components/ClipUploader";
import { buildDemoUrl, buildJobUrl, navigate } from "../lib/router";
import { JOB_STATE_META } from "../lib/sync";
import type { DemoSummary, Job, JobState, User } from "../types/api";
import { demoEventLabel } from "./PublicLandingPage";

export interface JobsPageProps {
  user: User;
  onLogout: () => void;
  onUnauthenticated: () => void;
}

const POLL_INTERVAL_MS = 2000;

function formatKoreanDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function badgeClassForState(state: JobState): string {
  const tone = JOB_STATE_META[state]?.tone ?? "neutral";
  switch (tone) {
    case "info":
      return "bg-selected text-action border-action/30";
    case "ok":
      return "bg-selected text-ink border-rule";
    case "warn":
      return "bg-warn/15 text-warn border-warn/40";
    case "danger":
      return "bg-danger/10 text-danger border-danger/40";
    default:
      return "bg-ground text-muted border-rule";
  }
}

export const JobsPage: React.FC<JobsPageProps> = ({
  user,
  onLogout,
  onUnauthenticated,
}) => {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demos, setDemos] = useState<DemoSummary[]>([]);

  const fetchJobs = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      try {
        const items = await api.listJobs();
        setJobs(items.slice(0, 50));
        setError(null);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          onUnauthenticated();
          return;
        }
        if (err instanceof ApiClientError) {
          setError(err.message || "작업 목록을 불러오지 못했습니다.");
        } else {
          setError("네트워크 오류로 작업 목록을 불러오지 못했습니다.");
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [onUnauthenticated]
  );

  useEffect(() => {
    void fetchJobs(false);
  }, [fetchJobs]);

  // Optional extra: on failure the demo strip simply stays hidden.
  useEffect(() => {
    let cancelled = false;
    api.listDemos().then(
      (items) => {
        if (!cancelled) setDemos(items);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const hasPending = jobs.some(
    (j) => j.state === "queued" || j.state === "processing"
  );

  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      void fetchJobs(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [hasPending, fetchJobs]);

  return (
    <AppShell height="auto" variant="surface" mobileNav={false} topNav={<AppHeader user={user} onLogout={onLogout} />}>
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <ClipUploader
          onUploaded={(job) => {
            navigate(buildJobUrl(job.id));
          }}
        />

        {demos.length > 0 && (
          <section
            aria-labelledby="demo-strip-title"
            className="flex flex-col gap-2 rounded border border-rule bg-surface px-4 py-3 lg:flex-row lg:items-center lg:gap-4"
          >
            <h2 id="demo-strip-title" className="subheading flex-none text-sm text-ink">
              NBA 경기 데모
            </h2>
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
              {demos.map((demo) => (
                <button
                  key={demo.id}
                  type="button"
                  onClick={() => navigate(buildDemoUrl(demo.id))}
                  aria-label={`${demo.matchup}, ${demoEventLabel(demo)} 데모 열기`}
                  className="btn !min-h-[40px] !px-2 text-xs"
                >
                  {demo.matchup}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="rounded border border-rule bg-surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h1 className="subheading text-base text-ink">최근 분석 작업</h1>
              <span className="tabular-nums text-xs text-muted">
                {jobs.length}건
              </span>
            </div>
            {hasPending && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-action" aria-hidden="true" />
                <span>진행 중인 작업 상태를 자동 갱신 중…</span>
              </span>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>분석 작업 목록을 불러오는 중…</span>
            </div>
          ) : jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded border border-dashed border-rule bg-ground px-4 py-12 text-center">
              <Film className="h-7 w-7 text-muted" aria-hidden="true" />
              <p className="text-sm font-medium text-ink">아직 분석 작업이 없습니다.</p>
              <p className="text-xs text-muted">
                위 영역에서 경기 클립(MP4)을 업로드해 첫 분석을 시작해 보세요.
              </p>
            </div>
          ) : (
            <div className="group-box">
              {jobs.map((job) => {
                const meta = JOB_STATE_META[job.state];
                const isPending =
                  job.state === "queued" || job.state === "processing";
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => navigate(buildJobUrl(job.id))}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-selected/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-ink">
                          {job.title}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium ${badgeClassForState(
                            job.state
                          )}`}
                        >
                          {isPending && (
                            <Loader2
                              className="h-3 w-3 animate-spin"
                              aria-hidden="true"
                            />
                          )}
                          <span>{meta?.label ?? job.state}</span>
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatKoreanDate(job.created_at)}
                        </span>
                        {job.state === "failed" && job.error?.message && (
                          <span className="truncate text-danger">
                            {job.error.message}
                          </span>
                        )}
                      </div>
                    </div>

                    <ChevronRight
                      className="h-4 w-4 flex-none text-muted"
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
};
