import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";
import { ArrowLeft, ArrowRight, Check, Play, RotateCcw } from "lucide-react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Spinner } from "@astryxdesign/core/Spinner";
import { api } from "../api/client";
import { AppHeader } from "../components/AppHeader";
import { CompareCourts } from "../components/CompareCourts";
import { tokenLabel } from "../components/Court";
import { GameCourt } from "../components/GameCourt";
import { LoginDialog } from "../components/LoginCard";
import { useLocale, useT, type Locale, type TranslationDict } from "../i18n";
import { canRevealOutcome, type GameEvent, type GameState } from "../lib/gameMachine";
import { computeActionObservation, type ActionObservationData } from "../lib/gameMetrics";
import { buildAnalysisUrl, buildCoachWorkspaceUrl, buildGameUrl, navigate, withBasePath } from "../lib/router";
import { playerLabel, serverText } from "../lib/serverCopy";
import { useMedia } from "../lib/useMedia";
import {
  ACTIONS,
  findDecisionScene,
  formatM,
  hasVerifiedBall,
  momentAt,
  playerName,
  toCm,
} from "../lib/whatif";
import {
  computeCourtFocus,
  decisionOptions,
  defaultWhatIfEngine,
  eligiblePassReceivers,
  interpolateFrameAt,
} from "../lib/whatifEngine";
import type { DemoSummary, Player, PredictionAction, Result, Scene, User } from "../types/api";

export interface GamePageProps {
  user: User | null;
  /** Owned by the app, so it outlives this page. */
  gameState: GameState;
  dispatchGame: Dispatch<GameEvent>;
  /** Null opens the scene list. */
  initialDemoId: string | null;
  /** Opens the login dialog over the game. */
  autoFocusLogin?: boolean;
  returnToNotice?: boolean;
  onLoggedIn: (user: User) => void;
  onLogout?: () => void;
}

/** A demo with its decision moment. Nothing here tells what happens after that moment. */
interface Scenario {
  result: Result;
  scene: Scene;
  anchorMs: number;
  /** Null when nobody is known to have the ball. */
  handler: Player | null;
  receivers: Player[];
  /** Only these can be chosen; any other would have nothing to compare. */
  actions: PredictionAction[];
}

/** With reduced motion: the start position for this long, then the decision moment. */
const REDUCED_WATCH_MS = 1000;
/** Smaller differences count as "about the same". */
const SIMILAR_CM = 5;
const MIN_RIM_GAIN_M = 0.05;

/** Reference action for curated scenarios; used ONLY in Compare after the user has chosen. */
const REFERENCE_ACTIONS: Partial<Record<string, PredictionAction>> = {
  "curated-pick-and-roll": "drive",
  "curated-weakside-kickout": "pass",
  "curated-transition-split": "shot",
};

function toScenario(result: Result): Scenario | null {
  const scene = findDecisionScene(result, null);
  if (!scene?.prediction) return null;
  const anchorMs = scene.prediction.anchor_ms;
  const options = decisionOptions(result, scene, anchorMs);
  if (options.actions.length === 0) return null;
  return {
    result,
    scene,
    anchorMs,
    handler: eligiblePassReceivers(result, anchorMs)?.handler ?? null,
    ...options,
  };
}

const nameIn = (player: Player, locale: Locale): string =>
  playerName({ ...player, label: playerLabel(player.label, locale) });

/** The demo's own title and summary are never used: they say how the play went on. */
function sceneCopy(demo: DemoSummary, t: TranslationDict, locale: Locale) {
  return (
    t.game.sceneContext[demo.id] ?? {
      badge: serverText(demo.quarter_label, locale),
      title: demo.matchup,
      situation: "",
    }
  );
}

/** One or two sentences about the chosen player. Unknown distances are left out, never guessed. */
function describeObservation(
  obs: ActionObservationData,
  t: TranslationDict,
  locale: Locale
): { lines: string[]; reference: string | null } {
  const g = t.game;
  const delta = (before: number, after: number): string => {
    const cm = toCm(after) - toCm(before);
    if (Math.abs(cm) <= SIMILAR_CM) return g.obsDeltaSimilar;
    const size = formatM(Math.abs(cm) / 100);
    return cm > 0 ? g.obsDeltaWider(size) : g.obsDeltaTighter(size);
  };
  const lines: string[] = [];
  let refM: number | null;

  switch (obs.action) {
    case "pass": {
      const { receiver, chosenReceiverGapBeforeM: before, chosenReceiverGapAfterM: after } = obs;
      if (receiver && before !== null && after !== null) {
        lines.push(
          g.obsPassReceiverGap(nameIn(receiver, locale), formatM(after), delta(before, after))
        );
      }
      if (obs.passingLaneClearanceM !== null) {
        lines.push(g.obsPassLane(formatM(obs.passingLaneClearanceM)));
      }
      refM = obs.refReceiverGapAfterM;
      break;
    }
    case "drive": {
      const { handler, chosenHandlerGapBeforeM: before, chosenHandlerGapAfterM: after } = obs;
      const { drivingSpaceM: space, rimGainM: gain } = obs;
      if (handler && before !== null && after !== null) {
        lines.push(
          g.obsDriveHandlerGap(nameIn(handler, locale), formatM(after), delta(before, after))
        );
      }
      // No space means "nobody ahead" only when the defenders (before) and the rim (gain) are known.
      if (before !== null && (space !== null || gain !== null)) {
        lines.push(
          g.obsDriveSpace(
            space === null ? null : formatM(space),
            gain !== null && gain > MIN_RIM_GAIN_M ? formatM(gain) : null
          )
        );
      }
      refM = obs.refHandlerGapAfterM;
      break;
    }
    case "shot": {
      const { shooter, chosenShooterGapBeforeM: before, chosenShooterGapAfterM: after } = obs;
      if (shooter && before !== null && after !== null) {
        lines.push(g.obsShotContest(nameIn(shooter, locale), formatM(before), formatM(after)));
      }
      if (obs.shotZone !== null && obs.rimDistanceM !== null) {
        lines.push(g.obsShotLocation(g.shotZone[obs.shotZone], formatM(obs.rimDistanceM)));
      }
      refM = obs.refShooterGapAfterM;
      break;
    }
  }
  return { lines, reference: refM === null ? null : g.obsRefComparison(formatM(refM)) };
}

/**
 * The moment on screen while the setup plays: startMs to endMs in real time, then onDone once.
 * Null while inactive, so every run begins at startMs again.
 */
function useWatchClock(
  active: boolean,
  startMs: number,
  endMs: number,
  onDone: () => void
): number | null {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    if (!active) return;
    const playMs = endMs - startMs;
    const waitMs = reduced ? Math.min(REDUCED_WATCH_MS, playMs) : playMs;
    let startedAt: number | null = null;
    let rafId = requestAnimationFrame(function tick(now) {
      startedAt ??= now;
      const passed = now - startedAt;
      if (passed >= waitMs) {
        onDone();
        return;
      }
      if (!reduced) setElapsedMs(passed);
      rafId = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(rafId);
      setElapsedMs(0);
    };
  }, [active, startMs, endMs, reduced, onDone]);
  return active ? startMs + elapsedMs : null;
}

function AnalysisLink({ href, testId }: { href: string; testId?: string }) {
  const t = useT();
  return (
    <a
      href={withBasePath(href)}
      className="btn min-h-[52px] no-underline max-sm:w-full"
      data-testid={testId}
      onClick={(e) => {
        // Modified clicks open a new tab or window, as on any link.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
    >
      {t.game.viewDetailedAnalysis}
    </a>
  );
}

function Tag({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-semibold text-ink ${
        strong ? "border-action bg-selected" : "border-rule bg-surface"
      }`}
    >
      {children}
    </span>
  );
}

function SceneCard({
  demo,
  scenario,
  completed,
  onPlay,
}: {
  demo: DemoSummary;
  /** Null until loaded. */
  scenario: Scenario | null;
  completed: boolean;
  onPlay: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const copy = sceneCopy(demo, t, locale);
  const frozen = useMemo(
    () => scenario && interpolateFrameAt(scenario.result, scenario.anchorMs),
    [scenario]
  );
  const focus = useMemo(
    () => (frozen ? computeCourtFocus([frozen.positions, [frozen.ball]]) : "full"),
    [frozen]
  );
  const titleId = `scene-title-${demo.id}`;

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-rule bg-surface p-3">
      {scenario && frozen ? (
        <GameCourt
          compact
          focus={focus}
          players={scenario.result.players}
          positions={frozen.positions}
          ball={frozen.ball}
          handlerId={scenario.handler?.id}
        />
      ) : (
        <div className="aspect-[1740/1640] rounded-lg bg-court" aria-hidden="true" />
      )}
      <div className="flex flex-1 flex-col gap-2 px-1">
        <div className="flex flex-wrap items-center gap-2">
          <Tag strong>{copy.badge}</Tag>
          <span className="text-sm text-muted">{demo.matchup}</span>
          {completed && (
            <span className="ml-auto">
              <Tag>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {t.game.playedBadge}
              </Tag>
            </span>
          )}
        </div>
        <h2 id={titleId} className="subheading text-lg text-ink">
          {copy.title}
        </h2>
        {copy.situation && <p className="text-sm text-muted">{copy.situation}</p>}
        <p className="mt-auto text-xs text-muted">
          {demo.data_source === "fictional_curated_demo"
            ? t.game.referenceLabelFictional
            : t.source[demo.data_source].label}
        </p>
      </div>
      <button
        type="button"
        className="btn btn-primary min-h-[48px] w-full"
        onClick={onPlay}
        aria-describedby={titleId}
        data-testid={`play-scene-${demo.id}`}
      >
        <Play className="h-4 w-4 flex-none" aria-hidden="true" />
        {t.game.play}
      </button>
    </li>
  );
}

/**
 * Watch and Decide on one court, which stays in place when the play stops. It is given no
 * outcome: only the moments up to the decision are ever drawn here.
 */
function PlayStage({
  scenario,
  watchStartMs,
  watching,
  replaying,
  onWatched,
  onReplaySetup,
  onChoose,
}: {
  scenario: Scenario;
  watchStartMs: number;
  /** False: stopped at the decision. */
  watching: boolean;
  replaying: boolean;
  onWatched: () => void;
  onReplaySetup: () => void;
  onChoose: (action: PredictionAction, receiverId?: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { result, anchorMs, handler, receivers, actions } = scenario;
  const watchMs = useWatchClock(watching, watchStartMs, anchorMs, onWatched);
  const currentMs = watchMs ?? anchorMs;
  const frame = interpolateFrameAt(result, currentMs);
  const holderId = watching ? momentAt(result, currentMs)?.holder.id : handler?.id;
  // Same half-court zoom through Watch and Decide, using only frames up to the decision anchor.
  const playFocus = useMemo(() => {
    const verifiedBall = hasVerifiedBall(result);
    const preFrames = result.scenes
      .flatMap((s) => s.frames)
      .filter((f) => f.t_ms >= watchStartMs && f.t_ms <= anchorMs);
    const sets = preFrames.flatMap((f) => [
      f.positions.map((p) => p.xy_m),
      [verifiedBall ? (f.ball_xy_m ?? null) : null],
    ]);
    return computeCourtFocus(sets);
  }, [result, watchStartMs, anchorMs]);

  /** The teammate shown on the court while picking a pass. Null: the picker is closed. */
  const [passPreviewId, setPassPreviewId] = useState<string | null>(null);
  const firstTargetRef = useRef<HTMLButtonElement>(null);
  const picking = !watching && passPreviewId !== null;
  useEffect(() => {
    if (watching) setPassPreviewId(null);
  }, [watching]);
  useEffect(() => {
    if (picking) firstTargetRef.current?.focus();
  }, [picking]);

  const handleAction = (action: PredictionAction) => {
    if (action !== "pass" || receivers.length === 0) onChoose(action);
    // The first in the lineup, not the most open one: that would hint at an answer.
    else setPassPreviewId((prev) => (prev === null ? receivers[0].id : null));
  };
  const duration = anchorMs - watchStartMs;
  const progress = duration > 0 ? (currentMs - watchStartMs) / duration : 1;

  return (
    <div className="flex flex-col gap-4">
      <div
        className={
          playFocus === "full"
            ? "w-full"
            : "mx-auto w-full max-w-[clamp(320px,calc((100dvh-330px)*1.06),640px)]"
        }
      >
        <GameCourt
          focus={playFocus}
          players={result.players}
          positions={frame?.positions ?? result.players.map(() => null)}
          ball={frame?.ball ?? null}
          handlerId={holderId}
          selectableReceiverIds={watching ? undefined : receivers.map((p) => p.id)}
          selectedReceiverId={picking ? passPreviewId : null}
          onSelectReceiver={watching ? undefined : (id) => onChoose("pass", id)}
          data-testid="game-court"
          data-elapsed-ms={Math.round(currentMs - watchStartMs)}
          data-anchor-ms={anchorMs}
        />
      </div>

      {watching ? (
        <div className="flex flex-col gap-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-rule" aria-hidden="true">
            <div
              className="h-full origin-left bg-ball"
              style={{ transform: `scaleX(${progress})` }}
              data-testid="watch-progress"
            />
          </div>
          <p className="text-sm text-muted">
            {replaying ? t.game.watchReplaying : t.game.watchStatus}
          </p>
        </div>
      ) : (
        <section aria-labelledby="decision-prompt" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h2 id="decision-prompt" className="subheading text-xl text-ink">
                {t.game.decisionPrompt}
              </h2>
              {receivers.length > 0 && (
                <p className="mt-1 text-sm text-muted">{t.game.decisionHint}</p>
              )}
            </div>
            <button
              type="button"
              className="btn"
              onClick={onReplaySetup}
              data-testid="decide-replay-setup"
            >
              <RotateCcw className="h-4 w-4 flex-none" aria-hidden="true" />
              {t.game.replaySetup}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {ACTIONS.map((action) => {
              const expands = action === "pass" && receivers.length > 0;
              return (
                <button
                  key={action}
                  type="button"
                  className="btn btn-primary min-h-[52px] min-w-0 whitespace-normal px-2 text-center text-sm leading-tight sm:px-4 sm:text-lg"
                  onClick={() => handleAction(action)}
                  disabled={!actions.includes(action)}
                  aria-expanded={expands ? picking : undefined}
                  aria-controls={expands && picking ? "pass-targets" : undefined}
                  data-testid={`decide-action-${action}`}
                >
                  {t.game.action[action]}
                </button>
              );
            })}
          </div>

          {picking && (
            <div
              id="pass-targets"
              role="group"
              aria-label={t.game.passTargetLabel}
              className="flex flex-col gap-2 rounded-xl border border-rule bg-surface p-3"
            >
              <p className="text-sm font-semibold text-ink" aria-hidden="true">
                {t.game.passTargetLabel}
              </p>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {receivers.map((player, i) => (
                  <button
                    key={player.id}
                    ref={i === 0 ? firstTargetRef : undefined}
                    type="button"
                    className={`btn min-h-[48px] !whitespace-normal ${
                      player.id === passPreviewId ? "!border-action !bg-selected" : ""
                    }`}
                    onFocus={() => setPassPreviewId(player.id)}
                    onPointerEnter={() => setPassPreviewId(player.id)}
                    onClick={() => onChoose("pass", player.id)}
                    data-testid={`decide-pass-target-${player.id}`}
                  >
                    <span className="tabular-nums text-muted">#{tokenLabel(player.label)}</span>
                    {t.game.choosePass(nameIn(player, locale))}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Mounted only once the outcome may be shown. */
function CompareStage({
  scenario,
  action,
  receiverId,
  replayNonce,
  analysisUrl,
  onReplay,
  onChoose,
  onTryAnother,
  onNext,
}: {
  scenario: Scenario;
  action: PredictionAction;
  receiverId: string | null;
  replayNonce: number;
  analysisUrl: string;
  onReplay: () => void;
  onChoose: (action: PredictionAction, receiverId?: string | null) => void;
  onTryAnother: () => void;
  onNext: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { result, scene, anchorMs, receivers } = scenario;
  const outcome = useMemo(() => {
    const reference = defaultWhatIfEngine.resolveReference(result, anchorMs);
    const chosen = defaultWhatIfEngine.resolveAlternative(result, scene, action, {
      anchorMs,
      receiverId: action === "pass" ? receiverId : null,
    });
    return (
      reference &&
      chosen && {
        reference,
        chosen,
        observation: computeActionObservation(result, reference, chosen, action),
      }
    );
  }, [result, scene, anchorMs, action, receiverId]);
  const explained = outcome && describeObservation(outcome.observation, t, locale);
  const referenceAction = REFERENCE_ACTIONS[result.job_id] ?? null;

  // Build focused 1:1 contrast data for the chosen action's focus player (never a team ranking).
  const contrast = useMemo(() => {
    if (!outcome) return null;
    const obs = outcome.observation;
    const focusPlayer =
      obs.action === "pass"
        ? obs.receiver
        : obs.action === "drive"
          ? obs.handler
          : obs.shooter;
    const beforeM =
      obs.action === "pass"
        ? obs.chosenReceiverGapBeforeM
        : obs.action === "drive"
          ? obs.chosenHandlerGapBeforeM
          : obs.chosenShooterGapBeforeM;
    const chosenAfterM =
      obs.action === "pass"
        ? obs.chosenReceiverGapAfterM
        : obs.action === "drive"
          ? obs.chosenHandlerGapAfterM
          : obs.chosenShooterGapAfterM;
    const refAfterM =
      obs.action === "pass"
        ? obs.refReceiverGapAfterM
        : obs.action === "drive"
          ? obs.refHandlerGapAfterM
          : obs.refShooterGapAfterM;

    const chips: { label: string; value: string }[] = [];
    if (obs.action === "pass" && obs.passingLaneClearanceM !== null) {
      chips.push({ label: t.game.metricPassLane, value: formatM(obs.passingLaneClearanceM) });
    } else if (obs.action === "drive") {
      if (obs.drivingSpaceM !== null) {
        chips.push({ label: t.game.metricDriveSpace, value: formatM(obs.drivingSpaceM) });
      } else if (beforeM !== null && obs.rimGainM !== null) {
        chips.push({ label: t.game.metricDriveSpace, value: t.game.metricDriveOpen });
      }
      if (obs.rimGainM !== null && obs.rimGainM > MIN_RIM_GAIN_M) {
        chips.push({ label: t.game.metricRimGain, value: `+${formatM(obs.rimGainM)}` });
      }
    } else if (obs.action === "shot") {
      if (obs.shotZone !== null) {
        chips.push({ label: t.game.metricShotZone, value: t.game.shotZone[obs.shotZone] });
      }
      if (obs.rimDistanceM !== null) {
        chips.push({ label: t.game.metricRimDist, value: formatM(obs.rimDistanceM) });
      }
    }

    let vsRefText: string | null = null;
    let vsRefTone: "wider" | "tighter" | "similar" = "similar";
    if (chosenAfterM !== null && refAfterM !== null) {
      const diffCm = toCm(chosenAfterM) - toCm(refAfterM);
      if (Math.abs(diffCm) <= SIMILAR_CM) {
        vsRefText = t.game.contrastVsRefSimilar;
        vsRefTone = "similar";
      } else {
        const diffStr = formatM(Math.abs(diffCm) / 100);
        if (diffCm > 0) {
          vsRefText = t.game.contrastVsRefWider(diffStr);
          vsRefTone = "wider";
        } else {
          vsRefText = t.game.contrastVsRefTighter(diffStr);
          vsRefTone = "tighter";
        }
      }
    }

    const receiver = action === "pass" ? outcome.chosen.cast?.receiver ?? null : null;
    const chosenSummary =
      action === "pass" && receiver
        ? t.game.choosePass(nameIn(receiver, locale))
        : t.game.action[action];
    const refSummary = referenceAction
      ? `${t.game.leftCourtTitle} · ${t.game.action[referenceAction]}`
      : t.game.leftCourtTitle;

    return {
      focusPlayer,
      beforeM,
      chosenAfterM,
      refAfterM,
      vsRefText,
      vsRefTone,
      chips,
      chosenSummary,
      refSummary,
    };
  }, [outcome, action, referenceAction, t, locale]);

  return (
    <div className="flex flex-col gap-5">
      {outcome ? (
        <CompareCourts
          result={result}
          reference={outcome.reference}
          chosen={outcome.chosen}
          action={action}
          referenceAction={referenceAction}
          replayNonce={replayNonce}
          onReplay={onReplay}
          availableActions={scenario.actions}
          eligibleReceivers={receivers}
          selectedReceiverId={receiverId}
          onSelectAction={onChoose}
        />
      ) : (
        <div role="alert">
          <Banner status="warning" title={t.compare.headlineNone} />
        </div>
      )}

      {explained && contrast && (
        <section
          aria-labelledby="explain-title"
          className="flex flex-col gap-3 rounded-xl border border-rule bg-surface p-4"
          data-testid="compare-explain"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="explain-title" className="subheading text-base text-ink">
              {t.game.explainTitle}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
              <span className="rounded border border-rule bg-ground px-2 py-0.5 text-muted">
                {contrast.refSummary}
              </span>
              <span className="text-muted" aria-hidden="true">
                vs
              </span>
              <span className="rounded border border-action bg-selected px-2 py-0.5 text-ink">
                {contrast.chosenSummary}
              </span>
            </div>
          </div>

          {contrast.focusPlayer && (contrast.refAfterM !== null || contrast.chosenAfterM !== null) && (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              data-testid="compare-contrast-cards"
            >
              <div className="flex flex-col gap-1 rounded-lg border border-rule bg-ground p-3">
                <span className="text-xs font-medium text-muted">
                  {t.game.contrastRefAtOneSec}
                </span>
                <span className="text-xs text-muted">
                  {t.game.contrastFocusGap(nameIn(contrast.focusPlayer, locale))}
                </span>
                <span className="text-2xl font-bold tabular-nums text-ink">
                  {contrast.refAfterM !== null ? formatM(contrast.refAfterM) : "–"}
                </span>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-action bg-selected p-3">
                <span className="text-xs font-semibold text-ink">
                  {t.game.contrastChosenAtOneSec}
                </span>
                <span className="text-xs text-muted">
                  {t.game.contrastFocusGap(nameIn(contrast.focusPlayer, locale))}
                </span>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-2xl font-bold tabular-nums text-ink">
                    {contrast.chosenAfterM !== null ? formatM(contrast.chosenAfterM) : "–"}
                  </span>
                  {contrast.vsRefText && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                        contrast.vsRefTone === "wider"
                          ? "bg-action text-on-action"
                          : "border border-rule bg-surface text-ink"
                      }`}
                      data-testid="compare-vs-ref-delta"
                    >
                      {contrast.vsRefText}
                    </span>
                  )}
                </div>
                {contrast.beforeM !== null && contrast.chosenAfterM !== null && (
                  <span className="text-xs tabular-nums text-muted">
                    {t.game.contrastStartToEnd(
                      formatM(contrast.beforeM),
                      formatM(contrast.chosenAfterM)
                    )}
                  </span>
                )}
              </div>
            </div>
          )}

          {contrast.chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {contrast.chips.map((chip) => (
                <span
                  key={chip.label}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-ground px-2.5 py-1 text-xs"
                >
                  <span className="text-muted">{chip.label}</span>
                  <span className="font-semibold tabular-nums text-ink">{chip.value}</span>
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-1">
            {explained.lines.map((line) => (
              <p key={line} className="text-sm text-ink">
                {line}
              </p>
            ))}
          </div>
          <p className="text-xs text-muted">{t.game.explainFootnote}</p>
        </section>
      )}

      <div className="flex flex-wrap gap-2 sm:gap-3">
        <button
          type="button"
          className="btn min-h-[52px] max-sm:w-full"
          onClick={onTryAnother}
          data-testid="compare-try-another"
        >
          {t.game.tryAnother}
        </button>
        <button
          type="button"
          className="btn btn-primary min-h-[52px] max-sm:w-full"
          onClick={onNext}
          data-testid="compare-next-scene"
        >
          {t.game.nextScene}
          <ArrowRight className="h-4 w-4 flex-none" aria-hidden="true" />
        </button>
        <AnalysisLink href={analysisUrl} testId="compare-detailed-analysis" />
      </div>
    </div>
  );
}

/** The What-if game: watch a play, decide, then compare the decision with how the play went. */
export const GamePage: React.FC<GamePageProps> = ({
  user,
  gameState: state,
  dispatchGame: dispatch,
  initialDemoId,
  autoFocusLogin = false,
  returnToNotice = false,
  onLoggedIn,
  onLogout,
}) => {
  const t = useT();
  const locale = useLocale();
  const { phase, activeDemoId, anchorMs, watchStartMs, nextDemoId } = state;

  const [catalog, setCatalog] = useState<DemoSummary[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [results, setResults] = useState<Record<string, Result | "failed">>({});
  const [replaying, setReplaying] = useState(false);

  const [loginOpen, setLoginOpen] = useState(autoFocusLogin);
  useEffect(() => {
    if (autoFocusLogin) setLoginOpen(true);
  }, [autoFocusLogin]);

  useEffect(() => {
    let cancelled = false;
    setCatalogFailed(false);
    api.listDemos().then(
      (items) => {
        if (cancelled) return;
        setCatalog(items);
        dispatch({ type: "SYNC_CATALOG", demoIds: items.map((d) => d.id) });
      },
      () => {
        if (!cancelled) setCatalogFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [catalogAttempt, dispatch]);

  /** Requests made per demo. Only the answer to the latest one counts. */
  const loadGenRef = useRef<Map<string, number>>(new Map());
  const loadResult = useCallback((demoId: string) => {
    const gen = (loadGenRef.current.get(demoId) ?? 0) + 1;
    loadGenRef.current.set(demoId, gen);
    const settle = (outcome: Result | "failed") => {
      if (loadGenRef.current.get(demoId) !== gen) return;
      setResults((prev) => ({ ...prev, [demoId]: outcome }));
    };
    setResults(({ [demoId]: _, ...others }) => others);
    api.getDemoResult(demoId).then(settle, () => settle("failed"));
  }, []);
  useEffect(() => {
    catalog?.forEach((demo) => loadResult(demo.id));
  }, [catalog, loadResult]);

  const scenarios = useMemo(
    () =>
      new Map(
        Object.entries(results).map(([id, r]) => [id, r === "failed" ? null : toScenario(r)])
      ),
    [results]
  );

  // The address decides which scene is open, so Back, Forward and shared links work. A scene that is
  // already open keeps its phase: coming back from the analysis page resumes where the user left.
  const activeDemoIdRef = useRef(activeDemoId);
  activeDemoIdRef.current = activeDemoId;
  useEffect(() => {
    if (!catalog) return;
    const wanted = catalog.find((d) => d.id === initialDemoId)?.id ?? null;
    if (wanted === activeDemoIdRef.current) return;
    setReplaying(false);
    dispatch(wanted ? { type: "SELECT_SCENE", demoId: wanted } : { type: "BACK_TO_SELECTION" });
  }, [catalog, initialDemoId, dispatch]);

  const activeDemo = catalog?.find((d) => d.id === activeDemoId) ?? null;
  const scenario = (activeDemoId && scenarios.get(activeDemoId)) || null;

  useEffect(() => {
    if (phase !== "WATCH" || anchorMs !== null || !activeDemoId || !scenario) return;
    dispatch({ type: "SCENE_READY", demoId: activeDemoId, anchorMs: scenario.anchorMs });
  }, [phase, anchorMs, activeDemoId, scenario, dispatch]);

  useEffect(() => {
    if (phase !== "NEXT_SCENE" || nextDemoId === null) return;
    setReplaying(false);
    dispatch({ type: "PROCEED_NEXT_SCENE" });
    navigate(buildGameUrl(nextDemoId));
  }, [phase, nextDemoId, dispatch]);

  // A new screen starts at the top. Its button is gone, so keyboard focus moves to the new content.
  const rootRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef({ phase, activeDemoId });
  useEffect(() => {
    const prev = shownRef.current;
    if (prev.phase === phase && prev.activeDemoId === activeDemoId) return;
    shownRef.current = { phase, activeDemoId };
    const sameCourt =
      prev.activeDemoId === activeDemoId &&
      [prev.phase, phase].every((p) => p === "WATCH" || p === "DECIDE");
    if (!sameCourt) window.scrollTo({ top: 0 });
    if (document.activeElement === document.body) {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, [phase, activeDemoId]);

  const handlePlay = (demoId: string) => {
    setReplaying(false);
    dispatch({ type: "SELECT_SCENE", demoId });
    if (demoId !== initialDemoId) navigate(buildGameUrl(demoId));
  };
  // For a coach "/" is the job list.
  const showSceneList = () => navigate(user ? "/play" : buildGameUrl());
  const handleWatched = useCallback(() => dispatch({ type: "WATCH_COMPLETE" }), [dispatch]);
  const handleChoose = (action: PredictionAction, receiverId?: string | null) =>
    dispatch({ type: "CHOOSE_ACTION", action, receiverId });

  const analysisUrl =
    activeDemoId && scenario
      ? buildAnalysisUrl(activeDemoId, { sceneId: scenario.scene.id, tMs: scenario.anchorMs })
      : "/analysis";

  const renderSelection = () => {
    if (!catalog) {
      return (
        <Center height={320}>
          <Spinner size="lg" label={t.landing.loadingDemo} />
        </Center>
      );
    }
    if (catalog.length === 0) {
      return <EmptyState title={t.landing.emptyDemos} headingLevel={2} />;
    }
    return (
      <>
        {initialDemoId !== null && !catalog.some((d) => d.id === initialDemoId) && (
          <div role="alert">
            <Banner status="warning" title={t.landing.notFoundTitle} />
          </div>
        )}
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {catalog.map((demo) => (
            <SceneCard
              key={demo.id}
              demo={demo}
              scenario={scenarios.get(demo.id) ?? null}
              completed={state.completedDemoIds.includes(demo.id)}
              onPlay={() => handlePlay(demo.id)}
            />
          ))}
        </ul>
      </>
    );
  };

  const renderScene = () => {
    if (activeDemoId && results[activeDemoId] === "failed") {
      return (
        <div role="alert">
          <Banner
            status="error"
            title={t.landing.loadError}
            endContent={
              <Button label={t.landing.retry} onClick={() => loadResult(activeDemoId)} />
            }
          />
        </div>
      );
    }
    if (activeDemoId && results[activeDemoId] && !scenario) {
      return <EmptyState title={t.compare.headlineNone} headingLevel={2} />;
    }
    if (!scenario || watchStartMs === null) {
      return (
        <Center height={420}>
          <Spinner size="lg" label={t.landing.loadingDemo} />
        </Center>
      );
    }
    if (canRevealOutcome(state)) {
      return (
        state.selectedAction && (
          <CompareStage
            scenario={scenario}
            action={state.selectedAction}
            receiverId={state.selectedReceiverId}
            replayNonce={state.replayNonce}
            analysisUrl={analysisUrl}
            onReplay={() => dispatch({ type: "REPLAY_COMPARE" })}
            onChoose={handleChoose}
            onTryAnother={() => dispatch({ type: "RETRY_DECISION" })}
            onNext={() => dispatch({ type: "ENTER_NEXT_SCENE" })}
          />
        )
      );
    }
    return (
      <PlayStage
        key={activeDemoId}
        scenario={scenario}
        watchStartMs={watchStartMs}
        watching={phase === "WATCH"}
        replaying={replaying}
        onWatched={handleWatched}
        onReplaySetup={() => {
          setReplaying(true);
          dispatch({ type: "REPLAY_SETUP" });
        }}
        onChoose={handleChoose}
      />
    );
  };

  const renderBody = () => {
    if (catalogFailed) {
      return (
        <div role="alert">
          <Banner
            status="error"
            title={t.landing.loadError}
            endContent={
              <Button label={t.landing.retry} onClick={() => setCatalogAttempt((n) => n + 1)} />
            }
          />
        </div>
      );
    }

    if (!activeDemo) {
      return (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-4">
            <div className="min-w-0 max-w-2xl">
              <h1 className="heading text-3xl text-ink sm:text-4xl">{t.game.title}</h1>
              <p className="mt-3 text-muted">{t.game.subtitle}</p>
            </div>
            {catalog && catalog.length > 0 && (
              <span
                className="rounded-full border border-rule bg-surface px-3 py-1 text-sm font-semibold tabular-nums text-ink"
                data-testid="game-progress"
              >
                {t.game.progress(state.completedDemoIds.length, catalog.length)}
              </span>
            )}
          </div>
          {renderSelection()}
        </div>
      );
    }

    if (phase === "NEXT_SCENE") {
      // With a scene left, the effect above is already opening it.
      if (nextDemoId !== null) return null;
      return (
        <section
          aria-labelledby="all-done-title"
          className="mx-auto mt-6 flex w-full max-w-2xl flex-col items-center gap-4 rounded-xl border border-rule bg-surface px-5 py-10 text-center"
          data-testid="game-complete"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-action bg-selected px-3 py-1 text-sm font-semibold tabular-nums text-ink">
            <Check className="h-4 w-4" aria-hidden="true" />
            {t.game.progress(state.completedDemoIds.length, state.sceneOrder.length)}
          </span>
          <h1 id="all-done-title" className="heading text-2xl text-ink sm:text-3xl">
            {t.game.allScenesDoneTitle}
          </h1>
          <p className="text-muted">{t.game.allScenesDoneDesc}</p>
          <div className="mt-2 flex w-full flex-wrap justify-center gap-2 sm:gap-3">
            <button
              type="button"
              className="btn btn-primary min-h-[52px] max-sm:w-full"
              onClick={() => {
                dispatch({ type: "RESTART_GAME" });
                showSceneList();
              }}
              data-testid="complete-play-again"
            >
              {t.game.playAgain}
            </button>
            <button
              type="button"
              className="btn min-h-[52px] max-sm:w-full"
              onClick={() => handlePlay(activeDemo.id)}
              data-testid="complete-try-another"
            >
              {t.game.tryAnother}
            </button>
            <AnalysisLink href={analysisUrl} testId="complete-detailed-analysis" />
          </div>
        </section>
      );
    }

    const copy = sceneCopy(activeDemo, t, locale);
    return (
      <div className={`flex flex-col gap-4 ${phase === "COMPARE" ? "" : "game-column"}`}>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              className="btn"
              onClick={showSceneList}
              data-testid="game-back-to-scenes"
            >
              <ArrowLeft className="h-4 w-4 flex-none" aria-hidden="true" />
              {t.game.backToScenes}
            </button>
            <span className="font-semibold text-ink">{activeDemo.matchup}</span>
            {scenario?.handler && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-3 py-1 text-sm text-ink">
                <span className="h-2.5 w-2.5 rounded-full bg-ball" aria-hidden="true" />
                {t.game.ballHandler(nameIn(scenario.handler, locale))}
              </span>
            )}
            <span className="ml-auto text-sm tabular-nums text-muted" data-testid="scene-position">
              {state.sceneOrder.indexOf(activeDemo.id) + 1} / {state.sceneOrder.length}
            </span>
          </div>
          <div className="text-sm text-muted">
            <h1 className="inline font-semibold text-ink">{copy.title}</h1>
            {copy.situation && ` · ${copy.situation}`}
          </div>
        </div>
        {renderScene()}
      </div>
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
          secondaryAction={{ label: t.header.detailedAnalysis, href: analysisUrl }}
        />
      }
    >
      <p className="sr-only" aria-live="polite">
        {phase === "WATCH" && anchorMs !== null && t.game.watchStatus}
        {phase === "DECIDE" && t.game.decisionPrompt}
      </p>
      <div
        ref={rootRef}
        tabIndex={-1}
        className="mx-auto max-w-7xl px-4 pt-3 pb-10 outline-none sm:px-6"
        data-game-phase={phase}
        data-demo-id={activeDemoId ?? undefined}
      >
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
          returnToNotice={returnToNotice}
        />
      )}
    </AppShell>
  );
};
