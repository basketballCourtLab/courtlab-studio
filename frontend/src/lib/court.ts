import type { ActionKey, FramePlayers, Point, SceneDetail, ViewMode } from "../types/studio";
import { ACTION_IDX, ANCHOR_TIMELINE_IDX, isValidPoint } from "./spacing";

type XY = [number, number];

// --- One direction of attack --------------------------------------------------
//
// Tracking coordinates keep the real direction of play, so about half of the
// possessions attack the right hoop. `meta.event_location` is already turned to
// attack the left hoop. Scenes are turned once, when they are loaded, so that
// every possession attacks the left hoop (-12.425, 0).

const turn = (p: Point): Point => (isValidPoint(p) ? [-p[0], -p[1]] : p);
const turnFrame = (frame: FramePlayers): FramePlayers => frame.map(turn);
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** How far the event may be from the actor 0.2 s earlier and still settle the direction. */
const EVENT_MATCH_M = 3;

function attacksRight(scene: SceneDetail): boolean {
  const anchor = scene.actual?.[0] ?? [];
  const actor = scene.actual_actor_slot != null ? anchor[scene.actual_actor_slot] : null;
  const event = scene.meta?.event_location;
  if (isValidPoint(actor) && isValidPoint(event)) {
    const same = dist(actor, event);
    const turned = dist([-actor[0], -actor[1]], event);
    if (Math.min(same, turned) < EVENT_MATCH_M) {
      // A backcourt event sits on the half the team is leaving.
      const eventAttacksRight = event[0] >= 0 && scene.meta.region !== "backcourt";
      return turned < same ? !eventAttacksRight : eventAttacksRight;
    }
  }
  const xs = anchor.slice(0, 5).filter(isValidPoint).map((p) => p[0]);
  return xs.reduce((sum, x) => sum + x, 0) > 0;
}

export function normalizeScene(scene: SceneDetail): SceneDetail {
  const right = attacksRight(scene);
  const out: SceneDetail = right
    ? {
        ...scene,
        actual: scene.actual.map(turnFrame),
        history: scene.history?.map(turnFrame),
        paths: scene.paths.map((path) => path.map(turnFrame)) as SceneDetail["paths"],
        all_mode_paths: scene.all_mode_paths?.map((modes) => modes.map((path) => path.map(turnFrame))),
      }
    : scene;

  const event = scene.meta?.event_location;
  const actor = out.actual_actor_slot != null ? out.actual?.[0]?.[out.actual_actor_slot] : null;
  if (!isValidPoint(event) || !isValidPoint(actor)) return out;
  const turnedEvent: XY = [-event[0], -event[1]];
  if (dist(event, actor) <= dist(turnedEvent, actor)) return out;
  return { ...out, meta: { ...out.meta, event_location: turnedEvent } };
}

// --- Drawing coordinates, in centimeters --------------------------------------
//
// Positive y is the left side of a team attacking the left hoop. The region
// names ("left corner three") and the recorded drive directions both agree.

export const COURT_L = 2800;
export const COURT_W = 1500;

export type Project = (p: XY) => XY;
/** Whole court on its side, attacking the hoop on the left. */
export const landscape: Project = ([x, y]) => [(x + 14) * 100, (7.5 + y) * 100];
/** Court standing up, attacking the hoop at the top. */
export const portrait: Project = ([x, y]) => [(7.5 - y) * 100, (x + 14) * 100];

/** How far from the attacked baseline anybody was tracked, in centimeters. */
export function deepestPoint(scene: SceneDetail): number {
  const seen = [...(scene.history ?? []), ...scene.actual].flat().filter(isValidPoint);
  return Math.max(0, ...seen.map((p) => (p[0] + 14) * 100));
}

/** Half a court, or more when somebody stands beyond the half-court line. */
export function courtDepth(scene: SceneDetail): number {
  return Math.min(COURT_L, Math.max(COURT_L / 2, Math.ceil(deepestPoint(scene)) + 70));
}

/** Markings at the left end of a court lying down. Turned 180 degrees they are the right end. */
export const COURT_END = {
  key: { x: 0, y: 505, width: 580, height: 490 },
  lines: "M580 570a180 180 0 0 1 0 360M3 90H299A675 675 0 0 1 299 1410H3M120 625H157.5a125 125 0 0 1 0 250H120",
  board: "M120 660V840",
  rim: { cx: 157.5, cy: 750, r: 23 },
};

export const LOGO_ORANGE = "M271.38 681.85A290 290 0 0 1 679.85 273.38L552.65 400.58A112 112 0 0 0 398.58 554.65Z";
export const LOGO_MARK = "M752.62 342.15A290 290 0 0 1 344.15 750.62L471.35 623.42A112 112 0 0 0 625.42 469.35Z";

const HOOP: XY = [-12.425, 0];

export const LINE_COLOR: Record<ViewMode, string> = {
  actual: "var(--color-chalk)",
  pass: "var(--color-pass)",
  drive: "var(--color-ball)",
  shot: "var(--color-shot)",
};

// --- Playbook lines -----------------------------------------------------------

const r = Math.round;

function arrowhead(from: XY, tip: XY, size: number): string {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const barb = (o: number) =>
    `${r(tip[0] - size * Math.cos(angle + o))} ${r(tip[1] - size * Math.sin(angle + o))}`;
  return `M${barb(0.55)}L${r(tip[0])} ${r(tip[1])}L${barb(-0.55)}`;
}

/** Shorten a path so its arrowhead stops outside the marker at the end. */
function shorten(points: XY[], by: number): XY[] {
  const out = points.slice();
  while (out.length > 1) {
    const b = out[out.length - 1];
    const a = out[out.length - 2];
    const step = dist(a, b);
    if (step > by) {
      out[out.length - 1] = [b[0] - ((b[0] - a[0]) / step) * by, b[1] - ((b[1] - a[1]) / step) * by];
      return out;
    }
    by -= step;
    out.pop();
  }
  return out;
}

const HEAD = 34;
const MARKER_GAP = 56;
const MIN_LINE = 70;

/** Dashed line with an arrow: pass. Zigzag: drive. Double line: shot. */
function playbookLine(kind: ActionKey, raw: XY[]): string {
  const points = kind === "shot" ? raw : shorten(raw, MARKER_GAP);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || dist(first, last) < MIN_LINE) return "";

  if (kind === "pass") {
    return `M${points.map((p) => `${r(p[0])} ${r(p[1])}`).join("L")}${arrowhead(first, last, HEAD)}`;
  }

  if (kind === "shot") {
    const angle = Math.atan2(last[1] - first[1], last[0] - first[0]);
    const off: XY = [-Math.sin(angle) * 8, Math.cos(angle) * 8];
    const end: XY = [last[0] - Math.cos(angle) * 24, last[1] - Math.sin(angle) * 24];
    const rail = (s: number) =>
      `M${r(first[0] + s * off[0])} ${r(first[1] + s * off[1])}L${r(end[0] + s * off[0])} ${r(end[1] + s * off[1])}`;
    return rail(1) + rail(-1) + arrowhead(first, last, HEAD);
  }

  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + dist(points[i - 1], points[i]));
  const zigzag = lengths[lengths.length - 1] - 44; // the last 44 cm stay straight
  const teeth = Math.max(2, r(zigzag / 17));
  let d = `M${r(first[0])} ${r(first[1])}`;
  for (let i = 1; i <= teeth; i++) {
    const at = (i * zigzag) / teeth;
    let seg = 1;
    while (seg < lengths.length - 1 && lengths[seg] < at) seg++;
    const a = points[seg - 1];
    const b = points[seg];
    const len = dist(a, b) || 1;
    const t = (at - lengths[seg - 1]) / len;
    const side = i === teeth ? 0 : i % 2 ? 16 : -16;
    d += `L${r(a[0] + (b[0] - a[0]) * t - ((b[1] - a[1]) / len) * side)} ${r(
      a[1] + (b[1] - a[1]) * t + ((b[0] - a[0]) / len) * side
    )}`;
  }
  return `${d}L${r(last[0])} ${r(last[1])}${arrowhead(points[points.length - 2], last, HEAD)}`;
}

// --- What each view shows -----------------------------------------------------

/** One player's path from the anchor on: what happened, or the model's path. */
export function futurePath(scene: SceneDetail, view: ViewMode, slot: number): Point[] {
  const anchor = scene.actual?.[0]?.[slot] ?? null;
  const frames = view === "actual" ? scene.actual.slice(1) : (scene.paths?.[ACTION_IDX[view]] ?? []);
  return [anchor, ...frames.map((f) => f?.[slot] ?? null)];
}

export function polyline(points: Point[], project: Project): string {
  const valid = points.filter(isValidPoint).map(project);
  if (valid.length < 2) return "";
  return `M${valid.map((p) => `${r(p[0])} ${r(p[1])}`).join("L")}`;
}

const receivers = new WeakMap<SceneDetail, number | null>();

/**
 * Who caught a completed pass. The export only gives the pass length, so a
 * teammate counts when exactly one of them is that far from the passer.
 */
export function passReceiver(scene: SceneDetail): number | null {
  const cached = receivers.get(scene);
  if (cached !== undefined) return cached;
  const from = scene.meta.event_location;
  const detail = scene.meta.event_detail;
  let found: number | null = null;
  if (
    scene.action === "pass" &&
    detail?.complete === true &&
    typeof detail.distance_m === "number" &&
    isValidPoint(from) &&
    scene.actual_actor_slot != null
  ) {
    const length = detail.distance_m;
    const misses: { slot: number; miss: number }[] = [];
    for (let slot = 0; slot < 5; slot++) {
      if (slot === scene.actual_actor_slot) continue;
      const seen = scene.actual.slice(1).map((f) => f[slot]).filter(isValidPoint);
      if (seen.length) misses.push({ slot, miss: Math.min(...seen.map((p) => Math.abs(dist(from, p) - length))) });
    }
    misses.sort((a, b) => a.miss - b.miss);
    if (misses.length > 1 && misses[0].miss < 0.6 && misses[1].miss > 1.5) found = misses[0].slot;
  }
  receivers.set(scene, found);
  return found;
}

/** From this frame on, the ball is drawn with the receiver of an observed pass. */
export const CATCH_IDX = ANCHOR_TIMELINE_IDX + 4;

export function ballSlot(scene: SceneDetail, view: ViewMode, timelineIdx: number): number | null {
  if (view === "actual" && scene.action === "pass" && timelineIdx >= CATCH_IDX) {
    return passReceiver(scene) ?? scene.actual_actor_slot ?? null;
  }
  return scene.actual_actor_slot ?? null;
}

/** The ball carrier's line, or "" when the data does not say enough to draw one. */
export function moveLine(scene: SceneDetail, view: ViewMode, project: Project): { d: string; kind: ActionKey } | null {
  const kind = view === "actual" ? scene.action : view;
  const actor = scene.actual_actor_slot;
  const start = actor != null ? scene.actual?.[0]?.[actor] : null;
  if (!kind || actor == null || !isValidPoint(start)) return null;

  let points: XY[];
  if (kind === "shot") {
    points = [start, HOOP];
  } else if (kind === "pass") {
    const receiver = view === "actual" ? passReceiver(scene) : null; // the model names no receiver
    // Their spot at the catch, or the last one seen before it.
    const caught =
      receiver != null
        ? scene.actual.slice(0, CATCH_IDX - ANCHOR_TIMELINE_IDX + 1).map((f) => f[receiver]).filter(isValidPoint).at(-1)
        : null;
    if (!isValidPoint(caught)) return null;
    points = [start, caught];
  } else {
    points = futurePath(scene, view, actor).filter(isValidPoint);
  }
  const d = playbookLine(kind, points.map(project));
  return d ? { d, kind } : null;
}
