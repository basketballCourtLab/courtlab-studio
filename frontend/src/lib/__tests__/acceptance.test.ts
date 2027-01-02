/** Coach workspace acceptance, on the backend's labelled synthetic fixtures. */
// @ts-expect-error Node built-in; the app has no Node types.
import assert from "node:assert/strict";
// @ts-expect-error Node built-in; the app has no Node types.
import { readFileSync } from "node:fs";
// @ts-expect-error Node built-in; the app has no Node types.
import { test } from "node:test";
import type {
  QuarterChunkResult,
  Result,
  SceneReviewRecord,
  TacticalEventType,
} from "../../types/api";
import {
  buildTimelineEvents,
  compareObservedMoments,
  computeObservedTeamMetrics,
  filterTimelineEvents,
  isTacticalKind,
  type PinnedMoment,
} from "../coachMetrics";
import { gameReducer, initialGameState, type GameEvent } from "../gameMachine";
import { chunkFrameAt } from "../quarter";
import { buildCoachWorkspaceUrl, buildGameUrl, parseRoute } from "../router";
import { resolveFrameAtTime } from "../sync";

// Vite supplies this; the router reads it when it builds an address.
(import.meta as unknown as { env: Record<string, string> }).env ??= { BASE_URL: "/" };

// Read when the tests run, not imported: the Docker frontend build has no backend directory.
// `npm test` runs in frontend/.
const fixture = (name: string): Result =>
  JSON.parse(readFileSync(`../backend/tests/fixtures/${name}.json`, "utf8"));

const open = (path: string) => {
  const { pathname, search } = new URL(path, "https://example.test");
  return parseRoute({ pathname, search } as Location);
};

const momentAt = (result: Result, tMs: number): PinnedMoment => {
  const scene = result.scenes[0];
  const { frame, hasObservation } = resolveFrameAtTime(scene, tMs);
  return { sceneId: scene.id, sceneTitle: scene.title, tMs, frame, hasObservation };
};

const TACTICAL_KINDS: TacticalEventType[] = ["on_ball_screen", "off_ball_screen", "drive"];

test("v1: a frame over 200 ms old is no observation", () => {
  const [scene] = fixture("wm18_tactical_fixture").scenes;
  assert.equal(resolveFrameAtTime(scene, 3000).frame?.t_ms, 2800);
  const stale = resolveFrameAtTime(scene, 3001);
  assert.deepEqual([stale.hasObservation, stale.frame, stale.gapMs], [false, null, 201]);

  // A hole in the middle is not bridged either.
  const holed = { frames: scene.frames.filter((f) => f.t_ms < 1000 || f.t_ms >= 1600) };
  const inHole = resolveFrameAtTime(holed, 1400);
  assert.deepEqual([inHole.hasObservation, inHole.frame], [false, null]);
  assert.equal(resolveFrameAtTime(holed, 1600).hasObservation, true);
});

test("v2: a stale quarter frame is no observation, at canonical times", () => {
  const { players, scenes } = fixture("wm18_tactical_fixture");
  const start = 60_000;
  const chunk: QuarterChunkResult = {
    quarter_job_id: "quarter-1",
    chunk_index: 2,
    canonical_start_ms: start,
    canonical_end_ms: start + 30_000,
    context_start_ms: start - 2000,
    context_end_ms: start + 32_000,
    state: "ready",
    players,
    frames: scenes[0].frames.map((f) => ({ ...f, t_ms: f.t_ms + start, chunk_index: 2 })),
    tactical_events: [],
    deduplicated_overlap_frames: 20,
  };
  const last = start + 2800;
  assert.equal(chunkFrameAt(chunk, last + 200)?.t_ms, last);
  assert.equal(chunkFrameAt(chunk, last + 201), null);
  const stale = resolveFrameAtTime(chunk, last + 201);
  assert.deepEqual([stale.hasObservation, stale.frame], [false, null]);
  // Before the chunk's first frame there is nothing to show.
  assert.equal(chunkFrameAt(chunk, start - 1), null);
});

test("uncalibrated and missing-player frames give no metrics and no deltas", () => {
  const good = fixture("wm18_tactical_fixture");
  const uncalibrated = fixture("uncalibrated_result");
  const missing = fixture("wm18_tactical_fixture");
  missing.scenes[0].frames[0].positions[9].xy_m = null;
  const goodMoment = momentAt(good, 0);
  const { metrics } = good.scenes[0].frames[0];

  // The control: the same comparison works for a complete, calibrated frame.
  assert.ok(computeObservedTeamMetrics(good.players, goodMoment.frame));
  assert.ok(compareObservedMoments(good.players, goodMoment, momentAt(good, 1000)).deltas);

  for (const bad of [uncalibrated, missing]) {
    const moment = momentAt(bad, 0);
    assert.equal(moment.hasObservation, true);
    assert.equal(computeObservedTeamMetrics(bad.players, moment.frame), null);
    for (const [a, b, reason] of [
      [goodMoment, moment, "b_unavailable"],
      [moment, goodMoment, "a_unavailable"],
      [moment, moment, "both_unavailable"],
    ] as const) {
      const comparison = compareObservedMoments(good.players, a, b);
      assert.equal(comparison.deltas, null);
      assert.equal(comparison.unavailableReason, reason);
    }
  }

  // The issue alone is enough, even if metrics were sent and the frame claims to be ready.
  const frame = { ...uncalibrated.scenes[0].frames[0], review_state: "ready" as const, metrics };
  assert.equal(computeObservedTeamMetrics(uncalibrated.players, frame), null);
  assert.ok(computeObservedTeamMetrics(uncalibrated.players, { ...frame, issues: [] }));
});

test("tactical examples filter by kind, and reviews overlay an untouched fixture", () => {
  const result = fixture("wm18_tactical_fixture");
  const original = structuredClone(result);
  const review = (
    revision: number,
    tactical_event_decisions: SceneReviewRecord["tactical_event_decisions"]
  ): SceneReviewRecord => ({
    id: `review-${revision}`,
    job_id: result.job_id,
    scene_id: "scene-01",
    revision,
    reviewer_id: "coach-a",
    calibration_decision: "confirmed",
    roster_decision: "confirmed",
    roster_assignments: [],
    tactical_event_decisions,
    reviewed_at: "2027-01-01T00:00:00Z",
  });

  const unreviewed = buildTimelineEvents(result, []);
  for (const kind of TACTICAL_KINDS) {
    const items = filterTimelineEvents(unreviewed, kind, "all");
    assert.deepEqual(items.map((i) => i.kind), [kind]);
    assert.equal(items[0].source, "fixture_example");
    assert.equal(items[0].reviewStatus, "candidate");
    assert.match(items[0].caveat ?? "", /not a real detection/);
  }
  assert.equal(filterTimelineEvents(unreviewed, "all", "candidate").length, 3);

  const reviewed = buildTimelineEvents(result, [
    review(1, [{ event_id: "fixture-on-ball-screen", decision: "rejected" }]),
    review(2, [
      { event_id: "fixture-on-ball-screen", decision: "confirmed" },
      { event_id: "fixture-drive", decision: "rejected" },
    ]),
  ]);
  const statuses = reviewed.filter((i) => isTacticalKind(i.kind)).map((i) => [i.kind, i.reviewStatus]);
  assert.deepEqual(statuses, [
    ["on_ball_screen", "confirmed"],
    ["off_ball_screen", "candidate"],
    ["drive", "rejected"],
  ]);
  assert.deepEqual(
    filterTimelineEvents(reviewed, "all", "candidate").map((i) => i.kind),
    ["off_ball_screen"]
  );
  assert.deepEqual(result, original);
});

test("a visit to the coach workspace leaves the What-if game as it was", () => {
  const demoIds = ["curated-pick-and-roll", "curated-weakside-kickout", "curated-transition-split"];
  const [demoId] = demoIds;
  const events: GameEvent[] = [
    { type: "SYNC_CATALOG", demoIds },
    { type: "SELECT_SCENE", demoId },
    { type: "SCENE_READY", demoId, anchorMs: 4000 },
    { type: "WATCH_COMPLETE" },
    { type: "CHOOSE_ACTION", action: "pass", receiverId: "p02" },
  ];
  const playing = events.reduce(gameReducer, initialGameState);
  const before = structuredClone(playing);
  assert.equal(playing.phase, "COMPARE");

  assert.deepEqual(open(buildCoachWorkspaceUrl()), { name: "jobs", explicit: true });
  const result = fixture("wm18_tactical_fixture");
  buildTimelineEvents(result, []);
  compareObservedMoments(result.players, momentAt(result, 0), momentAt(result, 1000));
  assert.deepEqual(playing, before);

  // The game page syncs the catalog again when it reopens at the scene's address.
  const route = open(buildGameUrl(demoId));
  assert.deepEqual(route, { name: "game", demoId });
  const returned = gameReducer(playing, { type: "SYNC_CATALOG", demoIds, initialDemoId: demoId });
  assert.deepEqual(returned, before);

  // Play goes on, and coach fixtures never became scenarios.
  const next = [{ type: "ENTER_NEXT_SCENE" }, { type: "PROCEED_NEXT_SCENE" }] as GameEvent[];
  const resumed = next.reduce(gameReducer, returned);
  assert.deepEqual([resumed.phase, resumed.activeDemoId], ["WATCH", demoIds[1]]);
  assert.deepEqual(resumed.completedDemoIds, [demoId]);
  assert.deepEqual(resumed.sceneOrder, demoIds);
});
