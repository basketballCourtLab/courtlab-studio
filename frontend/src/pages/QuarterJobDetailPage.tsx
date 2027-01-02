import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2, RotateCcw, Users } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { QuarterStage, type QuarterStageHandle } from "../components/QuarterStage";
import { useLocale, useT } from "../i18n";
import { BADGE, formatPct, QUARTER_STATE_CLASS, WARN_BADGE } from "../lib/jobBadges";
import {
  chunkFrameAt,
  currentChunk,
  findChunkAt,
  isChunkCompleted,
  isChunkPending,
  QUARTER_POLL_MS,
  shouldPollManifest,
  trustedFrameMetrics,
  type CachedChunk,
} from "../lib/quarter";
import { buildCoachWorkspaceUrl, buildQuarterUrl, navigate } from "../lib/router";
import { errorText, serverText } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import type {
  QuarterChunkSummary,
  QuarterJob,
  QuarterJobManifest,
  StageTimings,
  User,
} from "../types/api";

export interface QuarterJobDetailPageProps {
  quarterJobId: string;
  initialTMs: number | null;
  user: User;
  /** Where the header's game link goes: the scene in progress, if any. */
  gameReturnHref?: string;
  onLogout: () => void;
  onUnauthenticated: () => void;
}

/** Dragging across chunks loads only the one it stops on. */
const CHUNK_LOAD_DELAY_MS = 150;

const TIMING_STAGES: (keyof StageTimings)[] = [
  "upload_ms",
  "queue_ms",
  "decode_ms",
  "inference_ms",
  "calibration_ms",
  "review_ms",
  "publication_ms",
];

/** What went wrong, not a sentence, so the message follows a language switch. */
type RequestError = { kind: "api"; status: number; code: string; message: string } | { kind: "network" };

function toRequestError(err: unknown): RequestError {
  return err instanceof ApiClientError
    ? { kind: "api", status: err.status, code: err.code, message: err.message }
    : { kind: "network" };
}

function CoverageBar({ label, pct, testId }: { label: string; pct: number; testId: string }) {
  return (
    <div data-testid={testId}>
      <div className="mb-1 flex justify-between gap-2 text-sm text-ink">
        <span>{label}</span>
        <span className="font-semibold tabular-nums">{formatPct(pct)}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 overflow-hidden rounded-full bg-selected"
      >
        <div className="h-full bg-action" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function CoverageSummary({ job, chunks }: QuarterJobManifest) {
  const t = useT();
  const count = (test: (chunk: QuarterChunkSummary) => boolean) => chunks.filter(test).length;
  const counts = [
    [t.quarter.countCompleted, count((c) => c.state === "ready")],
    [t.quarter.countReview, count((c) => c.state === "review_required")],
    [t.quarter.countFailed, count((c) => c.state === "failed")],
    [t.quarter.countPending, count((c) => isChunkPending(c.state))],
  ] as const;

  return (
    <section
      aria-labelledby="quarter-summary-title"
      className="space-y-4 rounded border border-rule bg-surface p-4"
    >
      <h2 id="quarter-summary-title" className="subheading text-base text-ink">
        {t.quarter.summaryTitle}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <CoverageBar
          label={t.quarter.processed}
          pct={job.processed_coverage_pct}
          testId="coverage-processed"
        />
        <CoverageBar
          label={t.quarter.validTen}
          pct={job.valid_10player_coverage_pct}
          testId="coverage-valid"
        />
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {counts.map(([label, value]) => (
          <div key={label} className="rounded bg-ground px-3 py-2">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {job.timings && (
        <div>
          <h3 className="subheading text-sm text-ink">{t.quarter.timingsTitle}</h3>
          <dl
            className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted"
            data-testid="quarter-timings"
          >
            {TIMING_STAGES.map((stage) => {
              const ms = job.timings?.[stage];
              return (
                <div key={stage} className="flex gap-1.5">
                  <dt>{t.quarter.timing[stage]}</dt>
                  <dd className="font-medium tabular-nums text-ink">
                    {ms == null ? "–" : ms < 1000 ? `${ms} ms` : t.time.seconds((ms / 1000).toFixed(1))}
                  </dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-1 text-xs text-muted">{t.quarter.timingsHint}</p>
        </div>
      )}
    </section>
  );
}

interface ChunkListProps {
  chunks: QuarterChunkSummary[];
  activeIndex: number | null;
  retryingIndex: number | null;
  retryError: { index: number; error: RequestError } | null;
  onOpen: (chunk: QuarterChunkSummary) => void;
  onRetry: (chunk: QuarterChunkSummary) => void;
}

/** Memoized: the page renders on every frame of playback. */
const ChunkList = React.memo(function ChunkList({
  chunks,
  activeIndex,
  retryingIndex,
  retryError,
  onOpen,
  onRetry,
}: ChunkListProps) {
  const t = useT();
  const locale = useLocale();
  return (
    <section
      aria-labelledby="quarter-chunks-title"
      className="rounded border border-rule bg-surface p-4"
    >
      <h2 id="quarter-chunks-title" className="subheading mb-3 text-base text-ink">
        {t.quarter.chunksTitle}
      </h2>
      {chunks.length === 0 && <p className="text-sm text-muted">{t.quarter.noChunks}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {chunks.map((chunk) => {
          const index = chunk.chunk_index;
          const body = (
            <>
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold tabular-nums text-ink">
                  {t.quarter.chunkLabel(index + 1)}
                </span>
                <span className={`${BADGE} ${QUARTER_STATE_CLASS[chunk.state]}`}>
                  {chunk.state === "processing" && (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  )}
                  {t.quarter.state[chunk.state]}
                </span>
              </span>
              <span className="mt-1 block text-sm tabular-nums text-ink">
                {formatMs(chunk.canonical_start_ms)} – {formatMs(chunk.canonical_end_ms)}
              </span>
              <span className="mt-1 block text-xs tabular-nums text-muted">
                {t.quarter.frames(chunk.processed_frames, chunk.valid_10player_frames)}
              </span>
              {chunk.roster_reset_reason && (
                <span className="mt-1 flex items-center gap-1 text-xs text-muted">
                  <Users className="h-3 w-3 flex-none" aria-hidden="true" />
                  {t.quarter.reset[chunk.roster_reset_reason]}
                </span>
              )}
            </>
          );
          return (
            <li
              key={index}
              className={`min-w-0 rounded border ${
                index === activeIndex ? "border-action bg-selected" : "border-rule"
              }`}
              data-testid="quarter-chunk"
              data-state={chunk.state}
            >
              {isChunkCompleted(chunk.state) ? (
                <button
                  type="button"
                  onClick={() => onOpen(chunk)}
                  aria-current={index === activeIndex || undefined}
                  title={t.quarter.openChunk(index + 1, formatMs(chunk.canonical_start_ms))}
                  className="block w-full rounded p-3 text-left hover:bg-selected/60"
                >
                  {body}
                </button>
              ) : (
                <div className="p-3">{body}</div>
              )}
              {chunk.state === "failed" && (
                <div className="space-y-2 px-3 pb-3">
                  {chunk.error && (
                    <p className="text-xs text-danger">
                      {errorText(chunk.error.code, chunk.error.message, locale)}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn w-full text-sm"
                    onClick={() => onRetry(chunk)}
                    disabled={retryingIndex !== null}
                    data-testid="quarter-chunk-retry"
                  >
                    {retryingIndex === index ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{t.quarter.retryChunk}</span>
                  </button>
                </div>
              )}
              {retryError?.index === index && (
                <p role="alert" className="px-3 pb-3 text-xs font-medium text-danger">
                  {retryError.error.kind === "api"
                    ? errorText(retryError.error.code, retryError.error.message, locale)
                    : t.quarter.retryError}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
});

function WarningBanners({ job }: { job: QuarterJob }) {
  const t = useT();
  const locale = useLocale();
  const isSynthetic = job.is_synthetic !== false || !job.real_inference_enabled;
  const warning = serverText(job.partial_aggregation_warning, locale);
  return (
    <div data-testid="quarter-warning">
      <Banner
        status="warning"
        title={isSynthetic ? t.quarter.syntheticTitle : t.quarter.partialTitle}
        description={isSynthetic ? `${t.quarter.inferenceOff} ${warning}` : warning}
      />
    </div>
  );
}

export const QuarterJobDetailPage: React.FC<QuarterJobDetailPageProps> = ({
  quarterJobId,
  initialTMs,
  user,
  gameReturnHref = "/play",
  onLogout,
  onUnauthenticated,
}) => {
  const t = useT();
  const locale = useLocale();
  const [manifest, setManifest] = useState<QuarterJobManifest | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [cache, setCache] = useState<ReadonlyMap<number, CachedChunk>>(new Map());
  /** The chunk version that could not be loaded. */
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [retryingIndex, setRetryingIndex] = useState<number | null>(null);
  const [retryError, setRetryError] = useState<ChunkListProps["retryError"]>(null);
  const [positionMs, setPositionMs] = useState(initialTMs ?? 0);
  const stageRef = useRef<QuarterStageHandle | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Only the newest request may answer, so a slow poll cannot undo a retry. */
  const requestRef = useRef(0);
  const loadManifest = useCallback(async () => {
    const request = ++requestRef.current;
    const isStale = () => !mountedRef.current || request !== requestRef.current;
    try {
      const data = await api.getQuarterManifest(quarterJobId);
      if (isStale()) return;
      setManifest(data);
      setError(null);
    } catch (err) {
      if (isStale()) return;
      const failure = toRequestError(err);
      if (failure.kind === "api" && failure.status === 401) onUnauthenticated();
      else setError(failure);
    }
  }, [quarterJobId, onUnauthenticated]);

  useEffect(() => void loadManifest(), [loadManifest]);

  const polling = manifest !== null && shouldPollManifest(manifest);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => void loadManifest(), QUARTER_POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, loadManifest]);

  const job = manifest?.job ?? null;
  const chunks = useMemo(() => manifest?.chunks ?? [], [manifest]);
  const durationMs = job?.duration_ms ?? chunks[chunks.length - 1]?.canonical_end_ms ?? 0;
  // An address can ask for a time past the end.
  const currentMs = Math.min(positionMs, durationMs);

  const summary = findChunkAt(chunks, currentMs);
  const chunk = currentChunk(cache, summary);
  const frame = chunkFrameAt(chunk, currentMs);

  // Load the chunk under the playhead, and no other.
  const wanted = summary && isChunkCompleted(summary.state) && !chunk ? summary : null;
  const wantedIndex = wanted?.chunk_index ?? null;
  const wantedStartMs = wanted?.canonical_start_ms ?? 0;
  const wantedVersion = wanted?.updated_at ?? "";
  const wantedKey = `${wantedIndex}@${wantedVersion}`;
  const chunkFailed = wantedIndex !== null && chunkError === wantedKey;
  useEffect(() => {
    if (wantedIndex === null || chunkFailed) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const page = await api.getQuarterChunks(quarterJobId, { tMs: wantedStartMs });
        if (cancelled) return;
        const loaded = page.items.find((item) => item.chunk_index === wantedIndex);
        if (!loaded) {
          setChunkError(wantedKey);
          return;
        }
        setCache((prev) =>
          new Map(prev).set(wantedIndex, { ...loaded, updated_at: wantedVersion })
        );
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.status === 401) onUnauthenticated();
        else setChunkError(wantedKey);
      }
    }, CHUNK_LOAD_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    quarterJobId,
    wantedIndex,
    wantedStartMs,
    wantedVersion,
    wantedKey,
    chunkFailed,
    onUnauthenticated,
  ]);

  const handleOpenChunk = useCallback(
    (target: QuarterChunkSummary) => {
      stageRef.current?.seek(target.canonical_start_ms);
      setChunkError(null);
      navigate(buildQuarterUrl(quarterJobId, target.canonical_start_ms), { replace: true });
    },
    [quarterJobId]
  );

  const handleRetryChunk = useCallback(
    async (target: QuarterChunkSummary) => {
      const index = target.chunk_index;
      setRetryingIndex(index);
      setRetryError(null);
      try {
        await api.retryQuarterChunk(quarterJobId, index);
      } catch (err) {
        if (!mountedRef.current) return;
        if (err instanceof ApiClientError && err.status === 401) {
          onUnauthenticated();
          return;
        }
        setRetryError({ index, error: toRequestError(err) });
      }
      // Also after a refusal: the chunk may have moved on since the manifest was loaded.
      await loadManifest();
      if (mountedRef.current) setRetryingIndex(null);
    },
    [quarterJobId, loadManifest, onUnauthenticated]
  );

  const emptyMessage = (() => {
    if (!summary) return t.quarter.noChunks;
    if (isChunkPending(summary.state)) return t.quarter.chunkPending;
    if (summary.state === "failed") return t.quarter.chunkFailed;
    if (chunk) return t.stage.noObservation;
    if (chunkFailed) {
      return (
        <span className="flex flex-wrap items-center justify-center gap-2">
          {t.quarter.chunkLoadError}
          <button
            type="button"
            className="min-h-11 px-2 font-semibold underline"
            onClick={() => setChunkError(null)}
          >
            {t.landing.retry}
          </button>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t.quarter.chunkLoading}
      </span>
    );
  })();

  const metrics = trustedFrameMetrics(chunk, frame);
  const metricsWithheld =
    chunk?.state === "review_required" || (frame !== null && metrics === null);
  const metricRows = [
    [t.metrics.attackWidth, metrics?.attack_width_m],
    [t.metrics.defenseWidth, metrics?.defense_width_m],
    [t.metrics.meanSpace, metrics?.attack_mean_nearest_defender_m],
  ] as const;

  const backButton = (
    <button
      type="button"
      onClick={() => navigate(buildCoachWorkspaceUrl())}
      className="btn btn-primary mt-5"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>{t.jobDetail.backToJobs}</span>
    </button>
  );

  const renderFailure = (failure: RequestError) => {
    if (failure.kind === "api" && failure.code === "feature_disabled") {
      return (
        <div className="mx-auto max-w-2xl" data-testid="quarter-feature-disabled">
          <Banner
            status="warning"
            title={t.quarter.disabledTitle}
            description={t.quarter.disabledReason}
          />
          {backButton}
        </div>
      );
    }
    const notFound = failure.kind === "api" && failure.status === 404;
    return (
      <section
        className="mx-auto max-w-lg rounded border border-rule bg-surface p-6 text-center"
        data-testid={notFound ? "quarter-not-found" : "quarter-error"}
      >
        <AlertCircle className="mx-auto h-8 w-8 text-muted" aria-hidden="true" />
        <h1 className="heading mt-3 text-lg text-ink">
          {notFound ? t.jobDetail.notFoundTitle : t.quarter.loadErrorTitle}
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          {notFound
            ? t.jobDetail.notFoundDesc
            : failure.kind === "api"
              ? errorText(failure.code, failure.message, locale)
              : t.jobDetail.loadJobNetwork}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {!notFound && (
            <button type="button" className="btn mt-5" onClick={() => void loadManifest()}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>{t.landing.retry}</span>
            </button>
          )}
          {backButton}
        </div>
      </section>
    );
  };

  // A poll that fails for a passing reason keeps the page; a lost or disabled job does not.
  const isGone = error?.kind === "api" && (error.status === 403 || error.status === 404);

  return (
    <AppShell
      height="auto"
      variant="surface"
      mobileNav={false}
      topNav={
        <AppHeader
          user={user}
          backToJobs
          title={job?.title}
          secondaryAction={{
            label: t.header.whatIfGame,
            href: gameReturnHref,
            testId: "nav-what-if-game",
          }}
          onLogout={onLogout}
        />
      }
    >
      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {error && (isGone || !manifest) ? (
          renderFailure(error)
        ) : !manifest || !job ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
            <Loader2 className="h-5 w-5 animate-spin text-action" aria-hidden="true" />
            <span>{t.quarter.loading}</span>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="heading min-w-0 text-lg text-ink [overflow-wrap:anywhere]">
                  {job.title}
                </h1>
                <span
                  className={`${BADGE} ${QUARTER_STATE_CLASS[job.state]}`}
                  data-testid="quarter-state"
                >
                  {t.quarter.state[job.state]}
                </span>
                {(job.is_synthetic !== false || !job.real_inference_enabled) && (
                  <span className={WARN_BADGE}>{t.quarter.syntheticBadge}</span>
                )}
              </div>
              <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
                {[
                  job.game_label,
                  job.team_label,
                  job.quarter_label,
                  durationMs > 0 && `${t.jobs.durationLabel} ${formatMs(durationMs)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>

            <WarningBanners job={job} />

            {job.error && (
              <p role="alert" className="text-sm text-danger">
                {errorText(job.error.code, job.error.message, locale)}
              </p>
            )}
            {error && (
              <p role="status" className="text-sm text-warn">
                {t.quarter.refreshError}
              </p>
            )}

            <CoverageSummary job={job} chunks={chunks} />

            {durationMs > 0 && (
              <section
                aria-labelledby="quarter-stage-title"
                className="space-y-4 rounded border border-rule bg-surface p-3 sm:p-4"
              >
                <h2 id="quarter-stage-title" className="subheading text-base text-ink">
                  {t.quarter.stageTitle}
                </h2>
                <QuarterStage
                  ref={stageRef}
                  playbackUrl={job.playback_url ?? null}
                  durationMs={durationMs}
                  currentMs={currentMs}
                  frame={frame}
                  players={chunk?.players ?? []}
                  emptyMessage={emptyMessage}
                  onTimeChange={setPositionMs}
                />

                <dl className="grid gap-2 sm:grid-cols-3" data-testid="quarter-metrics">
                  {metricRows.map(([label, value]) => (
                    <div key={label} className="rounded bg-ground px-3 py-2">
                      <dt className="text-xs text-muted">{label}</dt>
                      <dd className="font-semibold tabular-nums text-ink">
                        {value == null ? "–" : `${value.toFixed(1)} m`}
                      </dd>
                    </div>
                  ))}
                </dl>
                {metricsWithheld && (
                  <p className="text-xs text-muted">{t.quarter.metricsWithheld}</p>
                )}

                {chunk && (
                  <div className="space-y-2" data-testid="quarter-chunk-meta">
                    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted">
                      <span className="font-semibold text-ink">
                        {t.quarter.chunkLabel(chunk.chunk_index + 1)}
                      </span>
                      <span>
                        {t.quarter.range} {formatMs(chunk.canonical_start_ms)} –{" "}
                        {formatMs(chunk.canonical_end_ms)}
                      </span>
                      <span>{t.quarter.dedup(chunk.deduplicated_overlap_frames ?? 0)}</span>
                    </p>
                    {chunk.roster_review_required !== false && (
                      <div
                        role="note"
                        className="rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink"
                        data-testid="roster-notice"
                      >
                        <p className="font-semibold">
                          {t.quarter.rosterNotice[chunk.roster_reset_reason ?? "unknown"]}
                        </p>
                        <p className="text-xs">{t.quarter.rosterDetail}</p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            <ChunkList
              chunks={chunks}
              activeIndex={summary?.chunk_index ?? null}
              retryingIndex={retryingIndex}
              retryError={retryError}
              onOpen={handleOpenChunk}
              onRetry={handleRetryChunk}
            />
          </div>
        )}
      </div>
    </AppShell>
  );
};
