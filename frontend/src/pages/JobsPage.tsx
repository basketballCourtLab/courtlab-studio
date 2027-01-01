import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronRight, Clock, Film, Loader2 } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { ClipUploader } from "../components/ClipUploader";
import { LOCALES, useLocale, useT } from "../i18n";
import { buildDemoUrl, buildJobUrl, navigate } from "../lib/router";
import { errorText, serverText } from "../lib/serverCopy";
import { JOB_STATE_META } from "../lib/sync";
import type { DemoSummary, Job, JobState, User } from "../types/api";
import { demoEventLabel } from "./PublicLandingPage";

export interface JobsPageProps {
  user: User;
  onLogout: () => void;
  onUnauthenticated: () => void;
}

const POLL_INTERVAL_MS = 2000;

/** What went wrong, not a sentence, so the message follows a language switch. */
type LoadError = { kind: "api"; code: string; message: string } | { kind: "network" };

function formatDate(iso: string, bcp47: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(bcp47, {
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
  const t = useT();
  const locale = useLocale();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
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
          setError({ kind: "api", code: err.code, message: err.message });
        } else {
          setError({ kind: "network" });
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

  const errorMessage =
    error &&
    (error.kind === "network"
      ? t.jobs.networkError
      : errorText(error.code, error.message, locale) || t.jobs.loadError);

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
              {t.landing.demoTitle}
            </h2>
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
              {demos.map((demo) => (
                <button
                  key={demo.id}
                  type="button"
                  onClick={() => navigate(buildDemoUrl(demo.id))}
                  aria-label={t.jobs.openDemoAria(demo.matchup, demoEventLabel(demo, locale))}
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
              <h1 className="subheading text-base text-ink">{t.jobs.recentTitle}</h1>
              <span className="tabular-nums text-xs text-muted">
                {t.jobs.count(jobs.length)}
              </span>
            </div>
            {hasPending && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-action" aria-hidden="true" />
                <span>{t.jobs.polling}</span>
              </span>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{t.jobs.loading}</span>
            </div>
          ) : jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded border border-dashed border-rule bg-ground px-4 py-12 text-center">
              <Film className="h-7 w-7 text-muted" aria-hidden="true" />
              <p className="text-sm font-medium text-ink">{t.jobs.emptyTitle}</p>
              <p className="text-xs text-muted">
                {t.jobs.emptyDesc}
              </p>
            </div>
          ) : (
            <div className="group-box">
              {jobs.map((job) => {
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
                          {serverText(job.title, locale)}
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
                          <span>{t.jobState[job.state] ?? job.state}</span>
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatDate(job.created_at, LOCALES[locale].bcp47)}
                        </span>
                        {job.state === "failed" && job.error?.message && (
                          <span className="truncate text-danger">
                            {errorText(job.error.code, job.error.message, locale)}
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
