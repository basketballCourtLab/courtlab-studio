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
import { LoginDialog, LoginPanel } from "../components/LoginCard";
import { SyncStage } from "../components/SyncStage";
import { WhatIfComparisonStrip } from "../components/WhatIfComparisonStrip";
import { useLocale, useT, type Locale } from "../i18n";
import { useMedia } from "../lib/useMedia";
import { buildDemoUrl, navigate } from "../lib/router";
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
  Player,
  PredictionAction,
  Result,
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

/** "2015 크리스마스 · CLE @ GSW" -> "2015 크리스마스"; without an event name, "2016.01.18". */
export function demoEventLabel(demo: DemoSummary, locale: Locale): string {
  const title = serverText(demo.title, locale);
  const separator = title.indexOf(" · ");
  const event = separator > 0 ? title.slice(0, separator).trim() : "";
  return event && event !== demo.matchup ? event : demo.game_date.replaceAll("-", ".");
}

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
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [mode, setMode] = useState<WhatIfMode>("actual");
  const [choice, setChoice] = useState<WhatIfChoice | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ tMs: number; nonce: number } | null>(null);

  // Refs keep handleTimeChange stable, so the playback loop does not restart on every seek.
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

  /** Wide screens have room for a login panel beside the demo; others open a dialog. */
  const hasPanel = useMedia("(min-width: 1024px)") && !user;
  /** The demo is open to everyone, so the form only appears when asked for. */
  const [loginOpen, setLoginOpen] = useState(autoFocusLogin);
  useEffect(() => {
    if (autoFocusLogin) setLoginOpen(true);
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

  /** Opens the recommended moment with a What-if already chosen. False: this result has none. */
  const openDecision = useCallback(
    (res: Result, demoId: string): boolean => {
      const decision = findDecisionScene(res, null);
      const nextChoice = decision && defaultChoiceForScene(decision);
      if (!nextChoice) return false;
      const comp = buildComparison(res, decision, nextChoice);
      setPlaying(false);
      setSelectedPlayerId(null);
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
        const result = await api.getDemoResult(activeDemo.id);
        if (cancelled) return;

        const { sceneId, tMs } = initialMomentRef.current;
        setLoaded({ demo: activeDemo, result });
        // A moment in the URL opens as it was observed; otherwise open on a What-if.
        const hasMoment = sceneId !== null || tMs !== null;
        if (hasMoment || !openDecision(result, activeDemo.id)) {
          const clampedMs =
            tMs === null ? null : Math.max(0, Math.min(result.clip.duration_ms, Math.round(tMs)));
          const scene =
            result.scenes.find((s) => s.id === sceneId) ??
            (clampedMs === null ? null : findSceneAtTime(result.scenes, clampedMs)) ??
            result.scenes[0] ??
            null;
          setActiveSceneId(scene?.id ?? null);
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

  const handleSelectDemo = (demo: DemoSummary) => {
    if (demo.id === activeDemo?.id) return;
    announceDemoIdRef.current = demo.id;
    setPlaying(false);
    navigate(buildDemoUrl(demo.id));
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

  // Refs keep it stable, because the playback loop restarts when this changes.
  const atEndRef = useRef(false);
  atEndRef.current = result !== null && currentMs >= result.clip.duration_ms;
  const assumingRef = useRef(false);
  assumingRef.current = activeMode !== "actual";
  const handleTogglePlay = useCallback(() => {
    if (assumingRef.current) {
      // A new choice object plays the assumption again.
      setChoice((prev) => prev && { ...prev });
      return;
    }
    if (!playingRef.current && atEndRef.current) seekTo(0);
    setPlaying((prev) => !prev);
  }, [seekTo]);

  /** Moving through time always shows what really happened. */
  const handleSeek = useCallback(
    (tMs: number, options?: { fromVideo?: boolean }) => {
      setMode("actual");
      handleTimeChange(tMs, options);
    },
    [handleTimeChange]
  );

  /** Starts a What-if with whoever has the ball, from the moment on screen. */
  const handleAssume = useCallback(
    (action: PredictionAction, receiverId?: string) => {
      const moment = result && momentAt(result, currentMs);
      if (!result || !moment) return;
      setPlaying(false);
      setSelectedPlayerId(null);
      setChoice(
        receiverId === undefined
          ? defaultChoiceAt(result, moment.anchorMs)
          : { anchorMs: moment.anchorMs, receiverId }
      );
      setMode(action);
      handleTimeChange(moment.anchorMs);
    },
    [result, currentMs, handleTimeChange]
  );

  const handleSelectMode = useCallback(
    (next: WhatIfMode) => {
      if (!result || !comparison) return;
      if (next !== "actual") {
        // Not handleAssume: stored paths stay selectable where the ball is not verified.
        if (!comparison.outcomes.some((o) => o.mode === next && o.spacing)) return;
        setPlaying(false);
        setSelectedPlayerId(null);
        // Keeping the receiver stops the pass card from changing when it is clicked.
        setChoice(choice ? { ...choice } : defaultChoiceAt(result, comparison.anchorMs));
        setMode(next);
        handleTimeChange(comparison.anchorMs);
        return;
      }
      setPlaying(false);
      setMode("actual");
      handleTimeChange(comparison.anchorMs + (comparison.actual ? WHAT_IF_MS : 0));
    },
    [result, comparison, choice, handleTimeChange]
  );

  const handleWatchFromStart = useCallback(() => {
    setMode("actual");
    handleTimeChange(0);
    setPlaying(true);
  }, [handleTimeChange]);

  // Keyboard shortcuts: Space (play/pause), ArrowLeft (-200ms), ArrowRight (+200ms), 1-4 (mode)
  const stageReady = result !== null && !busy && !loadFailed;
  useEffect(() => {
    if (!stageReady) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const nextMode = MODE_KEYS[e.key];
      if (nextMode) {
        if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
        if (e.target instanceof Element && e.target.closest(TEXT_ENTRY_SELECTOR)) return;
        handleSelectMode(nextMode);
        return;
      }

      // Alt/Cmd + arrows are browser history shortcuts.
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest(INTERACTIVE_SELECTOR)) return;

      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        if (!e.repeat) handleTogglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleSeek(currentMs - 200);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleSeek(currentMs + 200);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stageReady, currentMs, handleSeek, handleTogglePlay, handleSelectMode]);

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
      <VStack gap={5} aria-busy={busy} inert={busy} className={busy ? "opacity-60" : ""}>
        <VStack gap={1}>
          <Heading level={1}>{question || serverText(demo.summary, locale)}</Heading>
          <Text type="supporting">{t.source[loaded.result.data_source].label}</Text>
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
                <Button label={t.landing.watchFromStart} onClick={handleWatchFromStart} />
                {widestAction && pausedMoment && pausedMoment.anchorMs !== comparison.anchorMs && (
                  <Button
                    label={t.landing.compareHere}
                    onClick={() => handleAssume(widestAction)}
                  />
                )}
                {comparison.anchorMs !== recommendedMs && (
                  <Button
                    label={t.landing.toRecommended}
                    onClick={() => openDecision(loaded.result, demo.id)}
                  />
                )}
              </>
            }
          />
        )}
        <SyncStage
          key={demo.id}
          result={loaded.result}
          scene={activeScene}
          currentMs={currentMs}
          playing={playing}
          speed={1}
          selectedPlayerId={selectedPlayerId}
          mode={activeMode}
          comparison={comparison}
          onWatchFromStart={handleWatchFromStart}
          choice={choice}
          onAssume={handleAssume}
          onTimeChange={handleSeek}
          onTogglePlay={handleTogglePlay}
          onSelectPlayer={setSelectedPlayerId}
          seekRequest={seekRequest}
          simple
        />
      </VStack>
    );
  };

  return (
    <AppShell
      height="auto"
      variant="surface"
      mobileNav={false}
      topNav={
        user ? (
          <AppHeader user={user} backToJobs onLogout={onLogout} title={t.landing.demoTitle} />
        ) : (
          <AppHeader user={null} onLoginClick={hasPanel ? undefined : () => setLoginOpen(true)} />
        )
      }
    >
      <p className="sr-only" aria-live="polite">
        {announcement && (
          <span key={announcement.nonce}>
            {t.landing.openedAnnouncement(announcement.matchup)}
          </span>
        )}
      </p>
      <div className="flex justify-center">
        <VStack
          gap={5}
          paddingInline={4}
          paddingBlockStart={3}
          paddingBlockEnd={10}
          className="demo-column min-w-0 flex-1"
        >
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
        </VStack>
        {hasPanel && (
          <aside aria-label={t.landing.loginAsideAria} className="w-[300px] flex-none pt-3 pr-4">
            <LoginPanel
              showLogin={loginOpen}
              onShowLogin={setLoginOpen}
              onLoggedIn={onLoggedIn}
              returnToNotice={returnToNotice}
            />
          </aside>
        )}
      </div>
      {!user && !hasPanel && (
        <LoginDialog
          isOpen={loginOpen}
          onClose={() => setLoginOpen(false)}
          onLoggedIn={onLoggedIn}
          returnToNotice={returnToNotice}
        />
      )}
    </AppShell>
  );
};
