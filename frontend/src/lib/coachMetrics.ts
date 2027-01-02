import type {
  Frame,
  Job,
  Player,
  Result,
  ReviewIssue,
  Scene,
  SceneReviewRecord,
  TacticalEventType,
  TeamSide,
} from "../types/api";
import { MAX_OBS_GAP_MS } from "./sync";

type XY = [number, number];

const HALF_LENGTH_M = 14;
const HALF_WIDTH_M = 7.5;
const TEAM_SIZE = 5;

/** Same rounding as backend/app/tactics_geometry.py. */
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const mean = (values: number[]) => round3(values.reduce((sum, v) => sum + v, 0) / values.length);
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const extent = (points: XY[], axis: 0 | 1) => {
  const values = points.map((p) => p[axis]);
  return round3(Math.max(...values) - Math.min(...values));
};

// --- Team geometry --------------------------------------------------------------------------

/** Andrew's monotone chain, then the shoelace formula. 0 without three non-collinear points. */
export function convexHullAreaM2(points: [number, number][]): number {
  if (points.length < 3) return 0;
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const halfHull = (sequence: XY[]): XY[] => {
    const chain: XY[] = [];
    for (const p of sequence) {
      while (chain.length >= 2) {
        const [a, b] = chain.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        chain.pop();
      }
      chain.push(p);
    }
    return chain.slice(0, -1);
  };
  const hull = [...halfHull(sorted), ...halfHull(sorted.reverse())];
  const twiceArea = hull.reduce((sum, [x1, y1], i) => {
    const [x2, y2] = hull[(i + 1) % hull.length];
    return sum + x1 * y2 - x2 * y1;
  }, 0);
  return round3(Math.abs(twiceArea) / 2);
}

export interface TeamGeometry {
  widthM: number;
  lengthM: number;
  areaM2: number;
  meanTeammateM: number;
  meanNearestOpponentM: number;
}

export interface ObservedFrameSpacing {
  attack: TeamGeometry;
  defense: TeamGeometry;
  /** Keyed by player id, both teams. */
  playerNearestOpponentM: Record<string, number>;
}

const inBounds = (p: XY | null): p is XY =>
  p !== null && Math.abs(p[0]) <= HALF_LENGTH_M && Math.abs(p[1]) <= HALF_WIDTH_M;

function teamGeometry(points: XY[], nearest: number[]): TeamGeometry {
  const teammates = points.flatMap((a, i) => points.slice(i + 1).map((b) => distance(a, b)));
  return {
    widthM: extent(points, 1),
    lengthM: extent(points, 0),
    areaM2: convexHullAreaM2(points),
    meanTeammateM: mean(teammates),
    meanNearestOpponentM: mean(nearest),
  };
}

/**
 * Spacing of a fully observed frame. Null, never a partial guess, unless the frame is ready,
 * calibrated, and has exactly 10 distinct players, 5 attackers and 5 defenders, on the court.
 */
export function computeObservedTeamMetrics(
  players: Player[],
  frame: Frame | null
): ObservedFrameSpacing | null {
  if (
    frame === null ||
    frame.review_state !== "ready" ||
    frame.metrics === null ||
    frame.issues.includes("missing_players") ||
    frame.issues.includes("uncalibrated") ||
    frame.observation_status === "estimated" ||
    frame.observation_status === "missing"
  ) {
    return null;
  }

  const ids = new Set(frame.positions.map((p) => p.player_id));
  if (frame.positions.length !== 2 * TEAM_SIZE || ids.size !== 2 * TEAM_SIZE) return null;

  const roleById = new Map(players.map((p) => [p.id, p.role]));
  const observed = new Map<string, XY>();
  for (const { player_id, xy_m } of frame.positions) {
    if (inBounds(xy_m)) observed.set(player_id, xy_m);
  }
  const team = (role: Player["role"]) =>
    [...observed].filter(([id]) => roleById.get(id) === role).map(([id, xy]) => ({ id, xy }));
  const attack = team("attack");
  const defense = team("defense");
  if (observed.size !== 2 * TEAM_SIZE || attack.length !== TEAM_SIZE || defense.length !== TEAM_SIZE) {
    return null;
  }

  const nearestTo = (own: typeof attack, opponents: typeof attack) =>
    own.map((p) => Math.min(...opponents.map((o) => distance(p.xy, o.xy))));
  const attackNearest = nearestTo(attack, defense);
  const defenseNearest = nearestTo(defense, attack);
  const attackGeometry = teamGeometry(attack.map((p) => p.xy), attackNearest);
  const defenseGeometry = teamGeometry(defense.map((p) => p.xy), defenseNearest);
  const nearest = [...attackNearest, ...defenseNearest];
  const server = frame.metrics;

  return {
    attack: {
      widthM: server.attack_width_m,
      lengthM: server.attack_length_m ?? attackGeometry.lengthM,
      areaM2: server.attack_area_m2 ?? attackGeometry.areaM2,
      meanTeammateM: server.attack_mean_teammate_distance_m ?? attackGeometry.meanTeammateM,
      meanNearestOpponentM: server.attack_mean_nearest_defender_m,
    },
    defense: {
      widthM: server.defense_width_m,
      lengthM: server.defense_length_m ?? defenseGeometry.lengthM,
      areaM2: server.defense_area_m2 ?? defenseGeometry.areaM2,
      meanTeammateM: server.defense_mean_teammate_distance_m ?? defenseGeometry.meanTeammateM,
      meanNearestOpponentM:
        server.defense_mean_nearest_opponent_m ?? defenseGeometry.meanNearestOpponentM,
    },
    playerNearestOpponentM:
      server.player_nearest_opponent_m ??
      Object.fromEntries([...attack, ...defense].map((p, i) => [p.id, round3(nearest[i])])),
  };
}

/**
 * A scene that needs review or calibration has no trustworthy metrics in any of its frames.
 * "uncalibrated" counts wherever it is said: a scene's own status never hides the clip's.
 */
export function isSceneMeasurable(result: Result, scene: Scene | null | undefined): boolean {
  return (
    scene?.review_state === "ready" &&
    !scene.issues.includes("uncalibrated") &&
    !scene.issues.includes("missing_players") &&
    scene.calibration_status !== "uncalibrated" &&
    result.pipeline_meta?.calibration_status !== "uncalibrated"
  );
}

/** Older mock jobs lack `is_synthetic` and claim "user_video"; any sign of a mock counts. */
export function isJobOrResultSynthetic(job?: Job | null, result?: Result | null): boolean {
  const meta = result?.pipeline_meta;
  return (
    job?.is_synthetic === true ||
    job?.worker_mode === "mock" ||
    result?.data_source === "synthetic" ||
    meta?.is_synthetic === true ||
    meta?.worker_mode === "mock" ||
    (meta?.source_attribution ?? "").toLowerCase().includes("(mock)")
  );
}

// --- Comparing two moments ------------------------------------------------------------------

export interface PinnedMoment {
  sceneId: string;
  sceneTitle: string;
  tMs: number;
  frame: Frame | null;
  hasObservation: boolean;
}

export interface MomentMetricDeltas {
  attackWidthM: number;
  defenseWidthM: number;
  attackLengthM: number;
  defenseLengthM: number;
  attackAreaM2: number;
  defenseAreaM2: number;
  attackMeanTeammateM: number;
  defenseMeanTeammateM: number;
  attackMeanNearestM: number;
  defenseMeanNearestM: number;
}

export type MomentUnavailableReason =
  | "not_pinned"
  | "a_unavailable"
  | "b_unavailable"
  | "both_unavailable";

export interface MomentComparison {
  metricsA: ObservedFrameSpacing | null;
  metricsB: ObservedFrameSpacing | null;
  /** B minus A. Null unless both moments have metrics. */
  deltas: MomentMetricDeltas | null;
  /** B minus A. Null unless both moments are pinned. */
  timeDeltaMs: number | null;
  /** Why there are no deltas. Null when there are. */
  unavailableReason: MomentUnavailableReason | null;
}

/** One moment's metrics under the same keys as the deltas. */
export const flattenMetrics = ({ attack, defense }: ObservedFrameSpacing): MomentMetricDeltas => ({
  attackWidthM: attack.widthM,
  defenseWidthM: defense.widthM,
  attackLengthM: attack.lengthM,
  defenseLengthM: defense.lengthM,
  attackAreaM2: attack.areaM2,
  defenseAreaM2: defense.areaM2,
  attackMeanTeammateM: attack.meanTeammateM,
  defenseMeanTeammateM: defense.meanTeammateM,
  attackMeanNearestM: attack.meanNearestOpponentM,
  defenseMeanNearestM: defense.meanNearestOpponentM,
});

/** `playersB` is for a moment B whose scene has its own players. */
export function compareObservedMoments(
  players: Player[],
  momentA: PinnedMoment | null,
  momentB: PinnedMoment | null,
  playersB: Player[] = players
): MomentComparison {
  const metricsOf = (moment: PinnedMoment | null, roster: Player[]) =>
    moment?.hasObservation ? computeObservedTeamMetrics(roster, moment.frame) : null;
  const metricsA = metricsOf(momentA, players);
  const metricsB = metricsOf(momentB, playersB);

  let deltas: MomentMetricDeltas | null = null;
  if (metricsA && metricsB) {
    deltas = flattenMetrics(metricsB);
    const from = flattenMetrics(metricsA);
    for (const key of Object.keys(from) as (keyof MomentMetricDeltas)[]) {
      deltas[key] = round3(deltas[key] - from[key]);
    }
  }

  let unavailableReason: MomentUnavailableReason | null = null;
  if (!momentA || !momentB) unavailableReason = "not_pinned";
  else if (!metricsA && !metricsB) unavailableReason = "both_unavailable";
  else if (!metricsA) unavailableReason = "a_unavailable";
  else if (!metricsB) unavailableReason = "b_unavailable";

  return {
    metricsA,
    metricsB,
    deltas,
    timeDeltaMs: momentA && momentB ? momentB.tMs - momentA.tMs : null,
    unavailableReason,
  };
}

// --- Timeline events ------------------------------------------------------------------------

export type TimelineEventFilterKind =
  | "all"
  | "scene"
  | "on_ball_screen"
  | "off_ball_screen"
  | "drive"
  | "review_interval";

export type TimelineReviewFilter = "all" | "ready" | "review_required" | "candidate";

export interface TimelineEventItem {
  id: string;
  kind: Exclude<TimelineEventFilterKind, "all">;
  sceneId: string;
  tMs: number;
  startMs: number;
  endMs: number;
  /** The scene's title; the kind says what the item is. */
  title: string;
  reviewStatus: "ready" | "review_required" | "candidate" | "confirmed" | "rejected";
  source?: string | null;
  confidence?: number | null;
  issues: ReviewIssue[];
  caveat?: string | null;
}

export const isTacticalKind = (kind: TimelineEventFilterKind): kind is TacticalEventType =>
  kind === "on_ball_screen" || kind === "off_ball_screen" || kind === "drive";

/** One scene's reviews, newest first. */
export const sceneReviewsNewestFirst = (
  reviews: SceneReviewRecord[],
  sceneId: string
): SceneReviewRecord[] =>
  reviews.filter((r) => r.scene_id === sceneId).sort((a, b) => b.revision - a.revision);

/** Runs of frames needing review. A gap in observation ends a run. */
function reviewRuns(scene: Scene): Frame[][] {
  const runs: Frame[][] = [];
  let previous: Frame | null = null;
  for (const frame of scene.frames) {
    if (frame.review_state === "review_required") {
      const continues =
        previous?.review_state === "review_required" &&
        frame.t_ms - previous.t_ms <= MAX_OBS_GAP_MS;
      if (continues) runs[runs.length - 1].push(frame);
      else runs.push([frame]);
    }
    previous = frame;
  }
  return runs;
}

/** Scenes, stretches needing review and tactical suggestions, in time order. */
export function buildTimelineEvents(
  result: Result,
  reviews: SceneReviewRecord[]
): TimelineEventItem[] {
  const items = result.scenes.flatMap((scene): TimelineEventItem[] => {
    const shared = { sceneId: scene.id, title: scene.title };
    const sceneItem: TimelineEventItem = {
      ...shared,
      id: `scene:${scene.id}`,
      kind: scene.review_state === "review_required" ? "review_interval" : "scene",
      tMs: scene.start_ms,
      startMs: scene.start_ms,
      endMs: scene.end_ms,
      reviewStatus: scene.review_state,
      issues: [...scene.issues],
    };

    const runs = scene.review_state === "ready" ? reviewRuns(scene) : [];
    const intervals = runs.map((run): TimelineEventItem => {
      const startMs = run[0].t_ms;
      return {
        ...shared,
        id: `review:${scene.id}:${startMs}`,
        kind: "review_interval",
        tMs: startMs,
        startMs,
        // A frame stands until the next sample.
        endMs: Math.min(scene.end_ms, run[run.length - 1].t_ms + result.sampling.interval_ms),
        reviewStatus: "review_required",
        issues: [...new Set(run.flatMap((frame) => frame.issues))],
      };
    });

    const decisions = sceneReviewsNewestFirst(reviews, scene.id).flatMap(
      (review) => review.tactical_event_decisions
    );
    const suggestions = (scene.tactical_events ?? []).map(
      (event): TimelineEventItem => ({
        ...shared,
        id: `event:${scene.id}:${event.id}`,
        kind: event.event_type,
        tMs: event.t_ms,
        startMs: event.window_start_ms,
        endMs: event.window_end_ms,
        reviewStatus:
          decisions.find((d) => d.event_id === event.id)?.decision ??
          event.review_status ??
          "candidate",
        source: event.source,
        confidence: event.confidence ?? null,
        issues: [],
        caveat: event.caveat ?? null,
      })
    );
    return [sceneItem, ...intervals, ...suggestions];
  });
  return items.sort((a, b) => a.tMs - b.tMs || a.startMs - b.startMs);
}

export function filterTimelineEvents(
  items: TimelineEventItem[],
  kindFilter: TimelineEventFilterKind,
  reviewFilter: TimelineReviewFilter
): TimelineEventItem[] {
  return items.filter(
    (item) =>
      (kindFilter === "all" || item.kind === kindFilter) &&
      (reviewFilter === "all" || item.reviewStatus === reviewFilter)
  );
}

// --- Scene-local players --------------------------------------------------------------------

/** A scene's own players if it has them. Their ids and roles mean nothing in other scenes. */
export const scenePlayers = (result: Result, scene: Scene | null | undefined): Player[] =>
  scene?.scene_players?.length ? scene.scene_players : result.players;

export interface ResolvedScenePlayer {
  player: Player;
  /** "A1" to "B5", for this scene only. Null when nobody assigned one. */
  sceneSlot: string | null;
  team: TeamSide;
  isReviewed: boolean;
}

/**
 * Slots from the newest roster decision if it was a confirmation, else from the result itself.
 * Never derived from a jersey number or another scene.
 */
export function resolveScenePlayers(
  result: Result,
  scene: Scene | null,
  reviews: SceneReviewRecord[]
): ResolvedScenePlayer[] {
  // "unavailable" says nothing about the roster, so it does not undo an earlier decision.
  const latest = scene
    ? sceneReviewsNewestFirst(reviews, scene.id).find((r) => r.roster_decision !== "unavailable")
    : undefined;
  const assignments = latest?.roster_decision === "confirmed" ? latest.roster_assignments : [];
  const byPlayer = new Map(assignments.map((a) => [a.player_id, a]));
  const taken = new Set<string>(assignments.map((a) => a.scene_slot));

  return scenePlayers(result, scene).map((player) => {
    const fallbackTeam: TeamSide = player.role === "attack" ? "A" : "B";
    const assigned = byPlayer.get(player.id);
    if (assigned) {
      return { player, sceneSlot: assigned.scene_slot, team: assigned.team, isReviewed: true };
    }
    const own = scene ? player.scene_slot ?? null : null;
    const sceneSlot = own && !taken.has(own) ? own : null;
    return {
      player,
      sceneSlot,
      team: (sceneSlot?.[0] as TeamSide | undefined) ?? fallbackTeam,
      isReviewed: false,
    };
  });
}
