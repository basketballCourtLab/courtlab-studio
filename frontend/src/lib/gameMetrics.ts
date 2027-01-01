import type { Player, PredictionAction, Result } from "../types/api";
import { pointsInPlayerOrder, type WhatIf, type XY } from "./whatif";
import type { ReferenceReplay } from "./whatifEngine";
import { hoopFor } from "./whatifRollout";

/**
 * Distances for the player the chosen action is about. They describe; they do not rank actions,
 * estimate scoring, or name a right answer. Null always means "not known", never zero.
 */

export type ShotZone = "paint" | "midrange" | "corner_three" | "wing_three" | "top_three";

const dist = (a: XY, b: XY): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** FIBA half court of the given rim, which is at [±12.425, 0]. */
export function classifyShotZone(shooterXY: XY, hoopXY: XY): ShotZone {
  /** Towards the attacked baseline, so the far half is negative. */
  const x = shooterXY[0] * Math.sign(hoopXY[0]);
  const y = Math.abs(shooterXY[1]);
  const rim = dist(shooterXY, hoopXY);
  // The painted key, as CourtFloor draws it.
  if (x >= 8.2 && y <= 2.45) return "paint";
  if (x >= 11.01 && y >= 6.6) return "corner_three";
  if (rim >= 6.75) return y <= 2.6 ? "top_three" : "wing_three";
  return "midrange";
}

/** Position along from->to, where 0 is from and 1 is to. Not limited to the segment. */
const along = (p: XY, from: XY, to: XY): number => {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  return ((p[0] - from[0]) * dx + (p[1] - from[1]) * dy) / (dx * dx + dy * dy);
};

/** Smallest distance from any defender to the segment. Null: no defenders, or no segment. */
function clearance(from: XY, to: XY, defenders: XY[]): number | null {
  if (defenders.length === 0 || dist(from, to) === 0) return null;
  return Math.min(
    ...defenders.map((d) => {
      const k = Math.min(Math.max(along(d, from, to), 0), 1);
      return dist(d, [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]);
    })
  );
}

export const passingLaneClearanceM = (
  passerXY: XY,
  receiverXY: XY,
  defenders: XY[]
): number | null => clearance(passerXY, receiverXY, defenders);

/** Defenders behind the handler do not count. Null also when no defender is level or ahead. */
export const drivingCorridorClearanceM = (
  handlerXY: XY,
  hoopXY: XY,
  defenders: XY[]
): number | null =>
  clearance(handlerXY, hoopXY, defenders.filter((d) => along(d, handlerXY, hoopXY) >= 0));

export const rimDistanceM = (xy: XY, hoopXY: XY): number => dist(xy, hoopXY);

/** Metres closer to the rim. Negative: farther away. */
export const rimGainM = (beforeXY: XY, afterXY: XY, hoopXY: XY): number =>
  dist(beforeXY, hoopXY) - dist(afterXY, hoopXY);

/** "Before" is the decision moment, "after" is one second later. "ref" is what really happened. */
export type ActionObservationData =
  | {
      action: "pass";
      receiver: Player | null;
      chosenReceiverGapBeforeM: number | null;
      chosenReceiverGapAfterM: number | null;
      passingLaneClearanceM: number | null;
      refReceiverGapAfterM: number | null;
    }
  | {
      action: "drive";
      handler: Player | null;
      chosenHandlerGapBeforeM: number | null;
      chosenHandlerGapAfterM: number | null;
      refHandlerGapAfterM: number | null;
      /** At the decision moment. */
      drivingSpaceM: number | null;
      rimGainM: number | null;
    }
  | {
      action: "shot";
      shooter: Player | null;
      chosenShooterGapBeforeM: number | null;
      chosenShooterGapAfterM: number | null;
      refShooterGapAfterM: number | null;
      /** Zone and distance are where the shot is taken: at the decision moment. */
      shotZone: ShotZone | null;
      rimDistanceM: number | null;
    };

type Tracks = ReferenceReplay["tracks"];

const BEFORE = 0;
const AFTER = 5;

const pointOf = (tracks: Tracks, player: Player | null, step: number): XY | null =>
  tracks.find((t) => t.player.id === player?.id)?.points[step] ?? null;

/** Null unless every defender is known: the missing one could be the closest. */
function defendersAt(tracks: Tracks, step: number): XY[] | null {
  const points = tracks.filter((t) => t.player.role === "defense").map((t) => t.points[step]);
  const seen = points.filter((p): p is XY => p != null);
  return seen.length > 0 && seen.length === points.length ? seen : null;
}

function gapAt(tracks: Tracks, player: Player | null, step: number): number | null {
  const xy = pointOf(tracks, player, step);
  const defenders = defendersAt(tracks, step);
  return xy && defenders ? Math.min(...defenders.map((d) => dist(xy, d))) : null;
}

/**
 * The attacked rim. Read from a stored decision frame, where the team is set up, because at other
 * moments players may still be in the backcourt.
 */
function attackedHoop(result: Result, anchorMs: number): XY | null {
  const stored = result.scenes.filter((s) => s.prediction);
  const scene = stored.find((s) => s.prediction?.anchor_ms === anchorMs) ?? stored[0];
  const frame = scene?.frames.find((f) => f.t_ms === scene.prediction?.anchor_ms);
  if (!frame) return null;
  const attackers = result.players.filter((p) => p.role === "attack");
  const points = pointsInPlayerOrder(attackers, frame.positions).filter((p) => p !== null);
  return points.length > 0 && points.length === attackers.length ? hoopFor(points) : null;
}

export function computeActionObservation(
  result: Result,
  reference: ReferenceReplay,
  chosen: WhatIf,
  action: PredictionAction
): ActionObservationData {
  const actor = chosen.cast?.actor ?? null;
  const subject = action === "pass" ? chosen.cast?.receiver ?? null : actor;
  const before = gapAt(chosen.tracks, subject, BEFORE);
  const after = gapAt(chosen.tracks, subject, AFTER);
  // Two different moments cannot be compared.
  const refAfter =
    reference.anchorMs === chosen.anchorMs ? gapAt(reference.tracks, subject, AFTER) : null;

  const actorXY = pointOf(chosen.tracks, actor, BEFORE);
  const defenders = defendersAt(chosen.tracks, BEFORE);
  const hoop = attackedHoop(result, chosen.anchorMs);

  switch (action) {
    case "pass": {
      const receiverXY = pointOf(chosen.tracks, subject, BEFORE);
      return {
        action,
        receiver: subject,
        chosenReceiverGapBeforeM: before,
        chosenReceiverGapAfterM: after,
        passingLaneClearanceM:
          actorXY && receiverXY && defenders
            ? passingLaneClearanceM(actorXY, receiverXY, defenders)
            : null,
        refReceiverGapAfterM: refAfter,
      };
    }
    case "drive": {
      const endXY = pointOf(chosen.tracks, actor, AFTER);
      return {
        action,
        handler: subject,
        chosenHandlerGapBeforeM: before,
        chosenHandlerGapAfterM: after,
        refHandlerGapAfterM: refAfter,
        drivingSpaceM:
          actorXY && hoop && defenders ? drivingCorridorClearanceM(actorXY, hoop, defenders) : null,
        rimGainM: actorXY && endXY && hoop ? rimGainM(actorXY, endXY, hoop) : null,
      };
    }
    case "shot":
      return {
        action,
        shooter: subject,
        chosenShooterGapBeforeM: before,
        chosenShooterGapAfterM: after,
        refShooterGapAfterM: refAfter,
        shotZone: actorXY && hoop ? classifyShotZone(actorXY, hoop) : null,
        rimDistanceM: actorXY && hoop ? rimDistanceM(actorXY, hoop) : null,
      };
  }
}
