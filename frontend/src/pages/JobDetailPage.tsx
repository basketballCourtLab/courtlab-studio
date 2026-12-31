import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { api, ApiClientError } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { MetricsAndReviewPanel } from "../components/MetricsAndReviewPanel";
import { NotesPanel } from "../components/NotesPanel";
import { SyncStage } from "../components/SyncStage";
import { WhatIfComparisonStrip } from "../components/WhatIfComparisonStrip";
import { useLocale, useT } from "../i18n";
import { buildJobUrl, navigate } from "../lib/router";
import { errorText, serverText } from "../lib/serverCopy";
import { findSceneAtTime } from "../lib/sync";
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
  User,
} from "../types/api";

export interface JobDetailPageProps {
  jobId: string;
  initialSceneId: string | null;
  initialTMs: number | null;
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
  user,
  onLogout,
  onUnauthenticated,
}) => {
  const t = useT();
  const locale = useLocale();
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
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

  const initializedResultJobIdRef = useRef<string | null>(null);

  const loadJob = useCallback(async (): Promise<Job | null> => {
    try {
      const data = await api.getJob(jobId);
      setJob(data);
      setNotFound(false);
      setError(null);
      return data;
    } catch (err) {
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

  // Load result + notes once result_available is true
  useEffect(() => {
    if (!job?.result_available) return;
    if (initializedResultJobIdRef.current === job.id) return;

    let cancelled = false;
    void (async () => {
      try {
        const [resData, noteItems] = await Promise.all([
          api.getJobResult(job.id),
          api.listNotes(job.id),
        ]);
        if (cancelled) return;

        initializedResultJobIdRef.current = job.id;
        setResult(resData);
        setNotes(noteItems);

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
          'input, textarea, select, button, a, [role="button"], [role="slider"], [role="radio"], [role="combobox"], [contenteditable]'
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
        onLogout={onLogout}
      />}>
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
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
                onClick={() => navigate("/")}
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
                onClick={() => navigate("/")}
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
            <div className="mt-5">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="btn btn-primary"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{t.jobDetail.backToUpload}</span>
              </button>
            </div>
          </section>
        ) : result ? (
          <>
            {comparison && (
              <div className="mb-6">
                <WhatIfComparisonStrip
                  comparison={comparison}
                  mode={activeMode}
                  onSelect={handleSelectMode}
                />
              </div>
            )}
            <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
              <SyncStage
                result={result}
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

              <div className="space-y-4">
                <MetricsAndReviewPanel
                  result={result}
                  scene={activeScene}
                  currentMs={currentMs}
                  mode={activeMode}
                  onSelectScene={handleSelectScene}
                  selectedPlayerId={selectedPlayerId}
                  onSelectPlayer={setSelectedPlayerId}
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
