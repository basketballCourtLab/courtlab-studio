// Run with `npm test` from frontend/. @types/node is not installed, hence the ignores.
// @ts-ignore
import assert from "node:assert/strict";
// @ts-ignore
import { readFileSync } from "node:fs";
// @ts-ignore
import { test } from "node:test";
import type { PredictionAction, Result, Scene } from "../../types/api";
import {
  canRevealOutcome,
  gameReducer,
  initialGameState,
  isDecisionFrozen,
  nextScenarioId,
  type GameEvent,
  type GameState,
} from "../gameMachine";
import {
  classifyShotZone,
  computeActionObservation,
  drivingCorridorClearanceM,
  passingLaneClearanceM,
  rimGainM,
} from "../gameMetrics";
import { DICTS } from "../../i18n";
import { buildAnalysisUrl, buildGameUrl, parseRoute, withBasePath } from "../router";
import { ACTIONS, defaultChoiceForScene, type XY } from "../whatif";
import {
  computeCourtFocus,
  decisionOptions,
  defaultWhatIfEngine as engine,
  eligiblePassReceivers,
  interpolateFrameAt,
  nearestDefenderAt,
  sampleBallAt,
  sampleTrackAt,
} from "../whatifEngine";

const DEMOS = ["curated-pick-and-roll", "curated-transition-split", "curated-weakside-kickout"];

/** Typed here so that a passing check also narrows the type. */
const ok: (value: unknown, message?: string) => asserts value = assert.ok;

/** A fresh copy each time, so tests may edit it. */
const load = (id: string): Result =>
  JSON.parse(readFileSync(`../data/demos/${id}/result.json`, "utf8"));

const decisionScene = (result: Result): Scene => result.scenes.find((s) => s.prediction)!;

function setup(id: string) {
  const result = load(id);
  const scene = decisionScene(result);
  const choice = defaultChoiceForScene(scene)!;
  const frameAt = (tMs: number) => scene.frames.find((f) => f.t_ms === tMs)!;
  const resolve = (action: PredictionAction, receiverId = choice.receiverId) =>
    engine.resolveAlternative(result, scene, action, { ...choice, receiverId })!;
  return { result, scene, choice, anchorMs: choice.anchorMs, frameAt, resolve };
}

const play = (events: GameEvent[], from: GameState = initialGameState): GameState =>
  events.reduce(gameReducer, from);

const close = (actual: number | null, expected: number) => {
  ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
};

const WATCH: GameEvent[] = [
  { type: "SYNC_CATALOG", demoIds: ["a", "b", "c"] },
  { type: "SELECT_SCENE", demoId: "a" },
  { type: "SCENE_READY", demoId: "a", anchorMs: 7200 },
];
const DECIDE: GameEvent[] = [...WATCH, { type: "WATCH_COMPLETE" }];
const COMPARE: GameEvent[] = [
  ...DECIDE,
  { type: "CHOOSE_ACTION", action: "pass", receiverId: "p03" },
];
const NEXT: GameEvent[] = [...COMPARE, { type: "ENTER_NEXT_SCENE" }];

// --- State machine ---------------------------------------------------------------------------

test("lifecycle: selection, watch, decide, compare, next scene, watch", () => {
  let s = play(WATCH.slice(0, 2));
  assert.equal(s.phase, "WATCH");
  assert.equal(s.anchorMs, null);

  s = play(WATCH);
  assert.deepEqual([s.anchorMs, s.watchStartMs], [7200, 5200]);

  s = play(DECIDE);
  assert.equal(s.phase, "DECIDE");

  s = play(COMPARE);
  assert.equal(s.phase, "COMPARE");
  assert.deepEqual([s.selectedAction, s.selectedReceiverId, s.replayNonce], ["pass", "p03", 1]);

  s = play(NEXT);
  assert.equal(s.phase, "NEXT_SCENE");
  assert.deepEqual(s.completedDemoIds, ["a"]);
  assert.equal(s.nextDemoId, "b");

  s = gameReducer(s, { type: "PROCEED_NEXT_SCENE" });
  assert.equal(s.phase, "WATCH");
  assert.equal(s.activeDemoId, "b");
  assert.deepEqual(
    [s.anchorMs, s.watchStartMs, s.selectedAction, s.selectedReceiverId, s.nextDemoId],
    [null, null, null, null, null]
  );
});

test("watch window: custom length, and never before the clip starts", () => {
  const ready = (anchorMs: number, watchWindowMs?: number) =>
    play([...WATCH.slice(0, 2), { type: "SCENE_READY", demoId: "a", anchorMs, watchWindowMs }]);
  assert.equal(ready(5000, 3000).watchStartMs, 2000);
  assert.equal(ready(1200).watchStartMs, 0);
});

test("SCENE_READY is ignored for another scene and once the decision is open", () => {
  const loading = play(WATCH.slice(0, 2));
  assert.equal(gameReducer(loading, { type: "SCENE_READY", demoId: "b", anchorMs: 1 }), loading);
  for (const events of [DECIDE, COMPARE, NEXT]) {
    const s = play(events);
    assert.equal(gameReducer(s, { type: "SCENE_READY", demoId: "a", anchorMs: 1 }), s);
  }
});

test("WATCH_COMPLETE waits for the scene to load", () => {
  const loading = play(WATCH.slice(0, 2));
  assert.equal(gameReducer(loading, { type: "WATCH_COMPLETE" }), loading);
});

test("REPLAY_SETUP returns to WATCH and keeps the anchor", () => {
  const s = gameReducer(play(DECIDE), { type: "REPLAY_SETUP" });
  assert.deepEqual([s.phase, s.replayNonce, s.anchorMs], ["WATCH", 1, 7200]);
});

test("COMPARE: replay, switch action, retry", () => {
  const s = play(COMPARE);
  assert.deepEqual(gameReducer(s, { type: "REPLAY_COMPARE" }), { ...s, replayNonce: 2 });

  const drive = gameReducer(s, { type: "CHOOSE_ACTION", action: "drive", receiverId: "p03" });
  assert.deepEqual(
    [drive.phase, drive.selectedAction, drive.selectedReceiverId, drive.replayNonce],
    ["COMPARE", "drive", null, 2]
  );

  const retry = gameReducer(s, { type: "RETRY_DECISION" });
  assert.deepEqual(
    [retry.phase, retry.selectedAction, retry.selectedReceiverId, retry.anchorMs],
    ["DECIDE", null, null, 7200]
  );
});

test("BACK_TO_SELECTION works from every phase and keeps progress", () => {
  for (const events of [[], WATCH, DECIDE, COMPARE, NEXT]) {
    const before = play(events);
    const s = gameReducer(before, { type: "BACK_TO_SELECTION" });
    assert.deepEqual(s, {
      ...initialGameState,
      sceneOrder: before.sceneOrder,
      completedDemoIds: before.completedDemoIds,
      replayNonce: before.replayNonce,
    });
  }
});

test("RESTART_GAME clears progress and returns to selection", () => {
  const allDone = play([{ type: "SYNC_CATALOG", demoIds: ["a"] }, ...NEXT.slice(1)]);
  assert.equal(allDone.phase, "NEXT_SCENE");
  assert.equal(allDone.nextDemoId, null);
  assert.deepEqual(allDone.completedDemoIds, ["a"]);

  const s = gameReducer(allDone, { type: "RESTART_GAME" });
  assert.deepEqual(s, {
    ...initialGameState,
    sceneOrder: ["a"],
    replayNonce: allDone.replayNonce,
  });

  // The next run counts from zero.
  const again = play([{ type: "SYNC_CATALOG", demoIds: ["a", "b", "c"] }, ...NEXT.slice(1)], s);
  assert.deepEqual(again.completedDemoIds, ["a"]);
  assert.equal(again.nextDemoId, "b");
});

test("events outside their phase change nothing", () => {
  const allowed: [GameEvent, GameState["phase"][]][] = [
    [{ type: "WATCH_COMPLETE" }, ["WATCH"]],
    [{ type: "REPLAY_SETUP" }, ["DECIDE"]],
    [{ type: "CHOOSE_ACTION", action: "shot" }, ["DECIDE", "COMPARE"]],
    [{ type: "REPLAY_COMPARE" }, ["COMPARE"]],
    [{ type: "RETRY_DECISION" }, ["COMPARE"]],
    [{ type: "ENTER_NEXT_SCENE" }, ["COMPARE"]],
    [{ type: "PROCEED_NEXT_SCENE" }, ["NEXT_SCENE"]],
  ];
  for (const events of [[], WATCH, DECIDE, COMPARE, NEXT]) {
    const s = play(events);
    for (const [event, phases] of allowed) {
      assert.equal(gameReducer(s, event) !== s, phases.includes(s.phase), `${event.type} in ${s.phase}`);
    }
  }
});

test("the last scenario leads to a summary, then to selection", () => {
  const finish = (s: GameState, demoId: string) =>
    play(
      [
        { type: "SCENE_READY", demoId, anchorMs: 5000 },
        { type: "WATCH_COMPLETE" },
        { type: "CHOOSE_ACTION", action: "shot" },
        { type: "ENTER_NEXT_SCENE" },
      ],
      s
    );
  let s = finish(play([WATCH[0], { type: "SELECT_SCENE", demoId: "b" }]), "b");
  for (const next of ["c", "a"]) {
    assert.equal(s.nextDemoId, next);
    s = finish(gameReducer(s, { type: "PROCEED_NEXT_SCENE" }), next);
  }
  assert.equal(s.phase, "NEXT_SCENE");
  assert.equal(s.nextDemoId, null);
  assert.deepEqual(s.completedDemoIds, ["b", "c", "a"]);

  s = gameReducer(s, { type: "PROCEED_NEXT_SCENE" });
  assert.equal(s.phase, "SCENE_SELECTION");

  const again = finish(gameReducer(s, { type: "SELECT_SCENE", demoId: "b" }), "b");
  assert.deepEqual(again.completedDemoIds, ["b", "c", "a"]);
});

test("nextScenarioId skips completed scenarios and wraps", () => {
  const order = ["a", "b", "c"];
  assert.equal(nextScenarioId(order, "a", ["a", "b"]), "c");
  assert.equal(nextScenarioId(order, "c", ["c"]), "a");
  assert.equal(nextScenarioId(order, null, []), "a");
  assert.equal(nextScenarioId(order, "gone", ["a"]), "b");
  assert.equal(nextScenarioId(order, "a", order), null);
  assert.equal(nextScenarioId([], null, []), null);
});

test("SYNC_CATALOG: deep link, refresh during play, removed scene", () => {
  const sync = (demoIds: string[], initialDemoId?: string): GameEvent => ({
    type: "SYNC_CATALOG",
    demoIds,
    initialDemoId,
  });
  const linked = play([sync(["a", "b"], "b")]);
  assert.deepEqual([linked.phase, linked.activeDemoId], ["WATCH", "b"]);
  assert.equal(play([sync(["a", "b"], "nope")]).phase, "SCENE_SELECTION");

  const s = play(COMPARE);
  assert.deepEqual(gameReducer(s, sync(["a", "b", "c"], "b")), s);
  assert.equal(gameReducer(s, sync(["b", "c"])).phase, "SCENE_SELECTION");
  assert.equal(gameReducer(play(NEXT), sync(["a", "c"])).nextDemoId, "c");
});

test("returning from the analysis page resumes the open scene with its progress", () => {
  // Scene a is done and b is being compared when the game page unmounts.
  const left = play([
    ...NEXT,
    { type: "PROCEED_NEXT_SCENE" },
    { type: "SCENE_READY", demoId: "b", anchorMs: 6400 },
    { type: "WATCH_COMPLETE" },
    { type: "CHOOSE_ACTION", action: "pass", receiverId: "p04" },
  ]);
  // The page loads the catalog again, and the scene reports its anchor again.
  const back = play(
    [
      { type: "SYNC_CATALOG", demoIds: ["a", "b", "c"] },
      { type: "SCENE_READY", demoId: "b", anchorMs: 6400 },
    ],
    left
  );
  assert.deepEqual(back, left);
  assert.equal(back.phase, "COMPARE");
  assert.deepEqual(back.completedDemoIds, ["a"]);
  assert.deepEqual([back.selectedAction, back.selectedReceiverId], ["pass", "p04"]);

  const other = gameReducer(back, { type: "SELECT_SCENE", demoId: "a" });
  assert.deepEqual([other.phase, other.completedDemoIds], ["WATCH", ["a"]]);
});

test("the outcome is never revealed before a decision", () => {
  const cases: [GameEvent[], GameState["phase"], boolean][] = [
    [[], "SCENE_SELECTION", false],
    [WATCH, "WATCH", false],
    [DECIDE, "DECIDE", false],
    [COMPARE, "COMPARE", true],
    [NEXT, "NEXT_SCENE", true],
    [[...DECIDE, { type: "REPLAY_SETUP" }], "WATCH", false],
    [[...COMPARE, { type: "RETRY_DECISION" }], "DECIDE", false],
    [[...NEXT, { type: "PROCEED_NEXT_SCENE" }], "WATCH", false],
    [[...COMPARE, { type: "BACK_TO_SELECTION" }], "SCENE_SELECTION", false],
  ];
  for (const [events, phase, reveal] of cases) {
    const s = play(events);
    assert.equal(s.phase, phase);
    assert.equal(canRevealOutcome(s), reveal, phase);
    assert.equal(isDecisionFrozen(s), phase === "DECIDE");
  }
});

// --- Engine and synchronization --------------------------------------------------------------

test("reference and alternatives start at the same moment with all ten players in place", () => {
  for (const id of DEMOS) {
    const { result, anchorMs, resolve } = setup(id);
    const reference = engine.resolveReference(result, anchorMs)!;
    assert.equal(reference.anchorMs, anchorMs);
    assert.equal(reference.tracks.length, 10);
    for (const action of ACTIONS) {
      const whatIf = resolve(action);
      assert.equal(whatIf.anchorMs, anchorMs);
      whatIf.tracks.forEach((track, i) => {
        assert.equal(track.player.id, reference.tracks[i].player.id);
        const start = sampleTrackAt(track.points, 0);
        ok(start);
        assert.deepEqual(start, sampleTrackAt(reference.tracks[i].points, 0));
      });
      assert.deepEqual(sampleBallAt(whatIf, action, result, 0), reference.ballTrack![0]);
    }
  }
});

test("the reference is exactly the observed second", () => {
  const { result, anchorMs, frameAt } = setup(DEMOS[0]);
  const reference = engine.resolveReference(result, anchorMs)!;
  for (let i = 0; i < 6; i += 1) {
    const frame = frameAt(anchorMs + i * 200);
    assert.deepEqual(
      reference.tracks.map((t) => t.points[i]),
      result.players.map((p) => frame.positions.find((q) => q.player_id === p.id)!.xy_m)
    );
    assert.deepEqual(reference.ballTrack![i], frame.ball_xy_m);
  }
  assert.equal(engine.resolveReference(result, anchorMs + 50), null);
});

test("the reference keeps gaps, and hides an unverified or absent ball", () => {
  const { result, scene, anchorMs, frameAt } = setup(DEMOS[0]);
  frameAt(anchorMs + 400).positions[0].xy_m = null;
  frameAt(anchorMs + 400).ball_xy_m = null;
  scene.frames = scene.frames.filter((f) => f.t_ms !== anchorMs + 800);
  const reference = engine.resolveReference(result, anchorMs)!;
  const gaps = (track: (XY | null)[]) => track.map((p) => p === null);
  assert.deepEqual(gaps(reference.tracks[0].points), [false, false, true, false, true, false]);
  assert.deepEqual(gaps(reference.tracks[1].points), [false, false, false, false, true, false]);
  assert.deepEqual(gaps(reference.ballTrack!), [false, false, true, false, true, false]);

  result.pipeline_meta!.ball_status = "unverified_hidden";
  assert.equal(engine.resolveReference(result, anchorMs)!.ballTrack, null);
  result.pipeline_meta!.ball_status = "verified";
  for (const f of scene.frames) f.ball_xy_m = null;
  assert.equal(engine.resolveReference(result, anchorMs)!.ballTrack, null);
});

test("alternatives: stored path for the stored target, labeled rules for another receiver", () => {
  const { result, scene, choice, anchorMs, resolve } = setup(DEMOS[0]);
  scene.prediction!.prediction_source = "validated_model";
  scene.prediction!.model_version = "test-model";
  assert.equal(resolve("pass").modelVersion, "test-model");

  const other = eligiblePassReceivers(result, anchorMs)!.receivers.find(
    (p) => p.id !== choice.receiverId
  )!;
  const rollout = resolve("pass", other.id);
  assert.equal(rollout.source, "rule_based_rollout");
  assert.equal(rollout.cast!.receiver!.id, other.id);
  assert.equal(sampleBallAt(rollout, "pass", result, 500), null);

  const offFrame = { ...choice, anchorMs: anchorMs + 50 };
  assert.equal(engine.resolveAlternative(result, scene, "drive", offFrame), null);
});

test("sampleTrackAt interpolates, holds the ends, and keeps gaps", () => {
  const line: XY[] = [0, 1, 2, 3, 4, 5].map((x) => [x, -2 * x]);
  for (let ms = 0; ms <= 1000; ms += 25) {
    const [x, y] = sampleTrackAt(line, ms)!;
    close(x, ms / 200);
    close(y, -ms / 100);
  }
  assert.deepEqual(sampleTrackAt(line, -50), [0, -0]);
  assert.deepEqual(sampleTrackAt(line, 1500), [5, -10]);
  assert.deepEqual(sampleTrackAt(line, 1000, 2000), [2.5, -5]);

  const gap = line.map((p, i) => (i === 2 ? null : p));
  assert.deepEqual(sampleTrackAt(gap, 200), [1, -2]);
  for (const ms of [201, 300, 400, 500, 599]) assert.equal(sampleTrackAt(gap, ms), null);
  assert.deepEqual(sampleTrackAt(gap, 600), [3, -6]);
  assert.equal(sampleTrackAt([], 0), null);
});

test("sampleBallAt never invents a ball", () => {
  const { result, resolve } = setup(DEMOS[0]);
  for (const action of ACTIONS) {
    const whatIf = resolve(action);
    ok(whatIf.ballTrack);
    const gap = { ...whatIf, ballTrack: whatIf.ballTrack.map((p, i) => (i === 3 ? null : p)) };
    assert.equal(sampleBallAt(gap, action, result, 500), null);
    for (const ms of [0, 130, 500, 1000]) {
      assert.deepEqual(
        sampleBallAt(whatIf, action, result, ms),
        sampleTrackAt(whatIf.ballTrack, ms)
      );
      assert.equal(sampleBallAt({ ...whatIf, ballTrack: null }, action, result, ms), null);
      for (const ball_status of ["unverified_hidden", "not_available"] as const) {
        const hidden = { ...result, pipeline_meta: { ...result.pipeline_meta!, ball_status } };
        assert.equal(sampleBallAt(whatIf, action, hidden, ms), null);
      }
    }
  }
});

test("interpolateFrameAt: between frames, across scenes, and never across gaps", () => {
  const { result, scene, anchorMs, frameAt } = setup(DEMOS[0]);
  const [a, b] = [frameAt(anchorMs), frameAt(anchorMs + 200)];
  const exact = interpolateFrameAt(result, anchorMs)!;
  assert.deepEqual(exact.positions[0], a.positions[0].xy_m);
  assert.deepEqual(exact.ball, a.ball_xy_m);
  const mid = interpolateFrameAt(result, anchorMs + 100)!;
  close(mid.positions[0]![0], (a.positions[0].xy_m![0] + b.positions[0].xy_m![0]) / 2);
  close(mid.ball![1], (a.ball_xy_m![1] + b.ball_xy_m![1]) / 2);
  ok(interpolateFrameAt(result, scene.start_ms - 100));

  assert.equal(interpolateFrameAt(result, -1), null);
  assert.equal(interpolateFrameAt(result, scene.frames.at(-1)!.t_ms + 1), null);
  assert.equal(interpolateFrameAt(result, NaN), null);

  b.positions[0].xy_m = null;
  b.ball_xy_m = null;
  const gap = interpolateFrameAt(result, anchorMs + 100)!;
  assert.equal(gap.positions[0], null);
  ok(gap.positions[1]);
  assert.equal(gap.ball, null);

  scene.frames = scene.frames.filter((f) => f !== b);
  assert.equal(interpolateFrameAt(result, anchorMs + 100), null);
  result.pipeline_meta!.ball_status = "unverified_hidden";
  assert.equal(interpolateFrameAt(result, anchorMs)!.ball, null);
});

test("eligiblePassReceivers: four teammates, stored target first, else the most open", () => {
  for (const id of DEMOS) {
    const { result, scene, choice, anchorMs } = setup(id);
    const pass = eligiblePassReceivers(result, anchorMs)!;
    assert.equal(pass.receivers.length, 4);
    ok(pass.receivers.every((p) => p.role === "attack" && p.id !== pass.handler.id));
    assert.equal(pass.defaultReceiverId, choice.receiverId);

    scene.prediction!.paths.find((p) => p.action === "pass")!.target_player_id = null;
    const fallback = eligiblePassReceivers(result, anchorMs)!.defaultReceiverId;
    ok(pass.receivers.some((p) => p.id === fallback));

    assert.equal(eligiblePassReceivers(result, anchorMs + 50), null);
    result.pipeline_meta!.ball_status = "unverified_hidden";
    assert.equal(eligiblePassReceivers(result, anchorMs), null);
  }
});

test("decisionOptions offers only what can be compared", () => {
  for (const id of DEMOS) {
    const { result, scene, anchorMs } = setup(id);
    const options = decisionOptions(result, scene, anchorMs);
    assert.deepEqual(options.actions, ACTIONS);
    assert.equal(options.receivers.length, 4);
  }

  // No verified ball: nobody is known to have it, so only stored paths are left.
  const { result, scene, anchorMs } = setup(DEMOS[0]);
  result.pipeline_meta!.ball_status = "unverified_hidden";
  const paths = scene.prediction!.paths;
  const pass = paths.find((p) => p.action === "pass")!;
  assert.deepEqual(decisionOptions(result, scene, anchorMs), {
    receivers: [],
    actions: ["drive", "shot"], // the stored pass is to a teammate who cannot be picked
  });
  pass.target_player_id = null;
  assert.deepEqual(decisionOptions(result, scene, anchorMs).actions, ACTIONS);
  scene.prediction!.paths = paths.filter((p) => p.action !== "drive");
  assert.deepEqual(decisionOptions(result, scene, anchorMs).actions, ["pass", "shot"]);
  scene.prediction!.paths = [];
  assert.deepEqual(decisionOptions(result, scene, anchorMs).actions, []);
});

// --- Court view and nearest defender ---------------------------------------------------------

test("computeCourtFocus: one half view holds every position of each curated demo", () => {
  const expected = { [DEMOS[0]]: "right", [DEMOS[1]]: "left", [DEMOS[2]]: "right" };
  for (const id of DEMOS) {
    const { result, anchorMs, frameAt, resolve } = setup(id);
    const reference = engine.resolveReference(result, anchorMs)!;
    const receivers = eligiblePassReceivers(result, anchorMs)!.receivers;
    const rollouts = [
      resolve("drive"),
      resolve("shot"),
      resolve("pass"),
      ...receivers.map((p) => resolve("pass", p.id)),
    ];
    const pointsOf = (tracks: { points: (XY | null)[] }[]) => tracks.map((t) => t.points);

    for (const rollout of rollouts) {
      // As CompareCourts does it.
      const sets = [
        ...pointsOf([...reference.tracks, ...rollout.tracks]),
        reference.ballTrack ?? [],
        rollout.ballTrack ?? [],
      ];
      const focus = computeCourtFocus(sets);
      assert.equal(focus, expected[id], id);
      const [min, max] = focus === "right" ? [-2, 14] : [-14, 2];
      const anchor = frameAt(anchorMs).positions.map((p) => p.xy_m);
      for (const p of [...anchor, ...sets.flat()]) {
        ok(p && p[0] > min && p[0] < max && Math.abs(p[1]) < 7.5, `${id}: ${p}`);
      }
    }
  }
});

test("computeCourtFocus: full court across both halves, limits, and gaps", () => {
  assert.equal(computeCourtFocus([[[-8, 0]], [[8, 0]]]), "full");
  assert.equal(computeCourtFocus([[[-1.5, 0], [13, 2]]]), "right");
  assert.equal(computeCourtFocus([[[-1.51, 0], [13, 2]]]), "full");
  assert.equal(computeCourtFocus([[[1.5, 0], [-13, 2]]]), "left");
  assert.equal(computeCourtFocus([[[1.51, 0], [-13, 2]]]), "full");
  assert.equal(computeCourtFocus([[null, [5, 0], [NaN, 0]], []]), "right");
  assert.equal(computeCourtFocus([]), "full");
  assert.equal(computeCourtFocus([[null]]), "full");
});

test("nearestDefenderAt: the closest defender, or null when anyone needed is unobserved", () => {
  const { result } = setup(DEMOS[0]);
  const { players } = result;
  const attack = players.filter((p) => p.role === "attack");
  const defense = players.filter((p) => p.role === "defense");
  const spots = new Map<string, XY>([
    ...attack.map((p, i): [string, XY] => [p.id, [i, 0]]),
    ...defense.map((p, i): [string, XY] => [p.id, [10 + i, 0]]),
    [defense[3].id, [3, 4]],
  ]);
  const at = (hidden?: string) => players.map((p) => (p.id === hidden ? null : spots.get(p.id)!));

  assert.deepEqual(nearestDefenderAt(players, at(), attack[0].id), {
    attackerId: attack[0].id,
    defenderId: defense[3].id,
    attackerXY: [0, 0],
    defenderXY: [3, 4],
    distanceM: 5,
  });
  for (const p of [attack[0], ...defense]) {
    assert.equal(nearestDefenderAt(players, at(p.id), attack[0].id), null, p.id);
  }
  ok(nearestDefenderAt(players, at(attack[1].id), attack[0].id), "other attackers do not matter");
  for (const id of [null, "nobody", defense[0].id]) {
    assert.equal(nearestDefenderAt(players, at(), id), null);
  }
});

test("the distance on the court is the one in the observations", () => {
  for (const id of DEMOS) {
    const { result, anchorMs, resolve } = setup(id);
    const reference = engine.resolveReference(result, anchorMs)!;
    const whatIf = resolve("drive");
    const o = computeActionObservation(result, reference, whatIf, "drive");
    ok(o.action === "drive");
    const gapAfter = (tracks: { points: (XY | null)[] }[]) =>
      nearestDefenderAt(
        result.players,
        tracks.map((t) => sampleTrackAt(t.points, 1000)),
        o.handler!.id
      )!.distanceM;
    close(o.refHandlerGapAfterM, gapAfter(reference.tracks));
    close(o.chosenHandlerGapAfterM, gapAfter(whatIf.tracks));
  }
});

// --- Copy and addresses ----------------------------------------------------------------------

test("scene copy never tells what the player went on to do", () => {
  const PASS =
    /킥\s*아웃|패스|kick-?\s?out|\bpass|\bpase|descarga|キックアウト|パス|分球|传球/i;
  const DRIVE = /돌파|\bdriv|penetra|ドライブ|突破/i;
  const SHOT = /슛|\bshot|\bshoot|\btiro|シュート|投篮/i;
  const observed: Record<string, RegExp[]> = {
    "curated-weakside-kickout": [PASS, SHOT], // the drive is part of the set-up
    "curated-pick-and-roll": [PASS, DRIVE, SHOT],
    "curated-transition-split": [PASS, DRIVE, SHOT],
  };
  assert.deepEqual(Object.keys(DICTS).sort(), ["en", "es", "ja", "ko", "zh"]);
  for (const [locale, t] of Object.entries(DICTS)) {
    assert.deepEqual(Object.keys(t.game.sceneContext).sort(), [...DEMOS].sort());
    for (const [id, copy] of Object.entries(t.game.sceneContext)) {
      for (const text of Object.values(copy)) {
        ok(text.length > 0);
        for (const spoiler of observed[id]) ok(!spoiler.test(text), `${locale} ${id}: ${text}`);
      }
    }
  }
});

test("game and analysis addresses survive a round trip, also under a base path", () => {
  const env = import.meta as unknown as { env?: { BASE_URL: string } };
  const open = (path: string) => {
    const { pathname, search } = new URL(withBasePath(path), "https://example.test");
    return parseRoute({ pathname, search } as Location);
  };
  try {
    for (const base of ["/", "/courtlab/"]) {
      env.env = { BASE_URL: base };
      const prefix = base.slice(0, -1);
      const demoId = "curated-weakside-kickout";

      assert.equal(buildGameUrl(demoId), `/play/${demoId}`);
      assert.equal(withBasePath(buildGameUrl(demoId)), `${prefix}/play/${demoId}`);
      assert.deepEqual(open(buildGameUrl(demoId)), { name: "game", demoId });
      assert.deepEqual(open(buildGameUrl("a b/c")), { name: "game", demoId: "a b/c" });
      assert.deepEqual(open("/play"), { name: "game", demoId: null });
      assert.deepEqual(open(buildGameUrl()), { name: "jobs" });

      const moment = { name: "analysis", demoId, sceneId: "scene-02", tMs: 6400 };
      const url = buildAnalysisUrl(demoId, { sceneId: "scene-02", tMs: 6400 });
      assert.equal(url, `/analysis/${demoId}?scene=scene-02&t=6400`);
      assert.deepEqual(open(url), moment);
      assert.deepEqual(open(`/demos/${demoId}?scene=scene-02&t=6400`), moment);
      assert.deepEqual(open(`/demos/${demoId}`), { ...moment, sceneId: null, tMs: null });
    }
    // Only a whole path segment is the base path.
    assert.deepEqual(parseRoute({ pathname: "/courtlabs/play", search: "" } as Location), {
      name: "jobs",
    });
  } finally {
    delete env.env;
  }
});

// --- Metrics ---------------------------------------------------------------------------------

test("classifyShotZone at both rims and on both sides", () => {
  const cases: [XY, string][] = [
    [[11.5, 0], "paint"],
    [[8.2, 2.45], "paint"],
    [[12, 2.0], "paint"],
    [[12, 2.55], "midrange"], // beside the key, though close to the rim
    [[8.1, 0], "midrange"],
    [[9, 4], "midrange"],
    [[12, 6], "midrange"],
    [[12, 6.9], "corner_three"],
    [[11.01, 6.6], "corner_three"],
    [[7, 5.5], "wing_three"],
    [[5.2, 0], "top_three"],
    [[5, 2.6], "top_three"],
    [[-12, 0], "top_three"], // the other team's paint
  ];
  for (const [[x, y], zone] of cases) {
    for (const side of [1, -1]) {
      for (const flip of [1, -1]) {
        assert.equal(classifyShotZone([x * side, y * flip], [12.425 * side, 0]), zone, `${x}, ${y}`);
      }
    }
  }
});

test("passingLaneClearanceM measures to the segment", () => {
  const lane = (...defenders: XY[]) => passingLaneClearanceM([0, 0], [6, 0], defenders);
  assert.equal(lane([3, 0]), 0);
  assert.equal(lane([3, 2.5], [3, -4]), 2.5);
  assert.equal(lane([9, 4]), 5); // past the receiver: to the end point
  assert.equal(lane(), null);
  assert.equal(passingLaneClearanceM([1, 1], [1, 1], [[3, 0]]), null);
});

test("driving space ignores defenders behind the handler; rim gain is signed", () => {
  const hoop: XY = [12.425, 0];
  assert.equal(drivingCorridorClearanceM([5, 0], hoop, [[4, 0], [8, 1.5]]), 1.5);
  assert.equal(drivingCorridorClearanceM([5, 0], hoop, [[5, 2]]), 2);
  assert.equal(drivingCorridorClearanceM([5, 0], hoop, [[4, 0]]), null);
  assert.equal(drivingCorridorClearanceM(hoop, hoop, [[4, 0]]), null);
  close(rimGainM([5, 0], [8, 0], hoop), 3);
  close(rimGainM([8, 0], [5, 0], hoop), -3);
});

const FIELDS: Record<PredictionAction, string[]> = {
  pass: [
    "action",
    "receiver",
    "chosenReceiverGapBeforeM",
    "chosenReceiverGapAfterM",
    "passingLaneClearanceM",
    "refReceiverGapAfterM",
  ],
  drive: [
    "action",
    "handler",
    "chosenHandlerGapBeforeM",
    "chosenHandlerGapAfterM",
    "refHandlerGapAfterM",
    "drivingSpaceM",
    "rimGainM",
  ],
  shot: [
    "action",
    "shooter",
    "chosenShooterGapBeforeM",
    "chosenShooterGapAfterM",
    "refShooterGapAfterM",
    "shotZone",
    "rimDistanceM",
  ],
};

test("observations on the curated demos come from the data, with no score or ranking", () => {
  for (const id of DEMOS) {
    const { result, anchorMs, frameAt, resolve } = setup(id);
    const reference = engine.resolveReference(result, anchorMs)!;
    const { handler } = eligiblePassReceivers(result, anchorMs)!;

    /** Nearest-defender distance, straight from the raw frame. */
    const observedGap = (tMs: number, playerId: string) => {
      const xy = (pid: string) => frameAt(tMs).positions.find((p) => p.player_id === pid)!.xy_m!;
      const [x, y] = xy(playerId);
      return Math.min(
        ...result.players
          .filter((p) => p.role === "defense")
          .map((p) => Math.hypot(xy(p.id)[0] - x, xy(p.id)[1] - y))
      );
    };

    for (const action of ACTIONS) {
      const whatIf = resolve(action);
      const o = computeActionObservation(result, reference, whatIf, action);
      assert.deepEqual(Object.keys(o).sort(), [...FIELDS[action]].sort());
      for (const [key, value] of Object.entries(o)) {
        ok(value !== null, `${id} ${action} ${key}`);
        if (key.endsWith("M")) ok(Number.isFinite(value), `${id} ${action} ${key}`);
      }

      const [player, before, after, refAfter] =
        o.action === "pass"
          ? [o.receiver, o.chosenReceiverGapBeforeM, o.chosenReceiverGapAfterM, o.refReceiverGapAfterM]
          : o.action === "drive"
            ? [o.handler, o.chosenHandlerGapBeforeM, o.chosenHandlerGapAfterM, o.refHandlerGapAfterM]
            : [o.shooter, o.chosenShooterGapBeforeM, o.chosenShooterGapAfterM, o.refShooterGapAfterM];
      assert.equal(player!.id, action === "pass" ? whatIf.cast!.receiver!.id : handler.id);
      close(before, observedGap(anchorMs, player!.id));
      close(refAfter, observedGap(anchorMs + 1000, player!.id));
      close(after, whatIf.after.openness.find((p) => p.player.id === player!.id)!.distance);
      if (o.action === "drive") ok(o.rimGainM! > 0, `${id}: a drive goes to the rim`);
    }
  }
});

test("observations stay null where the data is missing", () => {
  const { result, scene, anchorMs, frameAt, resolve } = setup(DEMOS[0]);
  const drive = resolve("drive");
  const observe = (whatIf = drive) => {
    const o = computeActionObservation(
      result,
      engine.resolveReference(result, anchorMs)!,
      whatIf,
      "drive"
    );
    ok(o.action === "drive");
    return o;
  };

  // One unseen defender might have been the closest.
  frameAt(anchorMs + 1000).positions.find((p) => p.player_id === "p10")!.xy_m = null;
  assert.equal(observe().refHandlerGapAfterM, null);
  ok(observe().chosenHandlerGapAfterM !== null);

  const unknown = observe({ ...drive, cast: null });
  ok(Object.entries(unknown).every(([key, value]) => key === "action" || value === null));

  const otherMoment = engine.resolveReference(result, anchorMs - 1000)!;
  const mismatched = computeActionObservation(result, otherMoment, drive, "drive");
  ok(mismatched.action === "drive" && mismatched.refHandlerGapAfterM === null);

  scene.prediction = null; // no set-up frame, so the attacked rim is unknown
  assert.deepEqual([observe().drivingSpaceM, observe().rimGainM], [null, null]);
});
