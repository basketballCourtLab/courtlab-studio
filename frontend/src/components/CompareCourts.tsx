import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useLocale, useT } from "../i18n";
import { playerLabel } from "../lib/serverCopy";
import { useMedia } from "../lib/useMedia";
import { ACTIONS, playerName, WHAT_IF_MS, type WhatIf, type XY } from "../lib/whatif";
import {
  computeCourtFocus,
  eligiblePassReceivers,
  nearestDefenderAt,
  sampleBallAt,
  sampleTrackAt,
  type ReferenceReplay,
} from "../lib/whatifEngine";
import { ballHolder } from "../lib/whatifRollout";
import type { Player, PredictionAction, Result } from "../types/api";
import { GameCourt, type GameCourtProps } from "./GameCourt";

export interface CompareCourtsProps {
  result: Result;
  reference: ReferenceReplay;
  chosen: WhatIf;
  action: PredictionAction;
  /** What the reference play went on to do, for its title. */
  referenceAction?: PredictionAction | null;
  /** A new value restarts both courts from the anchor. */
  replayNonce: number;
  onReplay: () => void;
  /** Actions with an alternative to show; the others cannot be picked. */
  availableActions: PredictionAction[];
  /** Teammates to offer while the action is a pass. */
  eligibleReceivers?: Player[];
  selectedReceiverId: string | null;
  onSelectAction: (action: PredictionAction, receiverId?: string | null) => void;
}

type Tracks = ReferenceReplay["tracks"];

type Speed = 0.5 | 1;

/**
 * The one clock both courts are drawn from: 0 to 1000, then it stops. It reads 0 in the very render
 * where runKey changes, so a new choice never flashes its end position.
 */
function useCompareClock(runKey: string) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  // Half speed: one second is too short to follow two courts.
  const [speed, setSpeed] = useState<Speed>(0.5);
  const [stored, setRun] = useState({ key: runKey, elapsedMs: 0, playing: true });
  const run = stored.key === runKey ? stored : { key: runKey, elapsedMs: 0, playing: true };
  const { elapsedMs, playing } = run;

  useEffect(() => {
    if (!playing) return;
    const from = elapsedMs;
    let startedAt: number | null = null;
    let rafId = requestAnimationFrame(function tick(now) {
      startedAt ??= now;
      const passed = Math.min(Math.round(from + (now - startedAt) * speed), WHAT_IF_MS);
      const ended = passed >= WHAT_IF_MS;
      // With reduced motion: stay in place for as long as the playback takes, then the end position.
      const next = { key: runKey, elapsedMs: reduced && !ended ? from : passed, playing: !ended };
      setRun((prev) =>
        prev.key === runKey && (!prev.playing || (prev.elapsedMs === next.elapsedMs && !ended))
          ? prev
          : next
      );
      if (!ended) rafId = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(rafId);
    // Not elapsedMs: it is only where this stretch of playback starts.
  }, [runKey, playing, speed, reduced]);

  return {
    elapsedMs,
    playing,
    speed,
    toggleSpeed: () => setSpeed((s) => (s === 1 ? 0.5 : 1)),
    /** Play at the end starts over. */
    togglePlay: () =>
      setRun({
        key: runKey,
        elapsedMs: !playing && elapsedMs >= WHAT_IF_MS ? 0 : elapsedMs,
        playing: !playing,
      }),
    scrubTo: (ms: number) => setRun({ key: runKey, elapsedMs: ms, playing: false }),
  };
}

/** The way from the anchor until now, split wherever it was not observed. The last piece leads to now. */
function piecesUntil(points: (XY | null)[], elapsedMs: number): XY[][] {
  const passed = Math.floor((elapsedMs / WHAT_IF_MS) * (points.length - 1)) + 1;
  const pieces: XY[][] = [[]];
  for (const p of [...points.slice(0, passed), sampleTrackAt(points, elapsedMs)]) {
    if (p) pieces[pieces.length - 1].push(p);
    else pieces.push([]);
  }
  return pieces;
}

const trailsUntil = (tracks: Tracks, elapsedMs: number): NonNullable<GameCourtProps["trails"]> =>
  tracks.flatMap(({ player, points }) =>
    piecesUntil(points, elapsedMs)
      .filter((piece) => piece.length > 1)
      .map((piece) => ({ playerId: player.id, role: player.role, points: piece }))
  );

/** Who has the ball, judged from where it is. Null while it is in flight or an attacker is unobserved. */
function holderId(players: Player[], positions: (XY | null)[], ball: XY): string | null {
  const attackers = players.flatMap((player, i) =>
    player.role === "attack" ? [{ player, xy: positions[i] }] : []
  );
  const points = attackers.flatMap((a) => (a.xy ? [a.xy] : []));
  if (points.length !== 5 || attackers.length !== 5) return null;
  const holder = ballHolder(points, ball);
  return holder === null ? null : attackers[holder].player.id;
}

function CourtHeader({ title, badge, solid }: { title: string; badge: string; solid: boolean }) {
  return (
    <figcaption className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 md:self-end">
      <h3 className="subheading min-w-0 text-base text-ink">{title}</h3>
      <span
        className={`rounded border px-1.5 py-0.5 text-xs font-semibold text-ink ${
          solid ? "border-action bg-selected" : "border-dashed border-rule bg-surface"
        }`}
      >
        {badge}
      </span>
    </figcaption>
  );
}

/** The same second twice, side by side: the play as it went, and the play the user chose. */
export function CompareCourts({
  result,
  reference,
  chosen,
  action,
  referenceAction = null,
  replayNonce,
  onReplay,
  availableActions,
  eligibleReceivers = [],
  selectedReceiverId,
  onSelectAction,
}: CompareCourtsProps) {
  const t = useT();
  const locale = useLocale();
  const { players } = result;
  const { anchorMs } = reference;
  const { elapsedMs, playing, speed, toggleSpeed, togglePlay, scrubTo } = useCompareClock(
    JSON.stringify([result.job_id, anchorMs, action, selectedReceiverId, replayNonce])
  );
  const nameOf = (player: Player) =>
    playerName({ ...player, label: playerLabel(player.label, locale) });

  const actorId = chosen.cast?.actor.id ?? null;
  const receiver = action === "pass" ? chosen.cast?.receiver ?? null : null;
  const receiverId = action === "pass" ? receiver?.id ?? selectedReceiverId : null;
  const fictional =
    result.data_source === "fictional_curated_demo" || result.data_source === "synthetic";

  const sample = (tracks: Tracks) => tracks.map((track) => sampleTrackAt(track.points, elapsedMs));
  const referencePositions = sample(reference.tracks);
  const referenceBall = reference.ballTrack && sampleTrackAt(reference.ballTrack, elapsedMs);
  const chosenPositions = sample(chosen.tracks);
  const chosenBall = sampleBallAt(chosen, action, result, elapsedMs);
  // Without a ball path only this much is known: the actor starts with it, and keeps it on a drive.
  const assumedHolder =
    !chosen.ballTrack && (action === "drive" || elapsedMs === 0) ? actorId : null;

  /** Who the choice is about. Followed on both courts, so the two distances can be compared. */
  const focusPlayerId = action === "pass" ? receiverId : actorId;
  const courtFocus = computeCourtFocus([
    ...[...reference.tracks, ...chosen.tracks].map((track) => track.points),
    reference.ballTrack ?? [],
    chosen.ballTrack ?? [],
  ]);

  const referenceTitle = referenceAction
    ? `${t.game.leftCourtTitle} · ${t.game.action[referenceAction]}`
    : t.game.leftCourtTitle;
  const chosenTitle =
    action !== "pass"
      ? t.game.rightCourtWithAction(t.game.action[action])
      : receiver
        ? t.game.rightCourtPassTo(nameOf(receiver))
        : t.game.rightCourtWithAction(t.game.action.pass);

  const selectAction = (next: PredictionAction) =>
    next === "pass"
      ? onSelectAction(
          next,
          receiverId ?? eligiblePassReceivers(result, anchorMs)?.defaultReceiverId ?? null
        )
      : onSelectAction(next);

  const shared = {
    players,
    trailLeadId: actorId,
    highlightPlayerId: focusPlayerId,
    focus: courtFocus,
    "data-elapsed-ms": Math.round(elapsedMs),
    "data-anchor-ms": anchorMs,
  };
  /** What a court draws on top of the players. `ball` is null unless a verified one is known now. */
  const story = (
    tracks: Tracks,
    positions: (XY | null)[],
    ball: XY | null,
    ballTrack: (XY | null)[] | null | undefined
  ) => ({
    trails: trailsUntil(tracks, elapsedMs),
    startPositions: tracks.map((track) => track.points[0] ?? null),
    focusGap: nearestDefenderAt(players, positions, focusPlayerId),
    ballTrail: ball && ballTrack ? piecesUntil(ballTrack, elapsedMs).at(-1) : undefined,
  });
  // Header, court and note share rows, so the courts line up when only one title wraps.
  const figure = "flex min-w-0 flex-col gap-2 md:row-span-3 md:grid md:grid-rows-subgrid";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-1 gap-x-4 gap-y-5 md:grid-cols-2 md:gap-y-2">
        <figure className={figure}>
          <CourtHeader
            title={referenceTitle}
            badge={fictional ? t.game.referenceLabelFictional : t.game.referenceLabelObserved}
            solid={!fictional}
          />
          <GameCourt
            {...shared}
            {...story(reference.tracks, referencePositions, referenceBall, reference.ballTrack)}
            positions={referencePositions}
            ball={referenceBall}
            handlerId={referenceBall && holderId(players, referencePositions, referenceBall)}
            ariaLabel={referenceTitle}
            data-testid="compare-court-reference"
          />
        </figure>

        <figure className={figure}>
          <CourtHeader
            title={chosenTitle}
            badge={
              chosen.source === "validated_model"
                ? t.game.alternativeLabelModel
                : t.game.alternativeLabelRule
            }
            solid={chosen.source === "validated_model"}
          />
          <GameCourt
            {...shared}
            {...story(chosen.tracks, chosenPositions, chosenBall, chosen.ballTrack)}
            positions={chosenPositions}
            ball={chosenBall}
            handlerId={chosenBall ? holderId(players, chosenPositions, chosenBall) : assumedHolder}
            selectedReceiverId={receiverId}
            ariaLabel={chosenTitle}
            data-testid="compare-court-chosen"
          />
          {!chosen.ballTrack && <p className="text-xs text-muted">{t.game.noBallPathNote}</p>}
        </figure>
      </div>

      <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-rule bg-surface p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            className="btn btn-primary max-sm:w-full"
            onClick={onReplay}
            data-testid="compare-replay-btn"
          >
            <RotateCcw className="h-4 w-4 flex-none" aria-hidden="true" />
            {t.game.replayBoth}
          </button>
          <button
            type="button"
            className="btn max-sm:flex-1"
            onClick={togglePlay}
            data-testid="compare-play-btn"
          >
            {playing ? (
              <Pause className="h-4 w-4 flex-none" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 flex-none" aria-hidden="true" />
            )}
            {playing ? t.stage.pause : t.stage.play}
          </button>
          <button
            type="button"
            className="btn tabular-nums"
            onClick={toggleSpeed}
            aria-label={t.stage.speedLabel(speed)}
            title={t.stage.speedTip}
            data-testid="compare-speed-btn"
          >
            {speed}×
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3 max-sm:basis-full">
            <input
              type="range"
              className="studio-slider min-w-0 flex-1"
              min={0}
              max={WHAT_IF_MS}
              step={1}
              value={Math.round(elapsedMs)}
              onChange={(e) => scrubTo(Number(e.target.value))}
              aria-label={t.stage.timelineLabel}
              aria-valuetext={`+${(elapsedMs / 1000).toFixed(2)} s`}
              data-testid="compare-scrubber"
            />
            <span
              className="whitespace-nowrap text-sm font-semibold tabular-nums text-ink"
              data-testid="compare-elapsed"
              data-elapsed-ms={Math.round(elapsedMs)}
            >
              {/* Rounded down: it reads +1.0 only once both courts have stopped. */}
              +{(Math.floor(elapsedMs / 100) / 10).toFixed(1)} s{" "}
              <span className="font-normal text-muted">/ +1.0 s</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule pt-3">
          <span className="text-sm text-muted" aria-hidden="true">
            {t.game.switchChoiceLabel}
          </span>
          <div role="group" aria-label={t.game.switchChoiceLabel} className="flex flex-wrap gap-1">
            {ACTIONS.map((a) => (
              <button
                key={a}
                type="button"
                className="pick disabled:cursor-not-allowed disabled:opacity-50"
                aria-pressed={a === action}
                disabled={!availableActions.includes(a)}
                onClick={() => selectAction(a)}
              >
                {t.game.action[a]}
              </button>
            ))}
          </div>
          {action === "pass" && eligibleReceivers.length > 0 && (
            <div role="group" aria-label={t.game.passTargetLabel} className="flex flex-wrap gap-1">
              {eligibleReceivers.map((player) => (
                <button
                  key={player.id}
                  type="button"
                  className="pick min-w-11 border border-rule"
                  aria-pressed={player.id === receiverId}
                  aria-label={t.game.choosePass(nameOf(player))}
                  onClick={() => onSelectAction("pass", player.id)}
                >
                  {nameOf(player)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
