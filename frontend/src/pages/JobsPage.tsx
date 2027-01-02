import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronRight, Clock, Film, Loader2, LogIn, RotateCcw } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { ClipUploader } from "../components/ClipUploader";
import { LoginDialog } from "../components/LoginCard";
import { QuarterUploaderSection } from "../components/QuarterUploaderSection";
import { LOCALES, useLocale, useT } from "../i18n";
import { isJobOrResultSynthetic } from "../lib/coachMetrics";
import { BADGE, formatPct, REVIEW_STATUS_CLASS, WARN_BADGE } from "../lib/jobBadges";
import { buildAnalysisUrl, buildJobUrl, buildQuarterUrl, navigate } from "../lib/router";
import { demoEventLabel, errorText, serverText } from "../lib/serverCopy";
import { formatMs, JOB_STATE_META } from "../lib/sync";
import type {
  CapabilitiesResponse,
  DemoSummary,
  Job,
  JobState,
  User,
} from "../types/api";

export interface JobsPageProps {
  /** Null shows the signed-out workspace: public examples and a login card. */
  user: User | null;
  /** Where the header's game link goes: the scene in progress, if any. */
  gameReturnHref?: string;
  onLoggedIn?: (user: User) => void;
  onLogout: () => void;
  onUnauthenticated: () => void;
}

const POLL_INTERVAL_MS = 2000;

/** What went wrong, not a sentence, so the message follows a language switch. */
type LoadError = { kind: "api"; code: string; message: string } | { kind: "network" };

function toLoadError(err: unknown): LoadError {
  return err instanceof ApiClientError
    ? { kind: "api", code: err.code, message: err.message }
    : { kind: "network" };
}

const isUnauthenticated = (err: unknown): boolean =>
  err instanceof ApiClientError && err.status === 401;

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

function WorkerStatus({ capabilities }: { capabilities: CapabilitiesResponse | null }) {
  const t = useT();
  if (!capabilities) return null;
  if (capabilities.worker_mode !== "mock") {
    return (
      <p data-testid="worker-status">
        <span className={`${BADGE} border-rule bg-selected text-ink`}>{t.jobs.commandBadge}</span>
      </p>
    );
  }
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink"
      data-testid="worker-status"
    >
      <span className={WARN_BADGE}>{t.jobs.mockBadge}</span>
      <span className="min-w-0 sm:flex-1">{t.jobs.mockNotice}</span>
    </div>
  );
}

interface JobRowProps {
  job: Job;
  retrying: boolean;
  retryError: string | null;
  onRetry: () => void;
}

function JobRow({ job, retrying, retryError, onRetry }: JobRowProps) {
  const t = useT();
  const locale = useLocale();
  const isPending = job.state === "queued" || job.state === "processing";
  const title = serverText(job.title, locale);
  const labels = [job.game_label, job.team_label, job.quarter_label].filter(Boolean);
  const coverage = [
    job.analysis_coverage_pct != null && t.jobs.processed(formatPct(job.analysis_coverage_pct)),
    job.valid_10player_coverage_pct != null &&
      t.jobs.validTen(formatPct(job.valid_10player_coverage_pct)),
  ].filter(Boolean);

  return (
    <div className="flex items-center" data-testid="job-row">
      <button
        type="button"
        onClick={() => navigate(buildJobUrl(job.id))}
        className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-selected/60 focus-visible:-outline-offset-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-full truncate text-sm font-semibold text-ink">{title}</span>
            <span className={`${BADGE} ${badgeClassForState(job.state)}`}>
              {isPending && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
              <span>{t.jobState[job.state] ?? job.state}</span>
            </span>
            {job.result_available && job.review_status && (
              <span className={`${BADGE} ${REVIEW_STATUS_CLASS[job.review_status]}`}>
                {t.reviewStatus[job.review_status]}
              </span>
            )}
            {isJobOrResultSynthetic(job) && (
              <span className={WARN_BADGE}>{t.jobs.syntheticBadge}</span>
            )}
          </div>

          {labels.length > 0 && (
            <p className="mt-1 text-xs text-ink [overflow-wrap:anywhere]">{labels.join(" · ")}</p>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {formatDate(job.created_at, LOCALES[locale].bcp47)}
            </span>
            {job.duration_ms != null && (
              <span className="tabular-nums">
                {t.jobs.durationLabel} {formatMs(job.duration_ms)}
              </span>
            )}
            {job.result_available && coverage.length > 0 && (
              <span className="tabular-nums">{coverage.join(" · ")}</span>
            )}
          </div>

          {job.state === "failed" && job.error?.message && (
            <p className="mt-1 text-xs text-danger">
              {errorText(job.error.code, job.error.message, locale)}
            </p>
          )}
          {retryError && (
            <p role="alert" className="mt-1 text-xs font-medium text-danger">
              {retryError}
            </p>
          )}
        </div>

        <ChevronRight className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
      </button>

      {/* Beside the row's button, not inside it, so a retry never opens the job. */}
      {job.state === "failed" && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRetry();
          }}
          disabled={retrying}
          aria-label={t.jobs.retryAria(title)}
          className="btn mr-3 flex-none max-sm:px-2 max-sm:text-xs"
          data-testid="job-retry"
        >
          {retrying ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{retrying ? t.jobs.retrying : t.landing.retry}</span>
        </button>
      )}
    </div>
  );
}

export const JobsPage: React.FC<JobsPageProps> = ({
  user,
  gameReturnHref = "/play",
  onLoggedIn,
  onLogout,
  onUnauthenticated,
}) => {
  const t = useT();
  const locale = useLocale();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<{ jobId: string; error: LoadError } | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  /** Null while loading. */
  const [demos, setDemos] = useState<DemoSummary[] | "failed" | null>(null);
  const [demoAttempt, setDemoAttempt] = useState(0);
  const [loginOpen, setLoginOpen] = useState(false);
  const userId = user?.id ?? null;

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
        if (isUnauthenticated(err)) {
          onUnauthenticated();
          return;
        }
        setError(toLoadError(err));
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [onUnauthenticated]
  );

  useEffect(() => {
    setJobs([]);
    setError(null);
    setRetryError(null);
    if (userId !== null) void fetchJobs(false);
  }, [userId, fetchJobs]);

  // Optional extra: without an answer the page just shows no worker status.
  useEffect(() => {
    let cancelled = false;
    api.capabilities().then(
      (value) => {
        if (!cancelled) setCapabilities(value);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setDemos(null);
    api.listDemos().then(
      (items) => {
        if (!cancelled) setDemos(items);
      },
      () => {
        if (!cancelled) setDemos("failed");
      }
    );
    return () => {
      cancelled = true;
    };
  }, [demoAttempt]);

  const handleRetry = async (jobId: string) => {
    setRetryingId(jobId);
    setRetryError(null);
    try {
      const updated = await api.retryJob(jobId);
      setJobs((prev) => prev.map((job) => (job.id === jobId ? updated : job)));
    } catch (err) {
      if (isUnauthenticated(err)) {
        onUnauthenticated();
        return;
      }
      setRetryError({ jobId, error: toLoadError(err) });
    } finally {
      setRetryingId(null);
    }
    // Also after a refusal: the job may have moved on since the list was loaded.
    await fetchJobs(true);
  };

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

  const describeRetryError = ({ error: err }: { error: LoadError }): string =>
    err.kind === "network"
      ? t.jobs.retryNetworkError
      : errorText(err.code, err.message, locale);

  const errorMessage =
    error &&
    (error.kind === "network"
      ? t.jobs.networkError
      : errorText(error.code, error.message, locale) || t.jobs.loadError);

  const demoButtons = Array.isArray(demos) && demos.length > 0 && (
    <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
      {demos.map((demo) => (
        <button
          key={demo.id}
          type="button"
          onClick={() => navigate(buildAnalysisUrl(demo.id))}
          aria-label={t.jobs.openDemoAria(demo.matchup, demoEventLabel(demo, locale))}
          className="btn !min-h-[44px] min-w-0 !px-2 text-xs !whitespace-normal"
          data-testid="example-analysis"
        >
          {demo.matchup}
        </button>
      ))}
    </div>
  );

  const signedOutSections = (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <section
        aria-labelledby="example-title"
        className="space-y-3 rounded border border-rule bg-surface p-4 sm:p-5"
      >
        <h2 id="example-title" className="subheading text-base text-ink">
          {t.jobs.exampleTitle}
        </h2>
        <p className="text-sm text-muted">{t.jobs.exampleDesc}</p>
        {demos === null && <p className="text-sm text-muted">{t.jobs.exampleLoading}</p>}
        {demos === "failed" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
            <span>{t.landing.loadError}</span>
            <button type="button" className="btn" onClick={() => setDemoAttempt((n) => n + 1)}>
              {t.landing.retry}
            </button>
          </div>
        )}
        {Array.isArray(demos) && demos.length === 0 && (
          <p className="text-sm text-muted">{t.landing.emptyDemos}</p>
        )}
        {demoButtons}
      </section>

      <section
        aria-labelledby="private-title"
        className="space-y-3 rounded border border-rule bg-surface p-4 sm:p-5"
      >
        <h2 id="private-title" className="subheading text-base text-ink">
          {t.jobs.privateTitle}
        </h2>
        <p className="text-sm text-muted">{t.jobs.privateDesc}</p>
        <button
          type="button"
          className="btn btn-primary max-sm:w-full"
          onClick={() => setLoginOpen(true)}
          data-testid="workspace-login"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{t.header.login}</span>
        </button>
      </section>
    </div>
  );

  return (
    <AppShell
      height="auto"
      variant="surface"
      mobileNav={false}
      topNav={
        <AppHeader
          user={user}
          onLogout={onLogout}
          onLoginClick={() => setLoginOpen(true)}
          secondaryAction={{
            label: t.header.whatIfGame,
            href: gameReturnHref,
            testId: "nav-what-if-game",
          }}
        />
      }
    >
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <div>
          <h1 className="heading text-2xl text-ink">{t.jobs.workspaceTitle}</h1>
          <p className="mt-1 text-sm text-muted">{t.jobs.workspaceDesc}</p>
        </div>

        <WorkerStatus capabilities={capabilities} />

        {!user && signedOutSections}

        {user && (
          <>
            <ClipUploader onUploaded={(job) => navigate(buildJobUrl(job.id))} />

            {demoButtons && (
              <section
                aria-labelledby="demo-strip-title"
                className="flex flex-col gap-2 rounded border border-rule bg-surface px-4 py-3 lg:flex-row lg:items-center lg:gap-4"
              >
                <h2 id="demo-strip-title" className="subheading flex-none text-sm text-ink">
                  {t.jobs.exampleStripTitle}
                </h2>
                {demoButtons}
              </section>
            )}

            <section className="rounded border border-rule bg-surface p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="subheading text-base text-ink">{t.jobs.recentTitle}</h2>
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
                  {jobs.map((job) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      retrying={retryingId === job.id}
                      retryError={
                        retryError?.jobId === job.id ? describeRetryError(retryError) : null
                      }
                      onRetry={() => void handleRetry(job.id)}
                    />
                  ))}
                </div>
              )}
            </section>

            <div className="border-t border-rule pt-6">
              <QuarterUploaderSection
                capabilities={capabilities}
                onOpenQuarterJob={(id) => navigate(buildQuarterUrl(id))}
                onUnauthenticated={onUnauthenticated}
              />
            </div>
          </>
        )}
      </div>

      {!user && (
        <LoginDialog
          isOpen={loginOpen}
          onClose={() => setLoginOpen(false)}
          onLoggedIn={(loggedInUser) => {
            setLoginOpen(false);
            onLoggedIn?.(loggedInUser);
          }}
        />
      )}
    </AppShell>
  );
};
