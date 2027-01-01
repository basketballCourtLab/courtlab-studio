import type { PredictionAction } from "../types/api";

/**
 * Port of the rule-based WhatIf class in scripts/build_nba_demos.py, so the moment and the
 * pass receiver can be chosen in the browser. Keep the two in step: at the stored anchor, with
 * the default receiver, rollout() must reproduce the stored paths of ROLLOUT_MODEL.
 */
export const ROLLOUT_MODEL = "playif-whatif-demo-v1";

type Vec = [number, number];
type Goal = [goal: Vec, topSpeed: number];

const STEP_S = 0.2;
const STEPS = 5;
const SUBSTEPS = 10;
const MAX_ACCEL = 9;
const MAX_X = 13.6;
const MAX_Y = 7.1;
const FIVE = [0, 1, 2, 3, 4];

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sign = (n: number) => (n < 0 ? -1 : 1);
const clamp = (n: number, limit: number) => Math.min(Math.max(n, -limit), limit);
const clampCourt = (p: Vec): Vec => [clamp(p[0], MAX_X), clamp(p[1], MAX_Y)];
const lerp = (a: Vec, b: Vec, k: number): Vec => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

/** The point `metres` from a in the direction of b (negative: away from b). */
const toward = (a: Vec, b: Vec, metres: number): Vec => lerp(a, b, metres / (dist(a, b) || 1));

const cap = (v: Vec, limit: number): Vec => {
  const n = Math.hypot(v[0], v[1]);
  return n <= limit ? v : [(v[0] * limit) / n, (v[1] * limit) / n];
};

/** First item with the smallest score, like Python's min(key=...). */
const minBy = <T>(items: T[], score: (item: T) => number): T =>
  items.reduce((best, item) => (score(item) < score(best) ? item : best));

function permutations(items: number[]): number[][] {
  if (items.length < 2) return [items];
  return items.flatMap((x, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest])
  );
}

export interface RolloutInput {
  /** Ten positions, attackers first: 0.2s before the anchor, and at the anchor. */
  before: Vec[];
  anchor: Vec[];
  ball: Vec;
  /** Rim under attack. Players may still be in the backcourt, so it cannot come from `anchor`. */
  hoop: Vec;
}

/** Farther than this from every attacker, the ball is in flight: nobody can act with it. */
const POSSESSION_M = 1;

/** The attacker with the ball, or null while it is in flight. */
export function ballHolder(anchor: Vec[], ball: Vec): number | null {
  const nearest = minBy(FIVE, (i) => dist(anchor[i], ball));
  return dist(anchor[nearest], ball) <= POSSESSION_M ? nearest : null;
}

/** The rim attacked by a team already set up in the frontcourt. */
export const hoopFor = (attackers: Vec[]): Vec => [
  12.425 * sign(attackers.reduce((sum, p) => sum + p[0], 0)),
  0,
];

/** Off-ball attackers, nearest the rim first. */
const offBall = ({ anchor, hoop }: Pick<RolloutInput, "anchor" | "hoop">, actor: number): number[] =>
  FIVE.filter((i) => i !== actor).sort((i, j) => dist(anchor[i], hoop) - dist(anchor[j], hoop));

/** Most open perimeter teammate, with a bonus for the weak side. */
export function defaultReceiver(input: Pick<RolloutInput, "anchor" | "hoop">, actor: number): number {
  const { anchor, hoop } = input;
  const others = offBall(input, actor);
  const perimeter = others.filter((i) => dist(anchor[i], hoop) > 4);
  const value = (i: number) =>
    Math.min(...anchor.slice(5).map((d) => dist(anchor[i], d))) +
    (anchor[i][1] * anchor[actor][1] < 0 ? 1.5 : 0);
  return minBy(perimeter.length > 0 ? perimeter : others, (i) => -value(i));
}

/** Positions of all ten players at +0.2s ... +1.0s. */
export function rollout(
  input: RolloutInput,
  action: PredictionAction,
  actor: number,
  receiver: number
): Vec[][] {
  const start = input.anchor;
  const hoop = input.hoop;
  const others = offBall(input, actor);
  // One-to-one matchups with the smallest total distance: guard[attacker] = defender.
  const guard = minBy(permutations(FIVE), (perm) =>
    perm.reduce((sum, d, i) => sum + dist(start[i], start[d + 5]), 0)
  ).map((d) => d + 5);
  // Backward difference: the rollout must not peek at the observed future.
  let velocity = start.map((b, i): Vec => {
    const a = input.before[i];
    return cap([(b[0] - a[0]) / STEP_S, (b[1] - a[1]) / STEP_S], 6);
  });
  const startVelocity = velocity;

  /** Slide toward the near sideline while easing off the rim. */
  const spaceOut = (i: number, metres: number): Vec => {
    const [x, y] = start[i];
    return clampCourt([x - 0.3 * metres * sign(hoop[0]), y + sign(y) * metres]);
  };

  const goalsFor: Record<PredictionAction, (now: Vec[]) => Goal[]> = {
    pass: (now) => {
      const out: Goal[] = [];
      const side = sign(start[receiver][1]);
      for (const i of others) out[i] = [spaceOut(i, i === receiver ? 0.9 : 1.8), 4];
      out[actor] = [toward(start[actor], hoop, -0.5), 2.5];
      guard.forEach((d, i) => {
        if (i === receiver) {
          out[d] = [toward(now[receiver], hoop, 0.9), 6.2]; // hard closeout
        } else {
          const sag = lerp(start[i], hoop, 0.3); // shift with the ball
          out[d] = [[sag[0], sag[1] + 1.2 * side], 4];
        }
      });
      return out;
    },
    drive: (now) => {
      const out: Goal[] = [];
      out[actor] = [toward(hoop, now[actor], 0.6), 6.2];
      for (const i of others) out[i] = [spaceOut(i, 0.8), 3];
      const onBall = guard[actor];
      out[onBall] = [toward(now[actor], hoop, 0.9), 5.6];
      let helpers = guard.filter((d) => d !== onBall);
      const rim = minBy(helpers, (d) => dist(start[d], hoop));
      out[rim] = [toward(hoop, now[actor], 1.3), 5];
      helpers = helpers.filter((d) => d !== rim);
      const lane = lerp(start[actor], hoop, 0.6);
      const nearest = minBy(helpers, (d) => dist(start[d], lane));
      out[nearest] = [lane, 5];
      for (const d of helpers) {
        // sink toward the paint, leaving the shooters
        if (d !== nearest) out[d] = [lerp(start[d], toward(hoop, [0, 0], 2.5), 0.4), 4];
      }
      return out;
    },
    shot: (now) => {
      const out: Goal[] = [];
      const [vx, vy] = startVelocity[actor];
      const [x, y] = start[actor];
      out[actor] = [clampCourt([x + 0.15 * vx, y + 0.15 * vy]), 2];
      const crash = others.slice(0, 2);
      for (const i of others) {
        out[i] = crash.includes(i)
          ? [toward(hoop, start[i], 1.6), 5]
          : [[start[i][0] - 4 * sign(hoop[0]), start[i][1] * 0.7], 5];
      }
      guard.forEach((d, i) => {
        out[d] =
          i === actor
            ? [toward(now[actor], hoop, 0.6), 6.2]
            : [toward(hoop, start[i], crash.includes(i) ? 2.3 : 2.6), 4.5]; // inside position
      });
      return out;
    },
  };

  const dt = STEP_S / SUBSTEPS;
  let now = start;
  const steps: Vec[][] = [];
  for (let n = 1; n <= STEPS * SUBSTEPS; n++) {
    const from = now;
    const goals = goalsFor[action](from);
    velocity = from.map((p, i): Vec => {
      const [goal, speed] = goals[i];
      let want = cap([(goal[0] - p[0]) / 0.35, (goal[1] - p[1]) / 0.35], speed);
      from.forEach((q, j) => {
        const gap = dist(p, q);
        if (j !== i && gap > 0 && gap < 0.8) {
          const push = (6 * (1 - gap / 0.8)) / gap; // bodies do not overlap
          want = [want[0] + (p[0] - q[0]) * push, want[1] + (p[1] - q[1]) * push];
        }
      });
      want = cap(want, 6.2);
      const v = velocity[i];
      const dv = cap([want[0] - v[0], want[1] - v[1]], MAX_ACCEL * dt);
      return [v[0] + dv[0], v[1] + dv[1]];
    });
    now = from.map((p, i) => clampCourt([p[0] + velocity[i][0] * dt, p[1] + velocity[i][1] * dt]));
    if (n % SUBSTEPS === 0) {
      steps.push(now.map(([x, y]): Vec => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]));
    }
  }
  return steps;
}
