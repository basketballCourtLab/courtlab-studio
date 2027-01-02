import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2, RotateCcw } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { MetricsAndReviewPanel } from "../components/MetricsAndReviewPanel";
import { MomentComparisonPanel } from "../components/MomentComparisonPanel";
import { NotesPanel } from "../components/NotesPanel";
import { ReviewWorkflowPanel } from "../components/ReviewWorkflowPanel";
import { SyncStage } from "../components/SyncStage";
import { TimelineEventBrowser } from "../components/TimelineEventBrowser";
import { WhatIfComparisonStrip } from "../components/WhatIfComparisonStrip";
import { useLocale, useT } from "../i18n";
import { isJobOrResultSynthetic, scenePlayers, type PinnedMoment } from "../lib/coachMetrics";
import { BADGE, formatPct, REVIEW_STATUS_CLASS, WARN_BADGE } from "../lib/jobBadges";
import { buildCoachWorkspaceUrl, buildJobUrl, navigate } from "../lib/router";
import { errorText, serverText } from "../lib/serverCopy";
import { findSceneAtTime, formatMs, resolveFrameAtTime } from "../lib/sync";
import {
  ANCHOR_TOLERANCE_MS,
  WHAT_IF_MS,
  buildComparison,
  findDecisionScene,
  getWhatIf,
  type WhatIfMode,
} from "../lib/whatif";
import type {
  Job,
  Note,
  Result,
  Scene,
  SceneReviewRecord,
  User,
} from "../types/api";

export interface JobDetailPageProps {
  jobId: string;
  initialSceneId: string | null;
  initialTMs: number | null;
  /** Where the header's game link goes: the scene in progress, if any. */
  gameReturnHref?: string;
  user: User;
  onLogout: () => void;
  onUnauthenticated: () => void;
}

const POLL_INTERVAL_MS = 2000;

/** What went wrong, not a sentence, so the message follows a language switch. */
type LoadError =
  | { kind: "jobHttp"; status: number; code: string; message: string }
  | { kind: "jobNetwork" }
  | { kind: "resultApi"; code: string; message: string }
  | { kind: "resultNetwork" };

/** Narrower than the Space/arrow guard: mode buttons keep focus after a click. */
const TEXT_ENTRY_SELECTOR =
  'input:not([type="range"]), textarea, select, [contenteditable]';

const MODE_KEYS: Partial<Record<string, WhatIfMode>> = {
  "1": "actual",
  "2": "pass",
  "3": "drive",
  "4": "shot",
};

export const JobDetailPage: React.FC<JobDetailPageProps> = ({
  jobId,
  initialSceneId,
  initialTMs,
  gameReturnHref = "/play",
  user,
  onLogout,
  onUnauthenticated,
}) => {
  const t = useT();
  const locale = useLocale();
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [reviews, setReviews] = useState<SceneReviewRecord[]>([]);
  const [momentA, setMomentA] = useState<PinnedMoment | null>(null);
  const [momentB, setMomentB] = useState<PinnedMoment | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<
    { code: string; message: string } | "network" | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);

  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1>(1);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [mode, setMode] = useState<WhatIfMode>("actual");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ tMs: number; nonce: number } | null>(
    null
  );

  // Refs keep handleTimeChange stable, so the playback loop does not restart on every seek.
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const seekRequestRef = useRef(seekRequest);
  seekRequestRef.current = seekRequest;

  const seekTo = useCallback((tMs: number) => {
    setCurrentMs(tMs);
    setSeekRequest({ tMs, nonce: Date.now() });
  }, []);

  /** Answers that arrive after the page moved to another job are dropped. */
  const jobIdRef = useRef(jobId);
  jobIdRef.current = jobId;

  const initializedResultJobIdRef = useRef<string | null>(null);

  const loadJob = useCallback(async (): Promise<Job | null> => {
    try {
      const data = await api.getJob(jobId);
      if (jobIdRef.current !== jobId) return null;
      setJob(data);
      setNotFound(false);
      setError(null);
      return data;
    } catch (err) {
      if (jobIdRef.current !== jobId) return null;
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          onUnauthenticated();
          return null;
        }
        if (err.status === 404) {
          setNotFound(true);
          setJob(null);
          return null;
        }
        setError({
          kind: "jobHttp",
          status: err.status,
          code: err.code,
          message: err.message,
        });
      } else {
        setError({ kind: "jobNetwork" });
      }
      return null;
    }
  }, [jobId, onUnauthenticated]);

  // Initial load when jobId changes
  useEffect(() => {
    let cancelled = false;
    initializedResultJobIdRef.current = null;
    setLoading(true);
    setJob(null);
    setResult(null);
    setNotes([]);
    setReviews([]);
    setMomentA(null);
    setMomentB(null);
    setRetrying(false);
    setRetryError(null);
    setNotFound(false);
    setError(null);
    setPlaying(false);
    setActiveNoteId(null);
    setSelectedPlayerId(null);
    setMode("actual");

    void (async () => {
      await loadJob();
      if (!cancelled) {
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [jobId, loadJob]);

  // Poll while queued or processing
  const isPending = job?.state === "queued" || job?.state === "processing";
  useEffect(() => {
    if (!isPending) return;
    const timer = window.setInterval(() => {
      void loadJob();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isPending, loadJob]);

  // Load result, notes and reviews once result_available is true
  useEffect(() => {
    if (!job?.result_available) return;
    if (initializedResultJobIdRef.current === job.id) return;

    let cancelled = false;
    void (async () => {
      try {
        const [resData, noteItems, reviewItems] = await Promise.all([
          api.getJobResult(job.id),
          api.listNotes(job.id),
          api.listReviews(job.id),
        ]);
        if (cancelled) return;

        initializedResultJobIdRef.current = job.id;
        setResult(resData);
        setNotes(noteItems);
        setReviews(reviewItems);

        // Deep-link & initial selection
        let chosenScene: Scene | null = null;
        if (initialSceneId) {
          chosenScene = resData.scenes.find((s) => s.id === initialSceneId) ?? null;
        }
        if (!chosenScene && initialTMs !== null) {
          chosenScene = findSceneAtTime(resData.scenes, initialTMs);
        }
        if (!chosenScene && resData.scenes.length > 0) {
          chosenScene = resData.scenes[0];
        }

        setActiveSceneId(chosenScene?.id ?? null);

        if (initialTMs !== null) {
          const clamped = Math.max(
            0,
            Math.min(resData.clip.duration_ms, Math.round(initialTMs))
          );
          setCurrentMs(clamped);
          setSeekRequest({ tMs: clamped, nonce: Date.now() });
        } else {
          const startMs = chosenScene?.start_ms ?? 0;
          setCurrentMs(startMs);
          if (startMs > 0) {
            setSeekRequest({ tMs: startMs, nonce: Date.now() });
          }
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.status === 401) {
          onUnauthenticated();
          return;
        }
        if (err instanceof ApiClientError) {
          setError({ kind: "resultApi", code: err.code, message: err.message });
        } else {
          setError({ kind: "resultNetwork" });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [job?.id, job?.result_available, initialSceneId, initialTMs, onUnauthenticated]);

  const activeScene = useMemo(() => {
    if (!result || result.scenes.length === 0) return null;
    if (activeSceneId) {
      const found = result.scenes.find((s) => s.id === activeSceneId);
      if (found) return found;
    }
    return result.scenes[0] ?? null;
  }, [result, activeSceneId]);

  /** The stage draws `result.players`; a scene with its own players needs those instead. */
  const stageResult = useMemo(
    () =>
      result && activeScene?.scene_players?.length
        ? { ...result, players: scenePlayers(result, activeScene) }
        : result,
    [result, activeScene]
  );

  // Ids in a scene with its own players mean someone else in the next scene.
  const playerScope = activeScene?.scene_players?.length ? activeScene.id : null;
  useEffect(() => setSelectedPlayerId(null), [playerScope]);

  const activeMode: WhatIfMode =
    mode !== "actual" && result && getWhatIf(result, activeScene, mode) ? mode : "actual";

  /** Stored paths. Null for uploads without a prediction. */
  const comparison = useMemo(
    () =>
      result ? buildComparison(result, findDecisionScene(result, activeScene), null) : null,
    [result, activeScene]
  );

  const handleTimeChange = useCallback(
    (tMs: number, options?: { fromVideo?: boolean }) => {
      const maxMs = result?.clip.duration_ms ?? 0;
      // A paused video can report 7.999s for an 8.000s seek, which would flip back a scene.
      const seek = seekRequestRef.current;
      const settledMs =
        options?.fromVideo &&
        !playingRef.current &&
        seek &&
        Math.abs(tMs - seek.tMs) <= ANCHOR_TOLERANCE_MS
          ? seek.tMs
          : tMs;
      const clamped = Math.max(0, Math.min(maxMs, Math.round(settledMs)));
      setCurrentMs(clamped);

      if (!options?.fromVideo) {
        setSeekRequest({ tMs: clamped, nonce: Date.now() });
      }

      if (result && result.scenes.length > 0) {
        const matched = findSceneAtTime(result.scenes, clamped);
        if (matched) {
          setActiveSceneId(matched.id);
        }
      }
    },
    [result]
  );

  const handleTogglePlay = useCallback(() => {
    setPlaying((prev) => !prev);
  }, []);

  const handleToggleSpeed = useCallback(() => {
    setSpeed((prev) => (prev === 1 ? 0.5 : 1));
  }, []);

  const handleSelectMode = useCallback(
    (next: WhatIfMode) => {
      if (!result || !comparison) return;
      if (next === "actual") {
        setPlaying(false);
        setMode("actual");
        handleTimeChange(comparison.anchorMs + (comparison.actual ? WHAT_IF_MS : 0));
        return;
      }
      const target = findDecisionScene(result, activeScene);
      if (!target?.prediction || !getWhatIf(result, target, next)) return;
      setPlaying(false);
      setActiveSceneId(target.id);
      setMode(next);
      seekTo(target.prediction.anchor_ms);
    },
    [result, comparison, activeScene, handleTimeChange, seekTo]
  );

  const handleWatchFromStart = useCallback(() => {
    setMode("actual");
    handleTimeChange(0);
    setPlaying(true);
  }, [handleTimeChange]);

  const handleSelectScene = useCallback(
    (scene: Scene) => {
      setPlaying(false);
      setMode("actual");
      setActiveSceneId(scene.id);
      setActiveNoteId(null);
      setCurrentMs(scene.start_ms);
      setSeekRequest({ tMs: scene.start_ms, nonce: Date.now() });
      navigate(buildJobUrl(jobId, { sceneId: scene.id, tMs: scene.start_ms }), {
        replace: true,
      });
    },
    [jobId]
  );

  const handleSeekMoment = useCallback(
    (sceneId: string, tMs: number) => {
      setPlaying(false);
      setMode("actual");
      setActiveSceneId(sceneId);
      setActiveNoteId(null);
      seekTo(tMs);
      navigate(buildJobUrl(jobId, { sceneId, tMs }), { replace: true });
    },
    [jobId, seekTo]
  );

  /** Always the observed frame, whatever What-if mode is on. */
  const pinCurrentMoment = (): PinnedMoment | null => {
    if (!activeScene) return null;
    const { frame, hasObservation } = resolveFrameAtTime(activeScene, currentMs);
    return {
      sceneId: activeScene.id,
      sceneTitle: activeScene.title,
      tMs: currentMs,
      frame,
      hasObservation,
    };
  };

  const handleReviewSaved = useCallback(
    (record: SceneReviewRecord) => {
      if (record.job_id !== jobIdRef.current) return;
      setReviews((prev) => [...prev, record]);
      // The job's review status follows from its reviews.
      void loadJob();
    },
    [loadJob]
  );

  const handleRetry = async () => {
    setRetrying(true);
    setRetryError(null);
    try {
      const updated = await api.retryJob(jobId);
      if (jobIdRef.current === jobId) setJob(updated);
    } catch (err) {
      if (jobIdRef.current !== jobId) return;
      if (err instanceof ApiClientError && err.status === 401) {
        onUnauthenticated();
        return;
      }
      setRetryError(
        err instanceof ApiClientError ? { code: err.code, message: err.message } : "network"
      );
      // After a refusal the job may have moved on since it was loaded.
      if (err instanceof ApiClientError) await loadJob();
    } finally {
      if (jobIdRef.current === jobId) setRetrying(false);
    }
  };

  const handleSelectNote = useCallback(
    (note: Note) => {
      setPlaying(false);
      setMode("actual");
      setActiveSceneId(note.scene_id);
      setCurrentMs(note.t_ms);
      setActiveNoteId(note.id);
      setSeekRequest({ tMs: note.t_ms, nonce: Date.now() });
      navigate(buildJobUrl(jobId, { sceneId: note.scene_id, tMs: note.t_ms }), {
        replace: true,
      });
    },
    [jobId]
  );

  const handleNoteCreated = useCallback(
    (note: Note) => {
      setNotes((prev) => [...prev, note]);
      setActiveNoteId(note.id);
      navigate(buildJobUrl(jobId, { sceneId: note.scene_id, tMs: note.t_ms }), {
        replace: true,
      });
    },
    [jobId]
  );

  // Keyboard shortcuts: Space (play/pause), ArrowLeft (-200ms), ArrowRight (+200ms), 1-4 (mode)
  useEffect(() => {
    if (!result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const nextMode = MODE_KEYS[e.key];
      if (nextMode) {
        if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
        if (e.target instanceof Element && e.target.closest(TEXT_ENTRY_SELECTOR)) return;
        handleSelectMode(nextMode);
        return;
      }

      const target = e.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, select, button, summary, a, [role="button"], [role="slider"], [role="radio"], [role="combobox"], [contenteditable]'
        )
      ) {
        return;
      }

      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        setPlaying((prev) => !prev);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleTimeChange(currentMs - 200);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleTimeChange(currentMs + 200);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [result, currentMs, handleTimeChange, handleSelectMode]);

  const noteTimestampsMs = useMemo(() => notes.map((n) => n.t_ms), [notes]);

  const rawTitle = result?.clip.title ?? job?.title;
  const headerTitle = rawTitle && serverText(rawTitle, locale);

  const isSynthetic = isJobOrResultSynthetic(job, result);
  const processedPct = job?.analysis_coverage_pct ?? result?.pipeline_meta?.processed_coverage_pct;
  const validTenPct =
    job?.valid_10player_coverage_pct ?? result?.pipeline_meta?.valid_10player_coverage_pct;

  const describeError = (e: LoadError): string => {
    switch (e.kind) {
      case "jobHttp":
        return errorText(e.code, e.message, locale) || t.jobDetail.loadJobHttp(e.status);
      case "jobNetwork":
        return t.jobDetail.loadJobNetwork;
      case "resultApi":
        return errorText(e.code, e.message, locale) || t.jobDetail.loadResultError;
      case "resultNetwork":
        return t.jobDetail.loadResultNetwork;
    }
  };

  return (
    <AppShell height="auto" variant="surface" mobileNav={false} topNav={<AppHeader
        user={user}
        backToJobs
        title={headerTitle}
        secondaryAction={{ label: t.header.whatIfGame, href: gameReturnHref, testId: "nav-what-if-game" }}
        onLogout={onLogout}
      />}>
      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded border border-rule bg-surface py-16 text-sm text-muted">
            <Loader2 className="h-5 w-5 animate-spin text-action" aria-hidden="true" />
            <span>{t.jobDetail.loadingJob}</span>
          </div>
        ) : notFound ? (
          <section className="mx-auto max-w-lg rounded border border-rule bg-surface p-6 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-muted" aria-hidden="true" />
            <h1 className="heading mt-3 text-lg text-ink">
              {t.jobDetail.notFoundTitle}
            </h1>
            <p className="mt-1.5 text-sm text-muted">
              {t.jobDetail.notFoundDesc}
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => navigate(buildCoachWorkspaceUrl())}
                className="btn btn-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{t.jobDetail.backToJobs}</span>
              </button>
            </div>
          </section>
        ) : error && !result ? (
          <section className="mx-auto max-w-lg rounded border border-danger/40 bg-surface p-6 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-danger" aria-hidden="true" />
            <h1 className="heading mt-3 text-lg text-ink">{t.jobDetail.loadErrorTitle}</h1>
            <p className="mt-1.5 text-sm text-danger">{describeError(error)}</p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => navigate(buildCoachWorkspaceUrl())}
                className="btn"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{t.jobDetail.backToJobsShort}</span>
              </button>
            </div>
          </section>
        ) : job && isPending ? (
          <section className="mx-auto max-w-lg rounded border border-rule bg-surface p-6 text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-action" aria-hidden="true" />
            <h1 className="heading mt-3 text-lg text-ink">{serverText(job.title, locale)}</h1>
            <p className="mt-1.5 text-sm text-muted">
              {t.jobDetail.currentState}{" "}
              <span className="font-semibold text-ink">
                {t.jobState[job.state] ?? job.state}
              </span>
            </p>
            <p className="mt-2 text-xs text-muted">
              {t.jobDetail.pendingHint}
            </p>
          </section>
        ) : job && job.state === "failed" ? (
          <section className="mx-auto max-w-lg rounded border border-danger/40 bg-surface p-6 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-danger" aria-hidden="true" />
            <h1 className="heading mt-3 text-lg text-ink">{t.jobDetail.failedTitle}</h1>
            <p className="mt-2 text-sm text-danger">
              {job.error
                ? errorText(job.error.code, job.error.message, locale)
                : t.jobDetail.failedUnknown}
            </p>
            {job.error?.code && (
              <p className="mt-1 text-xs text-muted">
                {t.jobDetail.errorCodeLabel}{" "}
                <code className="rounded bg-ground px-1.5 py-0.5">{job.error.code}</code>
              </p>
            )}
            {retryError && (
              <p role="alert" className="mt-3 text-sm font-medium text-danger">
                {retryError === "network"
                  ? t.jobs.retryNetworkError
                  : errorText(retryError.code, retryError.message, locale)}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleRetry()}
                disabled={retrying}
                className="btn btn-primary"
                data-testid="job-detail-retry"
              >
                {retrying ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{retrying ? t.jobs.retrying : t.jobDetail.retry}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate(buildCoachWorkspaceUrl())}
                className="btn"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{t.jobDetail.backToUpload}</span>
              </button>
            </div>
          </section>
        ) : result ? (
          <>
            <section className="mb-6 flex min-w-0 flex-col gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h1 className="heading mr-1 min-w-0 text-lg text-ink [overflow-wrap:anywhere]">
                  {headerTitle}
                </h1>
                {job?.review_status && (
                  <span className={`${BADGE} ${REVIEW_STATUS_CLASS[job.review_status]}`}>
                    {t.reviewStatus[job.review_status]}
                  </span>
                )}
                {isSynthetic && <span className={WARN_BADGE}>{t.jobs.syntheticBadge}</span>}
                {processedPct != null && (
                  <span className={`${BADGE} border-rule bg-surface tabular-nums text-muted`}>
                    {t.jobs.processed(formatPct(processedPct))}
                  </span>
                )}
                {validTenPct != null && (
                  <span className={`${BADGE} border-rule bg-surface tabular-nums text-muted`}>
                    {t.jobs.validTen(formatPct(validTenPct))}
                  </span>
                )}
              </div>
              <p className="text-sm text-muted [overflow-wrap:anywhere]">
                {[
                  job?.game_label,
                  job?.team_label,
                  job?.quarter_label,
                  `${t.jobs.durationLabel} ${formatMs(job?.duration_ms ?? result.clip.duration_ms)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {isSynthetic && (
                <div data-testid="synthetic-banner">
                  <Banner
                    status="warning"
                    title={t.jobDetail.syntheticTitle}
                    description={t.jobDetail.syntheticDesc}
                  />
                </div>
              )}
            </section>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
              <div className="min-w-0 space-y-6">
                {comparison && (
                  <WhatIfComparisonStrip
                    comparison={comparison}
                    mode={activeMode}
                    onSelect={handleSelectMode}
                  />
                )}
                <SyncStage
                  result={stageResult ?? result}
                  scene={activeScene}
                  currentMs={currentMs}
                  playing={playing}
                  speed={speed}
                  selectedPlayerId={selectedPlayerId}
                  mode={activeMode}
                  comparison={comparison}
                  onWatchFromStart={handleWatchFromStart}
                  onTimeChange={handleTimeChange}
                  onTogglePlay={handleTogglePlay}
                  onToggleSpeed={handleToggleSpeed}
                  onSelectPlayer={setSelectedPlayerId}
                  seekRequest={seekRequest}
                  noteTimestampsMs={noteTimestampsMs}
                />
                <TimelineEventBrowser
                  result={result}
                  reviews={reviews}
                  activeSceneId={activeScene?.id ?? null}
                  currentMs={currentMs}
                  noteTimestampsMs={noteTimestampsMs}
                  onSeekMoment={handleSeekMoment}
                />
                <MomentComparisonPanel
                  result={result}
                  activeScene={activeScene}
                  currentMs={currentMs}
                  momentA={momentA}
                  momentB={momentB}
                  onPinA={() => setMomentA(pinCurrentMoment())}
                  onPinB={() => setMomentB(pinCurrentMoment())}
                  onSwap={() => {
                    setMomentA(momentB);
                    setMomentB(momentA);
                  }}
                  onClear={() => {
                    setMomentA(null);
                    setMomentB(null);
                  }}
                  onSeekMoment={handleSeekMoment}
                />
              </div>

              <div className="min-w-0 space-y-4">
                <MetricsAndReviewPanel
                  result={result}
                  scene={activeScene}
                  currentMs={currentMs}
                  mode={activeMode}
                  reviews={reviews}
                  onSelectScene={handleSelectScene}
                  selectedPlayerId={selectedPlayerId}
                  onSelectPlayer={setSelectedPlayerId}
                />
                <ReviewWorkflowPanel
                  jobId={jobId}
                  result={result}
                  scene={activeScene}
                  reviews={reviews}
                  onReviewSaved={handleReviewSaved}
                />
                <NotesPanel
                  jobId={jobId}
                  scenes={result.scenes}
                  activeScene={activeScene}
                  currentMs={currentMs}
                  notes={notes}
                  activeNoteId={activeNoteId}
                  onNoteCreated={handleNoteCreated}
                  onSelectNote={handleSelectNote}
                />
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-center gap-2 rounded border border-rule bg-surface py-16 text-sm text-muted">
            <Loader2 className="h-5 w-5 animate-spin text-action" aria-hidden="true" />
            <span>{t.jobDetail.loadingResult}</span>
          </div>
        )}
      </div>
    </AppShell>
  );
};
