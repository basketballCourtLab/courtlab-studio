import type { Frame, Player, PredictionAction, Result, Scene } from "../types/api";
import {
  ACTIONS,
  getChosenWhatIf,
  hasVerifiedBall,
  momentAt,
  pointsInPlayerOrder,
  WHAT_IF_MS,
  type WhatIf,
  type WhatIfChoice,
  type XY,
} from "./whatif";
import { defaultReceiver } from "./whatifRollout";

const STEP_MS = 200;
const SAMPLES = WHAT_IF_MS / STEP_MS + 1;

export interface ReferenceReplay {
  anchorMs: number;
  /** Six samples at 0.0s, +0.2s, +0.4s, +0.6s, +0.8s, +1.0s; null where unobserved. */
  tracks: { player: Player; points: (XY | null)[] }[];
  /** Six verified ball samples matching tracks, or null when ball is unverified/unavailable. */
  ballTrack: (XY | null)[] | null;
}

/** Where alternatives come from. The game only knows this interface, so a model can replace the rules. */
export interface WhatIfRolloutEngine {
  readonly id: string;
  resolveAlternative(
    result: Result,
    scene: Scene,
    action: PredictionAction,
    choice: WhatIfChoice
  ): WhatIf | null;
  resolveReference(result: Result, anchorMs: number): ReferenceReplay | null;
}

const framesOf = (result: Result): Frame[] => result.scenes.flatMap((s) => s.frames);

const known = (p: XY | null | undefined): XY | null =>
  p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? p : null;

const playersIn = (result: Result, frame: Frame): (XY | null)[] =>
  pointsInPlayerOrder(result.players, frame.positions).map(known);

/** Null next to a gap: a missing observation is never filled in. */
const between = (a: XY | null, b: XY | null, k: number): XY | null =>
  a && b ? [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] : null;

export const defaultWhatIfEngine: WhatIfRolloutEngine = {
  id: "stored-or-rule-based",

  resolveAlternative(result, _scene, action, choice) {
    const whatIf = getChosenWhatIf(result, action, choice);
    // A moment between frames snaps back to a frame, which would no longer match the reference.
    return whatIf?.anchorMs === choice.anchorMs ? whatIf : null;
  },

  resolveReference(result, anchorMs) {
    const byTime = new Map(framesOf(result).map((f) => [f.t_ms, f]));
    if (!byTime.has(anchorMs)) return null;
    const frames = Array.from({ length: SAMPLES }, (_, i) => byTime.get(anchorMs + i * STEP_MS));
    const positions = frames.map((f) => (f ? playersIn(result, f) : null));
    const ball = hasVerifiedBall(result) ? frames.map((f) => known(f?.ball_xy_m)) : [];
    return {
      anchorMs,
      tracks: result.players.map((player, i) => ({
        player,
        points: positions.map((p) => p?.[i] ?? null),
      })),
      ballTrack: ball.some((p) => p !== null) ? ball : null,
    };
  },
};

/** Observed play at any moment, between 200ms frames. Null outside the frames or across a gap. */
export function interpolateFrameAt(
  result: Result,
  tMs: number
): { positions: (XY | null)[]; ball: XY | null } | null {
  const frames = framesOf(result);
  let i = -1;
  frames.forEach((f, n) => {
    if (f.t_ms <= tMs) i = n;
  });
  if (i < 0) return null;
  const from = frames[i];
  const verified = hasVerifiedBall(result);
  const start = playersIn(result, from);
  const startBall = verified ? known(from.ball_xy_m) : null;
  if (from.t_ms === tMs) return { positions: start, ball: startBall };

  const to = frames[i + 1];
  if (!to || to.t_ms - from.t_ms !== STEP_MS) return null;
  const k = (tMs - from.t_ms) / STEP_MS;
  const end = playersIn(result, to);
  return {
    positions: start.map((p, n) => between(p, end[n], k)),
    ball: between(startBall, verified ? known(to.ball_xy_m) : null, k),
  };
}

/** An evenly spaced track at elapsedMs, held at both ends. Null at a gap and anywhere next to one. */
export function sampleTrackAt(
  points: (XY | null)[],
  elapsedMs: number,
  durationMs = WHAT_IF_MS
): XY | null {
  const last = points.length - 1;
  const at = Math.min(Math.max((elapsedMs / durationMs) * last, 0), last);
  const i = Math.floor(at);
  const from = points[i] ?? null;
  return at === i ? from : between(from, points[i + 1], at - i);
}

/** Which part of the court to draw. The half views reach 2 m past the halfway line. */
export type CourtFocus = "full" | "left" | "right";

/** Half a metre inside the edge of a half view, so a whole token fits. */
const FOCUS_LIMIT_M = 1.5;

/** The half that holds every known position, else the full court. Courts shown together must share one. */
export function computeCourtFocus(positionSets: readonly (readonly (XY | null)[])[]): CourtFocus {
  const xs = positionSets.flatMap((set) => set.flatMap((p) => (p && Number.isFinite(p[0]) ? [p[0]] : [])));
  if (xs.length === 0) return "full";
  if (xs.every((x) => x >= -FOCUS_LIMIT_M)) return "right";
  if (xs.every((x) => x <= FOCUS_LIMIT_M)) return "left";
  return "full";
}

export interface DefenderGap {
  attackerId: string;
  defenderId: string;
  attackerXY: XY;
  defenderXY: XY;
  distanceM: number;
}

/**
 * The defender closest to an attacker. `positions` is in `players` order. Null unless the attacker
 * and all five defenders are observed: the missing one could be the closest.
 */
export function nearestDefenderAt(
  players: Player[],
  positions: (XY | null)[],
  attackerId: string | null
): DefenderGap | null {
  const at = players.findIndex((p) => p.id === attackerId && p.role === "attack");
  const attackerXY = known(positions[at]);
  if (!attackerXY) return null;
  const defenders = players.flatMap((player, i) => {
    const xy = player.role === "defense" ? known(positions[i]) : null;
    return xy ? [{ player, xy, distanceM: Math.hypot(xy[0] - attackerXY[0], xy[1] - attackerXY[1]) }] : [];
  });
  if (defenders.length !== 5) return null;
  const nearest = defenders.reduce((best, d) => (d.distanceM < best.distanceM ? d : best));
  return {
    attackerId: players[at].id,
    defenderId: nearest.player.id,
    attackerXY,
    defenderXY: nearest.xy,
    distanceM: nearest.distanceM,
  };
}

/**
 * The alternative's ball, only as far as its path provides one. Unlike assumedBallAt, nothing is
 * illustrated for an action whose path has no ball.
 */
export function sampleBallAt(
  whatIf: WhatIf,
  _action: PredictionAction,
  result: Result,
  elapsedMs: number
): XY | null {
  if (!hasVerifiedBall(result) || !whatIf.ballTrack) return null;
  return sampleTrackAt(whatIf.ballTrack, elapsedMs);
}

/** Who can pass to whom at a frame. Null when nobody is known to have the ball there. */
export function eligiblePassReceivers(
  result: Result,
  anchorMs: number
): { handler: Player; receivers: Player[]; defaultReceiverId: string | null } | null {
  const moment = momentAt(result, anchorMs);
  if (!moment || moment.anchorMs !== anchorMs) return null;
  const { players } = result;
  const handler = moment.holder;
  const receivers = players.filter((p) => p.role === "attack" && p.id !== handler.id);
  const stored = result.scenes
    .find((s) => s.prediction?.anchor_ms === anchorMs)
    ?.prediction?.paths.find((p) => p.action === "pass")?.target_player_id;
  const fallback = players[defaultReceiver(moment.input, players.indexOf(handler))];
  return {
    handler,
    receivers,
    defaultReceiverId: (receivers.find((p) => p.id === stored) ?? fallback).id,
  };
}

/** What can be chosen at a decision: every option here has an alternative to compare. */
export function decisionOptions(
  result: Result,
  scene: Scene,
  anchorMs: number,
  engine: WhatIfRolloutEngine = defaultWhatIfEngine
): { receivers: Player[]; actions: PredictionAction[] } {
  const resolves = (action: PredictionAction, receiverId: string | null) =>
    engine.resolveAlternative(result, scene, action, { anchorMs, receiverId }) !== null;
  const receivers = (eligiblePassReceivers(result, anchorMs)?.receivers ?? []).filter((p) =>
    resolves("pass", p.id)
  );
  return {
    receivers,
    actions: ACTIONS.filter(
      (action) => (action === "pass" && receivers.length > 0) || resolves(action, null)
    ),
  };
}
