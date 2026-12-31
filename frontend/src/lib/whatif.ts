import type { FramePosition, Player, PredictionAction, Result, Scene } from "../types/api";

export type XY = [number, number];
export type WhatIfMode = "actual" | PredictionAction;
export const ACTIONS: PredictionAction[] = ["pass", "drive", "shot"];
export const ACTION_LABELS: Record<PredictionAction, string> = { pass: "패스", drive: "돌파", shot: "슛" };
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
}

/** Null when anything is missing or malformed: that action is then unavailable. */
export function getWhatIf(result: Result, scene: Scene | null, action: PredictionAction): WhatIf | null {
  const pred = scene?.prediction;
  const steps = pred?.paths.find((p) => p.action === action)?.positions_m;
  const anchor = scene?.frames.find((f) => f.t_ms === pred?.anchor_ms);
  if (!pred || !anchor?.metrics || steps?.length !== 5) return null;
  if (!steps.every((s) => s.length === 10 && s.every(isXY))) return null;
  const start = pointsInPlayerOrder(result.players, anchor.positions);
  const before = computeSpacing(result.players, start);
  const after = computeSpacing(result.players, steps[4]);
  if (!before || !after) return null;
  return {
    anchorMs: pred.anchor_ms,
    before,
    after,
    tracks: result.players.map((player, i) => ({ player, points: [start[i] as XY, ...steps.map((s) => s[i])] })),
  };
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
