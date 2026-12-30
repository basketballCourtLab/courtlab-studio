import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { api } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { LoginCard } from "../components/LoginCard";
import { MetricsAndReviewPanel } from "../components/MetricsAndReviewPanel";
import { NotesPanel } from "../components/NotesPanel";
import { SyncStage } from "../components/SyncStage";
import { buildDemoUrl, navigate } from "../lib/router";
import { findSceneAtTime } from "../lib/sync";
import type {
  DemoSummary,
  Note,
  PredictionAction,
  Result,
  Scene,
  User,
} from "../types/api";

export interface PublicLandingPageProps {
  user: User | null;
  initialDemoId: string | null;
  initialSceneId: string | null;
  initialTMs: number | null;
  autoFocusLogin?: boolean;
  returnToNotice?: boolean;
  onLoggedIn: (user: User) => void;
  onLogout?: () => void;
}

interface LoadedDemo {
  demo: DemoSummary;
  result: Result;
  notes: Note[];
}

const NO_NOTES: Note[] = [];

const INTERACTIVE_SELECTOR =
  'input, textarea, select, button, a, [role="button"], [contenteditable]';

/** "2015 크리스마스 · CLE @ GSW" -> "2015 크리스마스"; without an event name, "2016.01.18". */
export function demoEventLabel(demo: DemoSummary): string {
  const separator = demo.title.indexOf("·");
  const event = separator > 0 ? demo.title.slice(0, separator).trim() : "";
  return event && event !== demo.matchup ? event : demo.game_date.replaceAll("-", ".");
}

function focusLogin(): void {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document
    .getElementById("coach-login")
    ?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  document.getElementById("login-email")?.focus({ preventScroll: true });
}

const DemoGameCard: React.FC<{
  demo: DemoSummary;
  active: boolean;
  onSelect: (demo: DemoSummary) => void;
}> = ({ demo, active, onSelect }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={() => onSelect(demo)}
    className={`flex min-h-[44px] w-full min-w-0 flex-col gap-1 rounded border px-3 py-2.5 text-left transition-colors ${
      active ? "border-action bg-selected" : "border-rule bg-surface hover:bg-selected/60"
    }`}
  >
    <span className="flex w-full items-center justify-between gap-2">
      <span className="subheading text-base text-ink">{demo.matchup}</span>
      {active && <Check className="h-4 w-4 flex-none text-action" aria-hidden="true" />}
    </span>
    <span className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted">
      <span className="font-medium text-ink">{demoEventLabel(demo)}</span>
      <span>
        {demo.quarter_label} · {Math.round(demo.duration_ms / 1000)}초
      </span>
    </span>
    <span className="w-full truncate text-xs text-muted">전술: {demo.highlight_tag}</span>
  </button>
);

const StageMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="rounded border border-rule bg-surface px-4 py-12 text-center text-sm text-muted">
    {children}
  </p>
);

export const PublicLandingPage: React.FC<PublicLandingPageProps> = ({
  user,
  initialDemoId,
  initialSceneId,
  initialTMs,
  autoFocusLogin = false,
  returnToNotice = false,
  onLoggedIn,
  onLogout,
}) => {
  const [catalog, setCatalog] = useState<DemoSummary[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);

  const [loaded, setLoaded] = useState<LoadedDemo | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  /** Memory only: survives demo switching, lost on refresh, never sent to the server. */
  const [localNotesByDemo, setLocalNotesByDemo] = useState<Record<string, Note[]>>({});

  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1>(1);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [showPrediction, setShowPrediction] = useState(false);
  const [predictionAction, setPredictionAction] = useState<PredictionAction>("pass");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ tMs: number; nonce: number } | null>(null);

  const [announcement, setAnnouncement] = useState("");
  const announceDemoIdRef = useRef<string | null>(null);

  // Read only when a demo finishes loading, so a query change alone never refetches it.
  const initialMomentRef = useRef({ sceneId: initialSceneId, tMs: initialTMs });
  initialMomentRef.current = { sceneId: initialSceneId, tMs: initialTMs };

  const activeDemo = useMemo(() => {
    if (!catalog) return null;
    if (initialDemoId === null) return catalog[0] ?? null;
    return catalog.find((d) => d.id === initialDemoId) ?? null;
  }, [catalog, initialDemoId]);

  useEffect(() => {
    if (autoFocusLogin) focusLogin();
  }, [autoFocusLogin]);

  useEffect(() => {
    let cancelled = false;
    setCatalogFailed(false);
    api.listDemos().then(
      (items) => {
        if (!cancelled) setCatalog(items);
      },
      () => {
        if (!cancelled) setCatalogFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [catalogAttempt]);

  const seekTo = useCallback((tMs: number) => {
    setCurrentMs(tMs);
    setSeekRequest({ tMs, nonce: Date.now() });
  }, []);

  // The cleanup flag drops late responses from a previously selected demo.
  useEffect(() => {
    setPlaying(false);
    setSelectedPlayerId(null);
    setActiveNoteId(null);
    setShowPrediction(false);
    setLoadFailed(false);
    if (!activeDemo) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [result, notes] = await Promise.all([
          api.getDemoResult(activeDemo.id),
          api.listDemoNotes(activeDemo.id),
        ]);
        if (cancelled) return;

        const { sceneId, tMs } = initialMomentRef.current;
        const clampedMs =
          tMs === null ? null : Math.max(0, Math.min(result.clip.duration_ms, Math.round(tMs)));
        const scene =
          result.scenes.find((s) => s.id === sceneId) ??
          (clampedMs === null ? null : findSceneAtTime(result.scenes, clampedMs)) ??
          result.scenes[0] ??
          null;

        setLoaded({ demo: activeDemo, result, notes });
        setActiveSceneId(scene?.id ?? null);
        seekTo(clampedMs ?? scene?.start_ms ?? 0);
        if (announceDemoIdRef.current === activeDemo.id) {
          setAnnouncement(`${activeDemo.matchup} 데모를 열었습니다.`);
        }
        announceDemoIdRef.current = null;
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeDemo, loadAttempt, seekTo]);

  const result = loaded?.result ?? null;
  const loadedDemoId = loaded?.demo.id ?? null;
  const busy = loading || loadedDemoId !== activeDemo?.id;

  const activeScene = useMemo(
    () => result?.scenes.find((s) => s.id === activeSceneId) ?? result?.scenes[0] ?? null,
    [result, activeSceneId]
  );

  const notes = useMemo(
    () =>
      loaded
        ? [...loaded.notes, ...(localNotesByDemo[loaded.demo.id] ?? NO_NOTES)]
        : NO_NOTES,
    [loaded, localNotesByDemo]
  );
  const noteTimestampsMs = useMemo(() => notes.map((n) => n.t_ms), [notes]);

  const handleSelectDemo = (demo: DemoSummary) => {
    if (demo.id === activeDemo?.id) return;
    announceDemoIdRef.current = demo.id;
    setPlaying(false);
    navigate(buildDemoUrl(demo.id));
  };

  const handleTimeChange = useCallback(
    (tMs: number, options?: { fromVideo?: boolean }) => {
      if (!result) return;
      const clamped = Math.max(0, Math.min(result.clip.duration_ms, Math.round(tMs)));
      if (options?.fromVideo) {
        setCurrentMs(clamped);
      } else {
        seekTo(clamped);
      }
      const matched = findSceneAtTime(result.scenes, clamped);
      if (matched) setActiveSceneId(matched.id);
    },
    [result, seekTo]
  );

  const handleTogglePlay = useCallback(() => setPlaying((prev) => !prev), []);

  const handleSelectScene = (scene: Scene) => {
    setPlaying(false);
    setActiveSceneId(scene.id);
    setActiveNoteId(null);
    seekTo(scene.start_ms);
  };

  const handleSelectNote = (note: Note) => {
    setPlaying(false);
    setActiveSceneId(note.scene_id);
    setActiveNoteId(note.id);
    seekTo(note.t_ms);
  };

  const handleNoteCreated = (note: Note) => {
    if (!loadedDemoId) return;
    setLocalNotesByDemo((prev) => ({
      ...prev,
      [loadedDemoId]: [...(prev[loadedDemoId] ?? NO_NOTES), note],
    }));
    setActiveNoteId(note.id);
  };

  // Keyboard shortcuts: Space (play/pause), ArrowLeft (-200ms), ArrowRight (+200ms)
  const stageReady = result !== null && !busy && !loadFailed;
  useEffect(() => {
    if (!stageReady) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Alt/Cmd + arrows are browser history shortcuts.
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest(INTERACTIVE_SELECTOR)) return;

      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        if (!e.repeat) handleTogglePlay();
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
  }, [stageReady, currentMs, handleTimeChange, handleTogglePlay]);

  const renderCards = (gridClassName: string) => {
    if (catalogFailed || catalog?.length === 0) return null;
    return (
      <div
        role="group"
        aria-label="데모 경기 선택"
        aria-busy={catalog === null}
        className={gridClassName}
      >
        {catalog === null
          ? [0, 1, 2, 3].map((n) => (
              <div
                key={n}
                aria-hidden="true"
                className="h-[86px] rounded border border-rule bg-ground"
              />
            ))
          : catalog.map((demo) => (
              <DemoGameCard
                key={demo.id}
                demo={demo}
                active={demo.id === activeDemo?.id}
                onSelect={handleSelectDemo}
              />
            ))}
      </div>
    );
  };

  const renderStage = () => {
    if (catalogFailed || loadFailed) {
      return (
        <div className="space-y-3 rounded border border-rule bg-surface p-4">
          <div
            role="alert"
            className="flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
            <span>데모를 불러오지 못했습니다.</span>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() =>
              catalogFailed ? setCatalogAttempt((n) => n + 1) : setLoadAttempt((n) => n + 1)
            }
          >
            다시 시도
          </button>
        </div>
      );
    }
    if (catalog?.length === 0) {
      return <StageMessage>현재 볼 수 있는 데모가 없습니다.</StageMessage>;
    }
    if (catalog && !activeDemo) {
      return (
        <StageMessage>
          데모를 찾을 수 없습니다. 위에서 다른 경기를 선택해 주세요.
        </StageMessage>
      );
    }
    if (!loaded) {
      return (
        <div
          role="status"
          className="flex min-h-[420px] items-center justify-center gap-2 rounded border border-rule bg-surface text-sm text-muted"
        >
          <Loader2 className="h-5 w-5 animate-spin text-action" aria-hidden="true" />
          <span>데모를 불러오는 중…</span>
        </div>
      );
    }

    return (
      <div aria-busy={busy} inert={busy} className={busy ? "pointer-events-none opacity-60" : ""}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="subheading text-base text-ink">
            {loaded.demo.matchup} · {demoEventLabel(loaded.demo)}
          </h2>
          <p className="hidden text-xs text-muted lg:block">Space 재생/정지 · ← → 0.2초 이동</p>
        </div>
        {/* Keyed by demo so neither the video element nor a note draft leaks into another game. */}
        <div
          key={loaded.demo.id}
          className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start"
        >
          <SyncStage
            result={loaded.result}
            scene={activeScene}
            currentMs={currentMs}
            playing={playing}
            speed={speed}
            selectedPlayerId={selectedPlayerId}
            showPrediction={showPrediction}
            predictionAction={predictionAction}
            onTimeChange={handleTimeChange}
            onTogglePlay={handleTogglePlay}
            onToggleSpeed={() => setSpeed((prev) => (prev === 1 ? 0.5 : 1))}
            onSelectPlayer={setSelectedPlayerId}
            onTogglePrediction={() => setShowPrediction((prev) => !prev)}
            onChangePredictionAction={setPredictionAction}
            seekRequest={seekRequest}
            noteTimestampsMs={noteTimestampsMs}
          />
          <div className="min-w-0 space-y-4">
            <MetricsAndReviewPanel
              result={loaded.result}
              scene={activeScene}
              currentMs={currentMs}
              onSelectScene={handleSelectScene}
              selectedPlayerId={selectedPlayerId}
              onSelectPlayer={setSelectedPlayerId}
            />
            <NotesPanel
              demoMode
              jobId={loaded.demo.id}
              scenes={loaded.result.scenes}
              activeScene={activeScene}
              currentMs={currentMs}
              notes={notes}
              activeNoteId={activeNoteId}
              onNoteCreated={handleNoteCreated}
              onSelectNote={handleSelectNote}
              onRequestLogin={user ? undefined : focusLogin}
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-ground">
      {user ? (
        <AppHeader user={user} backToJobs onLogout={onLogout} title="NBA 경기 데모" />
      ) : (
        <AppHeader user={null} onLoginClick={focusLogin} />
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {user ? (
          <section
            aria-labelledby="landing-title"
            className="min-w-0 rounded border border-rule bg-surface p-4 sm:p-5 lg:col-span-2"
          >
            <h1 id="landing-title" className="subheading mb-2 text-sm text-ink">
              NBA 경기 데모
            </h1>
            {renderCards("grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4")}
          </section>
        ) : (
          <>
            <section
              aria-labelledby="landing-title"
              className="min-w-0 rounded border border-rule bg-surface p-4 sm:p-5"
            >
              <span className="mb-2 inline-block flex-none rounded border border-rule bg-ground px-2 py-0.5 text-xs font-medium text-muted sm:hidden">
                WM-09 프로토타입
              </span>
              <h1 id="landing-title" className="heading text-2xl text-ink">
                경기 영상과 2D 코트를 한 화면에서 검토하세요
              </h1>
              <p className="mt-2 max-w-[60ch] text-sm text-muted">
                경기 영상과 2D 코트를 0.2초 단위로 동기화해 스페이싱과 전술을 검토합니다.
              </p>
              <div className="mb-2 mt-5 flex items-baseline justify-between gap-2">
                <h2 className="subheading text-sm text-ink">NBA 경기 데모</h2>
                <span className="text-xs text-muted">로그인 없이 체험</span>
              </div>
              {renderCards("grid grid-cols-1 gap-2 sm:grid-cols-2")}
            </section>

            <section
              id="coach-login"
              aria-labelledby="login-title"
              className="scroll-mt-20 rounded border border-rule bg-surface p-4 max-lg:order-last sm:p-5"
            >
              <LoginCard onLoggedIn={onLoggedIn} returnToNotice={returnToNotice} />
            </section>
          </>
        )}

        <section
          id="demo-stage"
          aria-label="NBA 경기 데모"
          className="min-w-0 scroll-mt-20 lg:col-span-2"
        >
          {renderStage()}
        </section>
      </main>
    </div>
  );
};
