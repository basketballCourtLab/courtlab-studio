import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { api } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { LoginDialog } from "../components/LoginCard";
import { MetricsAndReviewPanel } from "../components/MetricsAndReviewPanel";
import { NotesPanel } from "../components/NotesPanel";
import { SyncStage } from "../components/SyncStage";
import { WhatIfComparisonStrip } from "../components/WhatIfComparisonStrip";
import { useLocale, useT } from "../i18n";
import { buildAnalysisUrl, buildCoachWorkspaceUrl, buildGameUrl, navigate } from "../lib/router";
import { playerLabel, serverText } from "../lib/serverCopy";
import { findSceneAtTime } from "../lib/sync";
import {
  ANCHOR_TOLERANCE_MS,
  WHAT_IF_MS,
  buildComparison,
  castQuestion,
  defaultAction,
  defaultChoiceAt,
  defaultChoiceForScene,
  findDecisionScene,
  getChosenWhatIf,
  momentAt,
  type WhatIfChoice,
  type WhatIfMode,
} from "../lib/whatif";
import type {
  DemoSummary,
  Note,
  Player,
  PredictionAction,
  Result,
  Scene,
  User,
} from "../types/api";

export interface DemoAnalysisPageProps {
  user: User | null;
  /** Null opens the first demo. */
  initialDemoId: string | null;
  initialSceneId: string | null;
  initialTMs: number | null;
  onLoggedIn: (user: User) => void;
  onLogout?: () => void;
}

interface LoadedDemo {
  demo: DemoSummary;
  result: Result;
  /** Example notes from the server, read-only. */
  notes: Note[];
}

const INTERACTIVE_SELECTOR =
  'input, textarea, select, button, a, [role="button"], [role="slider"], [role="radio"], [role="tab"], [role="combobox"], [contenteditable]';

/** Narrower than the Space/arrow guard: mode buttons keep focus after a click. */
const TEXT_ENTRY_SELECTOR =
  'input:not([type="range"]), textarea, select, [contenteditable]';

const MODE_KEYS: Partial<Record<string, WhatIfMode>> = {
  "1": "actual",
  "2": "pass",
  "3": "drive",
  "4": "shot",
};

const STEP_MS = 200;

/** What the player really did at each demo's stored anchor. From the catalog summaries. */
const OBSERVED_ACTIONS: Record<string, PredictionAction> = {
  "curated-pick-and-roll": "drive",
  "curated-weakside-kickout": "pass",
  "curated-transition-split": "shot",
  "nba-2015-xmas-cle-gsw": "drive",
  "nba-2016-gsw-cle": "pass",
  "nba-2015-xmas-sas-hou": "pass",
  "nba-2015-xmas-lac-lal": "pass",
};

/** Full analysis of the public demos. Open to everyone; signing in is optional. */
export const DemoAnalysisPage: React.FC<DemoAnalysisPageProps> = ({
  user,
  initialDemoId,
  initialSceneId,
  initialTMs,
  onLoggedIn,
  onLogout,
}) => {
  const t = useT();
  const locale = useLocale();
  const [catalog, setCatalog] = useState<DemoSummary[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);

  const [loaded, setLoaded] = useState<LoadedDemo | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1>(1);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [mode, setMode] = useState<WhatIfMode>("actual");
  const [choice, setChoice] = useState<WhatIfChoice | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ tMs: number; nonce: number } | null>(null);

  /** The visitor's own notes on every demo (`job_id` is the demo). Never sent to the server. */
  const [localNotes, setLocalNotes] = useState<Note[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  // Refs keep the handlers below stable, so the playback loop does not restart on every seek.
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const seekRequestRef = useRef(seekRequest);
  seekRequestRef.current = seekRequest;

  const [announcement, setAnnouncement] = useState<{ matchup: string; nonce: number } | null>(
    null
  );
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

  /** Opens the recommended moment nearest `from` with a What-if chosen. False: there is none. */
  const openDecision = useCallback(
    (res: Result, demoId: string, from: Scene | null): boolean => {
      const decision = findDecisionScene(res, from);
      const nextChoice = decision && defaultChoiceForScene(decision);
      if (!nextChoice) return false;
      const comp = buildComparison(res, decision, nextChoice);
      setPlaying(false);
      setSelectedPlayerId(null);
      setActiveNoteId(null);
      setActiveSceneId(decision.id);
      setChoice(nextChoice);
      setMode((comp && defaultAction(comp, OBSERVED_ACTIONS[demoId])) ?? "actual");
      seekTo(nextChoice.anchorMs);
      return true;
    },
    [seekTo]
  );

  // The cleanup flag drops late responses from a previously selected demo.
  useEffect(() => {
    setPlaying(false);
    setSelectedPlayerId(null);
    setActiveNoteId(null);
    setMode("actual");
    setChoice(null);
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

        setLoaded({ demo: activeDemo, result, notes });
        const { sceneId, tMs } = initialMomentRef.current;
        // A moment in the URL opens as it was observed; otherwise open on a What-if.
        const hasMoment = sceneId !== null || tMs !== null;
        if (hasMoment || !openDecision(result, activeDemo.id, null)) {
          const clampedMs =
            tMs === null ? null : Math.max(0, Math.min(result.clip.duration_ms, Math.round(tMs)));
          const scene =
            result.scenes.find((s) => s.id === sceneId) ??
            (clampedMs === null ? null : findSceneAtTime(result.scenes, clampedMs)) ??
            result.scenes[0] ??
            null;
          setActiveSceneId(scene?.id ?? null);
          // A decision picked in the game is compared here too, not the recommended one.
          if (clampedMs !== null && momentAt(result, clampedMs)?.anchorMs === clampedMs) {
            setChoice(defaultChoiceAt(result, clampedMs));
          }
          seekTo(clampedMs ?? scene?.start_ms ?? 0);
        }
        if (announceDemoIdRef.current === activeDemo.id) {
          setAnnouncement({ matchup: activeDemo.matchup, nonce: Date.now() });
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
  }, [activeDemo, loadAttempt, seekTo, openDecision]);

  const result = loaded?.result ?? null;
  const loadedDemoId = loaded?.demo.id ?? null;
  const busy = loading || loadedDemoId !== activeDemo?.id;

  const activeScene = useMemo(
    () => result?.scenes.find((s) => s.id === activeSceneId) ?? result?.scenes[0] ?? null,
    [result, activeSceneId]
  );
  const whatIf = useMemo(
    () =>
      result && mode !== "actual" && choice ? getChosenWhatIf(result, mode, choice) : null,
    [result, mode, choice]
  );
  const activeMode: WhatIfMode = whatIf ? mode : "actual";
  /** The metrics panel reads the scene's stored paths, so it can only show a What-if from there. */
  const metricsMode: WhatIfMode =
    whatIf && whatIf.anchorMs === activeScene?.prediction?.anchor_ms ? mode : "actual";

  const decisionScene = useMemo(
    () => result && findDecisionScene(result, activeScene),
    [result, activeScene]
  );
  const recommendedMs = decisionScene?.prediction?.anchor_ms ?? null;
  /** Follows the chosen anchor, not the playhead, so scrubbing leaves the strip alone. */
  const comparison = useMemo(() => {
    if (!result || recommendedMs === null) return null;
    return buildComparison(
      result,
      decisionScene,
      choice ?? defaultChoiceAt(result, recommendedMs)
    );
  }, [result, decisionScene, recommendedMs, choice]);

  const notes = useMemo(
    () => [...(loaded?.notes ?? []), ...localNotes.filter((n) => n.job_id === loadedDemoId)],
    [loaded, localNotes, loadedDemoId]
  );
  const noteTimestampsMs = useMemo(() => notes.map((n) => n.t_ms), [notes]);

  const handleSelectDemo = (demo: DemoSummary) => {
    if (demo.id === activeDemo?.id) return;
    announceDemoIdRef.current = demo.id;
    setPlaying(false);
    navigate(buildAnalysisUrl(demo.id));
  };

  const handleTimeChange = useCallback(
    (tMs: number, options?: { fromVideo?: boolean }) => {
      if (!result) return;
      // A paused video can report 7.999s for an 8.000s seek, which would flip back a scene.
      const seek = seekRequestRef.current;
      const settledMs =
        options?.fromVideo &&
        !playingRef.current &&
        seek &&
        Math.abs(tMs - seek.tMs) <= ANCHOR_TOLERANCE_MS
          ? seek.tMs
          : tMs;
      const clamped = Math.max(0, Math.min(result.clip.duration_ms, Math.round(settledMs)));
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

  const atEndRef = useRef(false);
  atEndRef.current = result !== null && currentMs >= result.clip.duration_ms;
  const handleTogglePlay = useCallback(() => {
    if (!playingRef.current && atEndRef.current) handleTimeChange(0);
    setPlaying((prev) => !prev);
  }, [handleTimeChange]);

  const handleToggleSpeed = useCallback(() => {
    setSpeed((prev) => (prev === 1 ? 0.5 : 1));
  }, []);

  const handleSelectMode = useCallback(
    (next: WhatIfMode) => {
      if (!result || !comparison) return;
      if (next !== "actual" && !comparison.outcomes.some((o) => o.mode === next && o.spacing)) {
        return;
      }
      setPlaying(false);
      setMode(next);
      if (next === "actual") {
        handleTimeChange(comparison.anchorMs + (comparison.actual ? WHAT_IF_MS : 0));
        return;
      }
      setChoice((prev) => prev ?? defaultChoiceAt(result, comparison.anchorMs));
      handleTimeChange(comparison.anchorMs);
    },
    [result, comparison, handleTimeChange]
  );

  /** Compares the options from another moment, with whoever has the ball then. */
  const handleCompareAt = (anchorMs: number, action: PredictionAction) => {
    if (!result) return;
    setPlaying(false);
    setChoice(defaultChoiceAt(result, anchorMs));
    setMode(action);
    handleTimeChange(anchorMs);
  };

  const handleWatchFromStart = useCallback(() => {
    setMode("actual");
    handleTimeChange(0);
    setPlaying(true);
  }, [handleTimeChange]);

  /** Shows an observed moment and puts it in the URL, so it can be shared. */
  const openMoment = (sceneId: string, tMs: number) => {
    setPlaying(false);
    setMode("actual");
    setActiveSceneId(sceneId);
    seekTo(tMs);
    if (loadedDemoId) {
      navigate(buildAnalysisUrl(loadedDemoId, { sceneId, tMs }), { replace: true });
    }
  };

  const handleSelectScene = (scene: Scene) => {
    setChoice(null);
    setActiveNoteId(null);
    openMoment(scene.id, scene.start_ms);
  };

  const handleSelectNote = (note: Note) => {
    setActiveNoteId(note.id);
    openMoment(note.scene_id, note.t_ms);
  };

  const handleNoteCreated = (note: Note) => {
    setLocalNotes((prev) => [...prev, note]);
    setActiveNoteId(note.id);
  };

  // Keyboard shortcuts: Space (play/pause), ArrowLeft (-200ms), ArrowRight (+200ms), 1-4 (mode)
  const stageReady = result !== null && !busy && !loadFailed && !loginOpen;
  useEffect(() => {
    if (!stageReady) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Alt/Cmd + arrows are browser history shortcuts.
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      const nextMode = MODE_KEYS[e.key];
      if (nextMode) {
        if (e.repeat) return;
        if (e.target instanceof Element && e.target.closest(TEXT_ENTRY_SELECTOR)) return;
        handleSelectMode(nextMode);
        return;
      }

      if (e.target instanceof Element && e.target.closest(INTERACTIVE_SELECTOR)) return;

      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        if (!e.repeat) handleTogglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleTimeChange(currentMs - STEP_MS);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleTimeChange(currentMs + STEP_MS);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stageReady, currentMs, handleTimeChange, handleTogglePlay, handleSelectMode]);

  const renderBody = () => {
    if (catalogFailed || loadFailed) {
      return (
        <div role="alert">
          <Banner
            status="error"
            title={t.landing.loadError}
            endContent={
              <Button
                label={t.landing.retry}
                onClick={() =>
                  catalogFailed ? setCatalogAttempt((n) => n + 1) : setLoadAttempt((n) => n + 1)
                }
              />
            }
          />
        </div>
      );
    }
    if (catalog?.length === 0) {
      return <EmptyState title={t.landing.emptyDemos} headingLevel={2} />;
    }
    if (catalog && !activeDemo) {
      return (
        <EmptyState
          title={t.landing.notFoundTitle}
          description={t.landing.notFoundDesc}
          headingLevel={2}
        />
      );
    }
    if (!loaded) {
      return (
        <Center height={420}>
          <Spinner size="lg" label={t.landing.loadingDemo} />
        </Center>
      );
    }

    const { demo } = loaded;
    const source = t.source[loaded.result.data_source];
    const localized = (player: Player): Player => ({
      ...player,
      label: playerLabel(player.label, locale),
    });
    const question =
      whatIf?.cast && activeMode !== "actual"
        ? castQuestion(
            {
              actor: localized(whatIf.cast.actor),
              receiver: whatIf.cast.receiver && localized(whatIf.cast.receiver),
            },
            activeMode,
            t
          )
        : t.question.demo[demo.id];
    const pausedMoment =
      activeMode === "actual" && !playing ? momentAt(loaded.result, currentMs) : null;
    const widestAction = comparison && defaultAction(comparison);

    return (
      <VStack gap={6} aria-busy={busy} inert={busy} className={busy ? "opacity-60" : ""}>
        <VStack gap={1}>
          <Heading level={1}>{question || serverText(demo.summary, locale)}</Heading>
          <Text type="supporting" as="p">
            <strong>{source.label}</strong> · {source.caveat}
          </Text>
        </VStack>
        {comparison && (
          <WhatIfComparisonStrip
            comparison={comparison}
            mode={activeMode}
            observedAction={
              comparison.anchorMs === recommendedMs ? OBSERVED_ACTIONS[demo.id] : undefined
            }
            onSelect={handleSelectMode}
            actions={
              <>
                {widestAction && pausedMoment && pausedMoment.anchorMs !== comparison.anchorMs && (
                  <Button
                    label={t.landing.compareHere}
                    onClick={() => handleCompareAt(pausedMoment.anchorMs, widestAction)}
                  />
                )}
                {comparison.anchorMs !== recommendedMs && (
                  <Button
                    label={t.landing.toRecommended}
                    onClick={() => openDecision(loaded.result, demo.id, activeScene)}
                  />
                )}
              </>
            }
          />
        )}
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
          {/* No `onAssume`: here a click on a player selects them instead of assuming a pass. */}
          <SyncStage
            key={demo.id}
            result={loaded.result}
            scene={activeScene}
            currentMs={currentMs}
            playing={playing}
            speed={speed}
            selectedPlayerId={selectedPlayerId}
            mode={activeMode}
            comparison={comparison}
            choice={choice}
            onWatchFromStart={handleWatchFromStart}
            onTimeChange={handleTimeChange}
            onTogglePlay={handleTogglePlay}
            onToggleSpeed={handleToggleSpeed}
            onSelectPlayer={setSelectedPlayerId}
            seekRequest={seekRequest}
            noteTimestampsMs={noteTimestampsMs}
          />
          <div className="min-w-0 space-y-4">
            <MetricsAndReviewPanel
              result={loaded.result}
              scene={activeScene}
              currentMs={currentMs}
              mode={metricsMode}
              onSelectScene={handleSelectScene}
              selectedPlayerId={selectedPlayerId}
              onSelectPlayer={setSelectedPlayerId}
            />
            <NotesPanel
              key={demo.id}
              jobId={demo.id}
              scenes={loaded.result.scenes}
              activeScene={activeScene}
              currentMs={currentMs}
              notes={notes}
              activeNoteId={activeNoteId}
              onNoteCreated={handleNoteCreated}
              onSelectNote={handleSelectNote}
              demoMode
              onRequestLogin={user ? undefined : () => setLoginOpen(true)}
            />
          </div>
        </div>
      </VStack>
    );
  };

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
          coachAction={{
            label: t.header.coachAnalysis,
            href: buildCoachWorkspaceUrl(),
            testId: "nav-coach-analysis",
          }}
          secondaryAction={{
            label: t.header.gameMode,
            // Not "/", which is the job list for a signed-in coach.
            href: activeDemo ? buildGameUrl(activeDemo.id) : "/play",
          }}
        />
      }
    >
      <p className="sr-only" aria-live="polite">
        {announcement && (
          <span key={announcement.nonce}>
            {t.landing.openedAnnouncement(announcement.matchup)}
          </span>
        )}
      </p>
      <div className="mx-auto max-w-7xl space-y-5 px-4 pt-3 pb-10 sm:px-6">
        {catalog && catalog.length > 0 && (
          <nav aria-label={t.landing.demoTabsAria}>
            <TabList
              value={activeDemo?.id ?? ""}
              onChange={(id) => {
                const demo = catalog.find((d) => d.id === id);
                if (demo) handleSelectDemo(demo);
              }}
              size="lg"
              edge="outset"
              hasDivider
            >
              {catalog.map((demo) => (
                <Tab key={demo.id} value={demo.id} label={demo.matchup} />
              ))}
            </TabList>
          </nav>
        )}
        {renderBody()}
      </div>
      {!user && (
        <LoginDialog
          isOpen={loginOpen}
          onClose={() => setLoginOpen(false)}
          onLoggedIn={(loggedInUser) => {
            setLoginOpen(false);
            onLoggedIn(loggedInUser);
          }}
        />
      )}
    </AppShell>
  );
};
