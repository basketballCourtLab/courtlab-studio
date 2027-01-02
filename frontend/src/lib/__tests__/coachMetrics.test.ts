/** Coach workspace: observed geometry, moment comparison, timeline events and scene slots. */
// @ts-expect-error Node built-in; the app has no Node types.
import assert from "node:assert/strict";
// @ts-expect-error Node built-in; the app has no Node types.
import { test } from "node:test";
import type {
  Frame,
  Job,
  Player,
  Result,
  Scene,
  SceneReviewRecord,
  SceneSlot,
  TacticalEventSuggestion,
} from "../../types/api";
import {
  buildTimelineEvents,
  compareObservedMoments,
  computeObservedTeamMetrics,
  convexHullAreaM2,
  filterTimelineEvents,
  isJobOrResultSynthetic,
  isSceneMeasurable,
  resolveScenePlayers,
  type PinnedMoment,
} from "../coachMetrics";

type XY = [number, number];

const PLAYERS: Player[] = Array.from({ length: 10 }, (_, i) => ({
  id: `p${i}`,
  // Jersey numbers that must never turn into slots.
  label: `#${30 + i}`,
  role: i < 5 ? "attack" : "defense",
}));

// Attack: a 4 x 3 rectangle with its center. Defense: the same, 1 m further along x.
const ATTACK: XY[] = [[0, 0], [4, 0], [4, 3], [0, 3], [2, 1.5]];
const POINTS: XY[] = [...ATTACK, ...ATTACK.map(([x, y]): XY => [x + 1, y])];
// 4 sides, 2 diagonals, 4 half diagonals.
const MEAN_TEAMMATE = (4 + 4 + 3 + 3 + 5 + 5 + 4 * 2.5) / 10;

const frameAt = (t_ms: number, points: (XY | null)[] = POINTS, over: Partial<Frame> = {}): Frame => ({
  t_ms,
  review_state: "ready",
  issues: [],
  positions: points.map((xy_m, i) => ({ player_id: `p${i}`, xy_m })),
  metrics: { attack_width_m: 3, defense_width_m: 3, attack_mean_nearest_defender_m: 1 },
  ...over,
});
const reviewFrame = (t_ms: number) =>
  frameAt(t_ms, POINTS, { review_state: "review_required", issues: ["unstable_tracks"], metrics: null });

const sceneOf = (id: string, start_ms: number, end_ms: number, over: Partial<Scene> = {}): Scene => ({
  id,
  title: `title ${id}`,
  start_ms,
  end_ms,
  review_state: "ready",
  issues: [],
  frames: [frameAt(start_ms)],
  prediction: null,
  ...over,
});

const resultOf = (scenes: Scene[], players = PLAYERS): Result => ({
  schema_version: 1,
  job_id: "job",
  data_source: "user_video",
  clip: { id: "clip", title: "clip", duration_ms: 8000, playback_url: null },
  sampling: {
    interval_ms: 200,
    court: { length_m: 28, width_m: 15, origin: "center", x_axis: "length", y_axis: "width" },
  },
  players,
  scenes,
});

const reviewOf = (
  scene_id: string,
  revision: number,
  over: Partial<SceneReviewRecord> = {}
): SceneReviewRecord => ({
  id: `${scene_id}-${revision}`,
  job_id: "job",
  scene_id,
  revision,
  reviewer_id: "coach",
  calibration_decision: "unavailable",
  roster_decision: "unavailable",
  roster_assignments: [],
  tactical_event_decisions: [],
  reviewed_at: "2027-01-01T00:00:00Z",
  ...over,
});

const eventOf = (id: string, over: Partial<TacticalEventSuggestion> = {}): TacticalEventSuggestion => ({
  id,
  event_type: "on_ball_screen",
  scene_id: "s1",
  t_ms: 1200,
  window_start_ms: 0,
  window_end_ms: 2400,
  source: "wm18_candidate",
  model_version: "wm18",
  consecutive_valid_frames: 13,
  ...over,
});

const pin = (frame: Frame | null, over: Partial<PinnedMoment> = {}): PinnedMoment => ({
  sceneId: "s1",
  sceneTitle: "s1",
  tMs: frame?.t_ms ?? 0,
  frame,
  hasObservation: frame !== null,
  ...over,
});

test("hull area: rectangle, triangle, interior, collinear, duplicate and too few points", () => {
  assert.equal(convexHullAreaM2([[0, 0], [4, 0], [4, 3], [0, 3]]), 12);
  assert.equal(convexHullAreaM2(ATTACK), 12);
  assert.equal(convexHullAreaM2([[0, 0], [4, 0], [0, 3]]), 6);
  assert.equal(convexHullAreaM2([[0, 0], [1, 1], [2, 2], [3, 3]]), 0);
  assert.equal(convexHullAreaM2([[1, 1], [1, 1], [1, 1]]), 0);
  assert.equal(convexHullAreaM2([[0, 0], [4, 0]]), 0);
  const points: XY[] = [[4, 0], [0, 0], [0, 3]];
  convexHullAreaM2(points);
  assert.deepEqual(points, [[4, 0], [0, 0], [0, 3]], "the input keeps its order");
});

test("a fully observed frame gives exact team geometry", () => {
  const spacing = computeObservedTeamMetrics(PLAYERS, frameAt(0));
  if (!spacing) throw new Error("expected metrics");
  assert.deepEqual(spacing.attack, {
    widthM: 3,
    lengthM: 4,
    areaM2: 12,
    meanTeammateM: MEAN_TEAMMATE,
    meanNearestOpponentM: 1,
  });
  assert.equal(spacing.defense.lengthM, 4);
  assert.equal(spacing.defense.areaM2, 12);
  assert.equal(spacing.defense.meanNearestOpponentM, 1);
  assert.equal(Object.keys(spacing.playerNearestOpponentM).length, 10);
  assert.ok(Object.values(spacing.playerNearestOpponentM).every((m) => m === 1));
});

test("server metrics win over computed ones", () => {
  const spacing = computeObservedTeamMetrics(
    PLAYERS,
    frameAt(0, POINTS, {
      metrics: {
        attack_width_m: 3.001,
        defense_width_m: 3,
        attack_mean_nearest_defender_m: 1,
        attack_area_m2: 12.002,
      },
    })
  );
  assert.equal(spacing?.attack.widthM, 3.001);
  assert.equal(spacing?.attack.areaM2, 12.002);
});

test("anything short of ten observed players gives null", () => {
  const withPoint = (xy: XY | null) => POINTS.map((p, i) => (i === 9 ? xy : p));
  const duplicated = (positions: Frame["positions"]) =>
    frameAt(0, POINTS, { positions: [...positions, positions[0]] });
  const rejected: [string, Frame | null][] = [
    ["no frame", null],
    ["review_required", frameAt(0, POINTS, { review_state: "review_required" })],
    ["no metrics", frameAt(0, POINTS, { metrics: null })],
    ["missing_players", frameAt(0, POINTS, { issues: ["missing_players"] })],
    ["uncalibrated", frameAt(0, POINTS, { issues: ["uncalibrated"] })],
    ["estimated", frameAt(0, POINTS, { observation_status: "estimated" })],
    ["null position", frameAt(0, withPoint(null))],
    ["x out of bounds", frameAt(0, withPoint([14.01, 0]))],
    ["y out of bounds", frameAt(0, withPoint([0, -7.51]))],
    ["NaN", frameAt(0, withPoint([NaN, 0]))],
    ["nine positions", frameAt(0, POINTS.slice(0, 9))],
    ["a duplicate instead of the tenth player", duplicated(frameAt(0).positions.slice(0, 9))],
    ["a duplicate besides all ten players", duplicated(frameAt(0).positions)],
  ];
  for (const [name, frame] of rejected) {
    assert.equal(computeObservedTeamMetrics(PLAYERS, frame), null, name);
  }
  const sixAttackers = PLAYERS.map((p, i): Player => (i === 5 ? { ...p, role: "attack" } : p));
  assert.equal(computeObservedTeamMetrics(sixAttackers, frameAt(0)), null);
  assert.ok(computeObservedTeamMetrics(PLAYERS, frameAt(0, withPoint([14, -7.5]))), "edge is in");
});

test("two valid moments give B minus A", () => {
  // Attackers twice as long along x; the defense stays.
  const stretched = POINTS.map(([x, y], i): XY => (i < 5 ? [x * 2, y] : [x, y]));
  const { metricsA, metricsB, deltas, timeDeltaMs, unavailableReason } = compareObservedMoments(
    PLAYERS,
    pin(frameAt(1000)),
    pin(frameAt(400, stretched))
  );
  assert.ok(metricsA && metricsB);
  if (!deltas) throw new Error("expected deltas");
  assert.equal(deltas.attackLengthM, 4);
  assert.equal(deltas.attackAreaM2, 12);
  assert.equal(deltas.attackWidthM, 0);
  assert.equal(deltas.defenseAreaM2, 0);
  assert.equal(timeDeltaMs, -600);
  assert.equal(unavailableReason, null);
});

test("a moment without metrics never produces deltas", () => {
  const good = pin(frameAt(0));
  const bad = pin(reviewFrame(200));
  const reasonOf = (a: PinnedMoment | null, b: PinnedMoment | null) => {
    const comparison = compareObservedMoments(PLAYERS, a, b);
    assert.equal(comparison.deltas, null);
    return comparison.unavailableReason;
  };
  assert.equal(reasonOf(good, bad), "b_unavailable");
  assert.equal(reasonOf(bad, good), "a_unavailable");
  assert.equal(reasonOf(bad, pin(null)), "both_unavailable");
  assert.equal(reasonOf(good, null), "not_pinned");
  assert.equal(reasonOf(good, pin(frameAt(200), { hasObservation: false })), "b_unavailable");
  assert.ok(compareObservedMoments(PLAYERS, good, bad).metricsA, "the valid side is kept");
});

const TIMELINE = resultOf([
  sceneOf("s2", 4000, 8000, { review_state: "review_required", issues: ["missing_players"] }),
  sceneOf("s1", 0, 4000, {
    frames: [
      frameAt(0),
      reviewFrame(200),
      reviewFrame(400),
      frameAt(600),
      reviewFrame(3800),
    ],
    tactical_events: [
      eventOf("e1", { confidence: 0.7, caveat: "caveat" }),
      eventOf("e2", { event_type: "drive", t_ms: 1400, source: "fixture_example" }),
    ],
  }),
]);

test("timeline: scenes, review runs and suggestions in time order", () => {
  const items = buildTimelineEvents(TIMELINE, []);
  assert.deepEqual(
    items.map(({ kind, startMs, endMs, reviewStatus }) => [kind, startMs, endMs, reviewStatus]),
    [
      ["scene", 0, 4000, "ready"],
      ["review_interval", 200, 600, "review_required"],
      ["on_ball_screen", 0, 2400, "candidate"],
      ["drive", 0, 2400, "candidate"],
      ["review_interval", 3800, 4000, "review_required"],
      ["review_interval", 4000, 8000, "review_required"],
    ]
  );
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  assert.deepEqual(items[1].issues, ["unstable_tracks"]);
  const { source, confidence, caveat } = items[2];
  assert.deepEqual([source, confidence, caveat], ["wm18_candidate", 0.7, "caveat"]);
});

test("timeline: the newest decision about an event wins and the result is untouched", () => {
  const before = structuredClone(TIMELINE);
  const decide = (event_id: string, decision: "confirmed" | "rejected") => ({
    tactical_event_decisions: [{ event_id, decision }],
  });
  const items = buildTimelineEvents(TIMELINE, [
    reviewOf("s1", 2, decide("e1", "rejected")),
    reviewOf("s1", 1, decide("e1", "confirmed")),
    // Newer, but silent about e1, or about another scene.
    reviewOf("s1", 3),
    reviewOf("s2", 9, decide("e2", "confirmed")),
  ]);
  const statusOf = (kind: string) => items.find((i) => i.kind === kind)?.reviewStatus;
  assert.equal(statusOf("on_ball_screen"), "rejected");
  assert.equal(statusOf("drive"), "candidate");
  assert.deepEqual(TIMELINE, before);
});

test("timeline filters combine", () => {
  const items = buildTimelineEvents(TIMELINE, []);
  assert.equal(filterTimelineEvents(items, "all", "all").length, 6);
  assert.equal(filterTimelineEvents(items, "review_interval", "all").length, 3);
  assert.equal(filterTimelineEvents(items, "all", "candidate").length, 2);
  assert.equal(filterTimelineEvents(items, "drive", "candidate").length, 1);
  assert.equal(filterTimelineEvents(items, "drive", "ready").length, 0);
});

const withSlots = (slots: SceneSlot[]): Player[] =>
  PLAYERS.map((p, i) => ({ ...p, scene_slot: slots[i] }));
const SLOTS: SceneSlot[] = ["A1", "A2", "A3", "A4", "A5", "B1", "B2", "B3", "B4", "B5"];
const slotsOf = (...args: Parameters<typeof resolveScenePlayers>) =>
  resolveScenePlayers(...args).map((p) => p.sceneSlot);

test("slots come from the scene, never from jersey numbers", () => {
  const plain = sceneOf("s1", 0, 1000);
  assert.deepEqual(slotsOf(resultOf([plain]), plain, []), Array(10).fill(null));
  assert.deepEqual(slotsOf(resultOf([plain], withSlots(SLOTS)), plain, []), SLOTS);

  const swapped: SceneSlot[] = [...SLOTS.slice(5), ...SLOTS.slice(0, 5)];
  const own = sceneOf("s1", 0, 1000, { scene_players: withSlots(swapped) });
  const resolved = resolveScenePlayers(resultOf([own], withSlots(SLOTS)), own, []);
  assert.deepEqual(resolved.map((p) => p.sceneSlot), swapped);
  assert.equal(resolved[0].team, "B");
});

test("a confirmed roster applies to its own scene until it is rejected", () => {
  const [s1, s2] = [sceneOf("s1", 0, 1000), sceneOf("s2", 1000, 2000)];
  const result = resultOf([s1, s2], withSlots(SLOTS));
  const confirmed = reviewOf("s1", 1, {
    roster_decision: "confirmed",
    roster_assignments: [{ player_id: "p0", scene_slot: "B1", team: "B", role: "attack" }],
  });

  const [p0, p1, , , , p5] = resolveScenePlayers(result, s1, [confirmed, reviewOf("s1", 2)]);
  assert.deepEqual([p0.sceneSlot, p0.team, p0.isReviewed], ["B1", "B", true]);
  assert.deepEqual([p1.sceneSlot, p1.isReviewed], ["A2", false]);
  assert.equal(p5.sceneSlot, null, "its slot was given to p0");

  assert.deepEqual(slotsOf(result, s2, [confirmed]), SLOTS);
  const rejected = reviewOf("s1", 3, { roster_decision: "rejected" });
  assert.deepEqual(slotsOf(result, s1, [confirmed, rejected]), SLOTS);
});

test("a scene needing review or calibration is not measurable", () => {
  const scene = sceneOf("s1", 0, 1000);
  const result = { scenes: [scene], players: PLAYERS } as unknown as Result;
  assert.equal(isSceneMeasurable(result, scene), true);
  assert.equal(isSceneMeasurable(result, null), false);
  assert.equal(isSceneMeasurable(result, { ...scene, review_state: "review_required" }), false);
  assert.equal(isSceneMeasurable(result, { ...scene, issues: ["uncalibrated"] }), false);
  assert.equal(isSceneMeasurable(result, { ...scene, issues: ["missing_players"] }), false);
  assert.equal(isSceneMeasurable(result, { ...scene, calibration_status: "uncalibrated" }), false);
  const uncalibrated = {
    ...result,
    pipeline_meta: { calibration_status: "uncalibrated" },
  } as unknown as Result;
  assert.equal(isSceneMeasurable(uncalibrated, scene), false);
  // The scene's own status never hides the clip's.
  for (const calibration_status of ["verified", "not_available"] as const) {
    assert.equal(isSceneMeasurable(uncalibrated, { ...scene, calibration_status }), false);
  }
});

test("any sign of a mock marks a job or result as synthetic", () => {
  const plain = resultOf([]);
  const withMeta = (meta: object) => ({ ...plain, pipeline_meta: meta }) as unknown as Result;
  const job = (over: Partial<Job>) => over as Job;

  // Saved before `is_synthetic` and `worker_mode` existed.
  const legacy = withMeta({ source_attribution: "CourtLab WM-09 Upload Pipeline (mock)" });
  assert.equal(legacy.data_source, "user_video");
  assert.equal(isJobOrResultSynthetic(job({}), legacy), true);

  assert.equal(isJobOrResultSynthetic(job({ is_synthetic: true })), true);
  assert.equal(isJobOrResultSynthetic(job({ worker_mode: "mock" })), true);
  assert.equal(isJobOrResultSynthetic(null, { ...plain, data_source: "synthetic" }), true);
  assert.equal(isJobOrResultSynthetic(null, withMeta({ is_synthetic: true })), true);
  assert.equal(isJobOrResultSynthetic(null, withMeta({ worker_mode: "mock" })), true);

  assert.equal(isJobOrResultSynthetic(), false);
  const real = withMeta({ worker_mode: "command", source_attribution: "CourtLab" });
  assert.equal(isJobOrResultSynthetic(job({ worker_mode: "command" }), real), false);
});
