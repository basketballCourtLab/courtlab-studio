import type { TranslationDict } from "../i18n/ko";
import type { FramePosition, Player, PredictionAction, Result, Scene } from "../types/api";
import {
  ballHolder,
  defaultReceiver,
  hoopFor,
  rollout,
  ROLLOUT_MODEL,
  type RolloutInput,
} from "./whatifRollout";

export type XY = [number, number];
export type WhatIfMode = "actual" | PredictionAction;
export const ACTIONS: PredictionAction[] = ["pass", "drive", "shot"];
export const WHAT_IF_MS = 1000;
/** Absorbs rounding of video.currentTime. */
export const ANCHOR_TOLERANCE_MS = 40;

const isXY = (p: unknown): p is XY =>
  Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n));

/** Backend _compute_metrics rounds to 3 decimals; match it so displayed values agree. */
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export interface Openness { player: Player; defender: Player; from: XY; to: XY; distance: number }
export interface Spacing { attackWidth: number; defenseWidth: number; meanNearest: number; openness: Openness[]; mostOpen: Openness }

/** Same formulas as backend _compute_metrics. points follows players order. Null unless all are known. */
export function computeSpacing(players: Player[], points: (XY | null | undefined)[]): Spacing | null {
  if (players.length !== 10 || points.length !== 10 || !points.every(isXY)) return null;
  const all = players.map((player, i) => ({ player, xy: points[i] as XY }));
  const attack = all.filter((p) => p.player.role === "attack");
  const defense = all.filter((p) => p.player.role === "defense");
  if (attack.length !== 5 || defense.length !== 5) return null;
  const width = (list: typeof all) => {
    const ys = list.map((p) => p.xy[1]);
    return Math.max(...ys) - Math.min(...ys);
  };
  const openness = attack.map((a) => {
    const near = defense
      .map((d) => ({ d, distance: Math.hypot(a.xy[0] - d.xy[0], a.xy[1] - d.xy[1]) }))
      .reduce((best, c) => (c.distance < best.distance ? c : best));
    return { player: a.player, defender: near.d.player, from: a.xy, to: near.d.xy, distance: near.distance };
  });
  return {
    attackWidth: round3(width(attack)),
    defenseWidth: round3(width(defense)),
    meanNearest: round3(openness.reduce((sum, o) => sum + o.distance, 0) / 5),
    openness,
    mostOpen: openness.reduce((best, o) => (o.distance > best.distance ? o : best)),
  };
}

export function pointsInPlayerOrder(players: Player[], positions: FramePosition[]): (XY | null)[] {
  const byId = new Map(positions.map((p) => [p.player_id, p.xy_m]));
  return players.map((p) => byId.get(p.id) ?? null);
}

export interface WhatIf {
  anchorMs: number;
  before: Spacing;
  after: Spacing;
  /** One track per player: [anchor, +0.2s, +0.4s, +0.6s, +0.8s, +1.0s] */
  tracks: { player: Player; points: XY[] }[];
  /** Null for paths that came with the result rather than from a moment the user chose. */
  cast: Cast | null;
}

/** When, and to whom. Who is not a choice: it is whoever has the ball at that moment. */
export interface WhatIfChoice {
  anchorMs: number;
  /** Null: the most open teammate. Used by passes only. */
  receiverId: string | null;
}

export interface Cast { actor: Player; receiver: Player }

/** A moment a What-if can start from. */
export interface Moment { anchorMs: number; holder: Player; input: RolloutInput }

/** Null when the ball is in flight, positions are missing, or this result has no rollout rules. */
export function momentAt(result: Result, tMs: number): Moment | null {
  const { players } = result;
  if (players.length !== 10) return null;
  if (!players.every((p, i) => p.role === (i < 5 ? "attack" : "defense"))) return null;

  const frames = result.scenes.flatMap((s) => s.frames);
  const pred = result.scenes.find((s) => s.prediction?.model_version === ROLLOUT_MODEL)?.prediction;
  const setUp = frames.find((f) => f.t_ms === pred?.anchor_ms);
  if (!pred || !setUp) return null;
  const attackers = pointsInPlayerOrder(players, setUp.positions).slice(0, 5);
  if (!attackers.every(isXY)) return null;

  let k = -1;
  frames.forEach((f, i) => {
    if (f.t_ms <= tMs) k = i;
  });
  if (k < 1) return null;
  const [prev, frame] = [frames[k - 1], frames[k]];
  if (tMs - frame.t_ms > pred.step_ms || frame.t_ms - prev.t_ms !== pred.step_ms) return null;

  const before = pointsInPlayerOrder(players, prev.positions);
  const anchor = pointsInPlayerOrder(players, frame.positions);
  const ball = frame.ball_xy_m;
  if (!before.every(isXY) || !anchor.every(isXY) || !isXY(ball)) return null;
  const holder = ballHolder(anchor, ball);
  if (holder === null) return null;
  return {
    anchorMs: frame.t_ms,
    holder: players[holder],
    input: { before, anchor, ball, hoop: hoopFor(attackers) },
  };
}

/** "23 James" -> "James"; a label that is only a number stays as it is. */
export const playerName = (player: Player): string => player.label.replace(/^#?\d+\s+/, "");

/** "What if James passed to Love?" in the language of `t`. */
export function castQuestion(cast: Cast, action: PredictionAction, t: TranslationDict): string {
  const actor = playerName(cast.actor);
  return action === "pass"
    ? t.question.pass(actor, playerName(cast.receiver))
    : t.question[action](actor);
}

/** Room around the player with the ball next: the receiver of a pass, else the actor. */
export function keyOpenness(whatIf: WhatIf, action: PredictionAction) {
  if (!whatIf.cast) return null;
  const player = action === "pass" ? whatIf.cast.receiver : whatIf.cast.actor;
  const of = (s: Spacing) => s.openness.find((o) => o.player.id === player.id)?.distance;
  const before = of(whatIf.before);
  const after = of(whatIf.after);
  return before === undefined || after === undefined ? null : { player, before, after };
}

const between = (a: XY, b: XY, k: number): XY => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

/** Where a track is `seconds` after the anchor, between its 0.2s points. */
export function trackAt(points: XY[], seconds: number): XY {
  const at = Math.min(Math.max((seconds * 1000 * (points.length - 1)) / WHAT_IF_MS, 0), points.length - 1);
  const i = Math.min(Math.floor(at), points.length - 2);
  return between(points[i], points[i + 1], at - i);
}

/**
 * A ball to draw while a What-if plays. The rollout only moves players, so this is an
 * illustration: passed or shot at a typical speed, or carried on a drive.
 */
export function assumedBallAt(whatIf: WhatIf, action: PredictionAction, input: RolloutInput, seconds: number): XY | null {
  const pointsOf = (player?: Player) => whatIf.tracks.find((t) => t.player.id === player?.id)?.points;
  const actor = pointsOf(whatIf.cast?.actor);
  const receiver = pointsOf(whatIf.cast?.receiver);
  if (!actor || !receiver) return null;
  const { ball, hoop } = input;
  const hand: XY = [ball[0] - actor[0][0], ball[1] - actor[0][1]];
  const inHand = (points: XY[], t: number): XY => {
    const [x, y] = trackAt(points, t);
    return [x + hand[0], y + hand[1]];
  };
  const flight = (to: XY, metresPerSecond: number) =>
    Math.min(Math.max(Math.hypot(to[0] - ball[0], to[1] - ball[1]) / metresPerSecond, 0.3), 1);

  if (action === "drive") return inHand(actor, seconds);
  if (action === "shot") return between(ball, hoop, Math.min(seconds / flight(hoop, 9), 1));
  const lands = flight(receiver[0], 11);
  return seconds < lands
    ? between(ball, inHand(receiver, lands), seconds / lands)
    : inHand(receiver, seconds);
}

function buildWhatIf(
  players: Player[],
  anchorMs: number,
  start: (XY | null)[],
  steps: XY[][],
  cast: Cast | null
): WhatIf | null {
  const before = computeSpacing(players, start);
  const after = computeSpacing(players, steps[4]);
  if (!before || !after) return null;
  return {
    anchorMs,
    before,
    after,
    tracks: players.map((player, i) => ({ player, points: [start[i] as XY, ...steps.map((s) => s[i])] })),
    cast,
  };
}

/** What-if from a moment the user chose, computed in the browser. */
export function getChosenWhatIf(result: Result, action: PredictionAction, choice: WhatIfChoice): WhatIf | null {
  const moment = momentAt(result, choice.anchorMs);
  if (!moment) return null;
  const { players } = result;
  const actor = players.indexOf(moment.holder);
  const chosen = players.findIndex((p, i) => i < 5 && i !== actor && p.id === choice.receiverId);
  const receiver = chosen >= 0 ? chosen : defaultReceiver(moment.input, actor);
  const steps = rollout(moment.input, action, actor, receiver);
  return buildWhatIf(players, moment.anchorMs, moment.input.anchor, steps, {
    actor: players[actor],
    receiver: players[receiver],
  });
}

/** Paths stored in the result. Null when anything is missing or malformed: that action is then unavailable. */
export function getWhatIf(result: Result, scene: Scene | null, action: PredictionAction): WhatIf | null {
  const pred = scene?.prediction;
  const steps = pred?.paths.find((p) => p.action === action)?.positions_m;
  const anchor = scene?.frames.find((f) => f.t_ms === pred?.anchor_ms);
  if (!pred || !anchor?.metrics || steps?.length !== 5) return null;
  if (!steps.every((s) => s.length === 10 && s.every(isXY))) return null;
  return buildWhatIf(
    result.players,
    pred.anchor_ms,
    pointsInPlayerOrder(result.players, anchor.positions),
    steps,
    null
  );
}

export const availableActions = (result: Result, scene: Scene | null): PredictionAction[] =>
  ACTIONS.filter((a) => getWhatIf(result, scene, a) !== null);

/** The current scene if it has a What-if, else the next one that does, else the first. */
export function findDecisionScene(result: Result, scene: Scene | null): Scene | null {
  const usable = result.scenes.filter((s) => availableActions(result, s).length > 0);
  return usable.find((s) => s.id === scene?.id)
    ?? usable.find((s) => s.start_ms >= (scene?.end_ms ?? 0))
    ?? usable[0] ?? null;
}

export type SpaceStatus = "open" | "moderate" | "tight";

/** Whole centimetres. Labels, deltas and ranking all use this, so they agree with the number shown. */
export const toCm = (m: number): number => Math.round(m * 100 + 1e-6);
export const formatM = (m: number): string => `${(toCm(m) / 100).toFixed(2)} m`;

const statusFor = (m: number, open: number, tight: number): SpaceStatus =>
  toCm(m) >= open ? "open" : toCm(m) >= tight ? "moderate" : "tight";
/** Average of the five attackers. */
export const teamStatus = (m: number) => statusFor(m, 270, 200);
/** One attacker. */
export const playerStatus = (m: number) => statusFor(m, 300, 180);

export const COMPARE_MAX_M = 4.5;

export interface ActualAfter { points: XY[]; spacing: Spacing }

/** Observed frame exactly 1s after the anchor. Null if missing, incomplete, or without metrics. */
export function getActualAfter(result: Result, anchorMs: number): ActualAfter | null {
  const frame = result.scenes.flatMap((s) => s.frames).find((f) => f.t_ms === anchorMs + WHAT_IF_MS);
  if (!frame?.metrics) return null;
  const points = pointsInPlayerOrder(result.players, frame.positions);
  const spacing = computeSpacing(result.players, points);
  return spacing && { points: points as XY[], spacing };
}

export interface Outcome {
  mode: WhatIfMode;
  /** At +1.0s. Null: unavailable. */
  spacing: Spacing | null;
  /** cm vs the real +1.0s; for "actual", vs the anchor. */
  deltaCm: number | null;
  widest: boolean;
  receiver: Player | null;
}
export interface Comparison {
  anchorMs: number;
  before: Spacing;
  actual: ActualAfter | null;
  /** Always actual, pass, drive, shot. */
  outcomes: Outcome[];
}

/** choice null: the scene's stored paths. */
export function buildComparison(result: Result, scene: Scene | null, choice: WhatIfChoice | null): Comparison | null {
  const runs = ACTIONS.map((a) => (choice ? getChosenWhatIf(result, a, choice) : getWhatIf(result, scene, a)));
  const first = runs.find((r) => r !== null);
  if (!first) return null;
  const actual = getActualAfter(result, first.anchorMs);
  const spacings = [actual?.spacing ?? null, ...runs.map((r) => r?.after ?? null)];
  const best = Math.max(...spacings.map((s) => (s ? toCm(s.meanNearest) : -1)));
  const outcomes = (["actual", ...ACTIONS] as WhatIfMode[]).map((mode, i): Outcome => {
    const spacing = spacings[i];
    const base = mode === "actual" ? first.before : actual?.spacing;
    return {
      mode,
      spacing,
      deltaCm: spacing && base ? toCm(spacing.meanNearest) - toCm(base.meanNearest) : null,
      widest: spacing !== null && toCm(spacing.meanNearest) === best,
      receiver: mode === "pass" ? runs[0]?.cast?.receiver ?? null : null,
    };
  });
  return { anchorMs: first.anchorMs, before: first.before, actual, outcomes };
}

/** Widest simulated action, skipping what really happened when that is known. */
export function defaultAction(c: Comparison, observed?: PredictionAction): PredictionAction | null {
  const usable = c.outcomes.filter((o) => o.mode !== "actual" && o.spacing);
  const others = usable.filter((o) => o.mode !== observed);
  const pool = others.length > 0 ? others : usable;
  if (pool.length === 0) return null;
  return pool.reduce((a, b) => (toCm(b.spacing!.meanNearest) > toCm(a.spacing!.meanNearest) ? b : a))
    .mode as PredictionAction;
}

export function formatDeltaText(o: Outcome, t: TranslationDict): string {
  if (o.deltaCm === null) return t.compare.deltaNone;
  const m = (Math.abs(o.deltaCm) / 100).toFixed(2);
  if (o.mode === "actual") {
    return t.compare.deltaActual(`${o.deltaCm > 0 ? "+" : o.deltaCm < 0 ? "-" : ""}${m}`);
  }
  if (Math.abs(o.deltaCm) <= 5) return t.compare.deltaSimilar;
  return o.deltaCm > 0 ? t.compare.deltaMore(m) : t.compare.deltaLess(m);
}

export function formatComparisonHeadline(c: Comparison, t: TranslationDict): string {
  const known = c.outcomes.filter((o) => o.spacing);
  const top = known.filter((o) => o.widest);
  if (top.length === 0) return t.compare.headlineNone;
  const mean = top[0].spacing!.meanNearest;
  const names = t.compare.joinNames(top.map((o) => t.compare.quoteName(t.mode[o.mode])));
  const lead = t.compare.headlineLead(known.length, names, formatM(mean), t.space[teamStatus(mean)]);
  if (!c.actual || top.some((o) => o.mode === "actual")) return lead;
  const real = c.actual.spacing.meanNearest;
  const realStatus = t.space[teamStatus(real)];
  const gap = toCm(mean) - toCm(real);
  const tail = gap <= 5
    ? t.compare.headlineSimilar(formatM(real), realStatus)
    : t.compare.headlineMore(formatM(real), realStatus, (gap / 100).toFixed(2));
  // Japanese and Chinese sentences are not separated by a space.
  return lead + (lead.endsWith("。") ? "" : " ") + tail;
}
