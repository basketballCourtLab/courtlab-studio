import type {
  ActionKey,
  FramePlayers,
  Point,
  SceneDetail,
  SpacingMetrics,
  ViewMode,
} from "../types/studio";

// FIBA 28 x 15 m canonical constants
export const COURT_LENGTH_M = 28;
export const COURT_WIDTH_M = 15;
export const COURT_HALF_X = 14;
export const COURT_HALF_Y = 7.5;
export const HOOP_X_LEFT = -12.425;
export const HOOP_X_RIGHT = 12.425;
export const THREE_PT_RADIUS = 6.75;
export const THREE_PT_CORNER_Y = 6.6;
export const KEY_LENGTH = 5.8;
export const KEY_WIDTH = 4.9;
export const RESTRICTED_RADIUS = 1.25;
export const CENTER_CIRCLE_RADIUS = 1.8;

export const ACTION_IDX: Record<ActionKey, number> = {
  pass: 0,
  drive: 1,
  shot: 2,
};

export const ACTION_LABEL_KO: Record<ActionKey, string> = {
  pass: "패스",
  drive: "돌파",
  shot: "슛",
};

export const MODE_LABEL_KO: Record<ViewMode, string> = {
  actual: "관측 (Actual)",
  pass: "패스 (Pass)",
  drive: "돌파 (Drive)",
  shot: "슛 (Shot)",
};

export const MODE_SHORT_KO: Record<ViewMode, string> = {
  actual: "관측",
  pass: "패스",
  drive: "돌파",
  shot: "슛",
};

export const ACTION_COLOR: Record<ActionKey, string> = {
  pass: "#38BDF8",
  drive: "#FF9225",
  shot: "#34D399",
};

export const MODE_COLOR: Record<ViewMode, string> = {
  actual: "#F1F3F5",
  pass: "#38BDF8",
  drive: "#FF9225",
  shot: "#34D399",
};

export const DEFAULT_DEMO_QUESTION =
  "돌파 직전 반대편 공격수에게 어느 정도의 공간이 있었는가?";

export const HISTORY_STEPS = 11; // indices 0..10 => -2.0s .. 0.0s
export const FUTURE_STEPS = 5; // +0.2s .. +1.0s
export const TOTAL_TIMELINE_STEPS = HISTORY_STEPS + FUTURE_STEPS; // 16 indices: 0..15
export const ANCHOR_TIMELINE_IDX = 10; // t = 0.0s

/** Convert unified timeline index (0..15) to seconds relative to anchor (0.0s). */
export function timelineIdxToSec(idx: number): number {
  return Number(((idx - ANCHOR_TIMELINE_IDX) * 0.2).toFixed(1));
}

/** Convert unified timeline index (0..15) to future step s (0..5). Clamped at 0 during history. */
export function timelineIdxToFutureStep(idx: number): number {
  return Math.max(0, Math.min(FUTURE_STEPS, idx - ANCHOR_TIMELINE_IDX));
}

export function isValidPoint(p: Point | undefined): p is [number, number] {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === "number" &&
    typeof p[1] === "number" &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1])
  );
}

/** Compute exact spacing metrics per ARCHITECTURE.md §4. */
export function computeSpacingMetrics(players: FramePlayers | undefined): SpacingMetrics {
  if (!players || players.length === 0) {
    return {
      attack_width_m: null,
      defense_width_m: null,
      attack_depth_m: null,
      nearest_defender_m: [null, null, null, null, null],
      max_openness_m: null,
      most_open_slot: null,
      avg_openness_m: null,
      missing_count: 10,
    };
  }

  const offPoints: ([number, number] | null)[] = [];
  const defValid: [number, number][] = [];
  let missingCount = 0;

  for (let i = 0; i < 10; i++) {
    const p = players[i];
    if (!isValidPoint(p)) {
      missingCount++;
      if (i < 5) offPoints.push(null);
    } else if (i < 5) {
      offPoints.push(p);
    } else {
      defValid.push(p);
    }
  }

  const offValid = offPoints.filter((p): p is [number, number] => p !== null);

  let attackWidth: number | null = null;
  let attackDepth: number | null = null;
  if (offValid.length >= 2) {
    const ys = offValid.map((p) => p[1]);
    const xs = offValid.map((p) => p[0]);
    attackWidth = Math.max(...ys) - Math.min(...ys);
    attackDepth = Math.max(...xs) - Math.min(...xs);
  }

  let defenseWidth: number | null = null;
  if (defValid.length >= 2) {
    const ys = defValid.map((p) => p[1]);
    defenseWidth = Math.max(...ys) - Math.min(...ys);
  }

  const nearestDefender: (number | null)[] = [];
  let maxOpen: number | null = null;
  let mostOpenSlot: number | null = null;
  let openSum = 0;
  let openCount = 0;

  for (let i = 0; i < 5; i++) {
    const op = offPoints[i];
    if (!op || defValid.length === 0) {
      nearestDefender.push(null);
      continue;
    }
    let minD = Infinity;
    for (const dp of defValid) {
      const d = Math.hypot(op[0] - dp[0], op[1] - dp[1]);
      if (d < minD) minD = d;
    }
    nearestDefender.push(minD);
    openSum += minD;
    openCount++;
    if (maxOpen === null || minD > maxOpen) {
      maxOpen = minD;
      mostOpenSlot = i;
    }
  }

  return {
    attack_width_m: attackWidth,
    defense_width_m: defenseWidth,
    attack_depth_m: attackDepth,
    nearest_defender_m: nearestDefender,
    max_openness_m: maxOpen,
    most_open_slot: mostOpenSlot,
    avg_openness_m: openCount > 0 ? openSum / openCount : null,
    missing_count: missingCount,
  };
}

/** Get players for a given scene, mode, and unified timeline index (0..15). */
export function getFrameForMode(
  scene: SceneDetail,
  mode: ViewMode,
  timelineIdx: number
): FramePlayers {
  const emptyFrame: FramePlayers = Array.from({ length: 10 }, () => null);

  if (timelineIdx < ANCHOR_TIMELINE_IDX) {
    if (scene.history && scene.history[timelineIdx]) {
      return scene.history[timelineIdx];
    }
    return scene.actual?.[0] ?? emptyFrame;
  }

  const step = timelineIdxToFutureStep(timelineIdx);
  if (step === 0) {
    // Anchor frame
    if (scene.actual && scene.actual[0]) return scene.actual[0];
    if (scene.history && scene.history[ANCHOR_TIMELINE_IDX]) {
      return scene.history[ANCHOR_TIMELINE_IDX];
    }
    return emptyFrame;
  }

  if (mode === "actual") {
    return scene.actual?.[step] ?? emptyFrame;
  }

  const aIdx = ACTION_IDX[mode];
  return scene.paths?.[aIdx]?.[step - 1] ?? emptyFrame;
}

/**
 * Resolve occluded (null) player positions using the most recent valid
 * observation at or before timelineIdx so the court can display a dashed `?` ring.
 */
export function resolveLastKnownPositions(
  scene: SceneDetail,
  mode: ViewMode,
  timelineIdx: number
): { pos: [number, number] | null; occluded: boolean; ageFrames: number }[] {
  const current = getFrameForMode(scene, mode, timelineIdx);
  return current.map((pt, slot) => {
    if (isValidPoint(pt)) {
      return { pos: pt, occluded: false, ageFrames: 0 };
    }
    // Search backwards through timeline
    for (let t = timelineIdx - 1; t >= 0; t--) {
      const candidateFrame =
        t < ANCHOR_TIMELINE_IDX
          ? scene.history?.[t]
          : getFrameForMode(scene, t === ANCHOR_TIMELINE_IDX ? "actual" : mode, t);
      const cp = candidateFrame?.[slot];
      if (isValidPoint(cp)) {
        return { pos: cp, occluded: true, ageFrames: timelineIdx - t };
      }
    }
    // Fallback: check anchor frame
    const anchorPt = scene.actual?.[0]?.[slot];
    if (isValidPoint(anchorPt)) {
      return { pos: anchorPt, occluded: true, ageFrames: Math.abs(timelineIdx - ANCHOR_TIMELINE_IDX) };
    }
    return { pos: null, occluded: true, ageFrames: -1 };
  });
}

/** Find the nearest valid defender index & distance for each offense slot. */
export function computeNearestDefenderLinks(
  frame: FramePlayers
): { offSlot: number; defSlot: number; dist: number; from: [number, number]; to: [number, number] }[] {
  const links: { offSlot: number; defSlot: number; dist: number; from: [number, number]; to: [number, number] }[] = [];
  for (let i = 0; i < 5; i++) {
    const op = frame[i];
    if (!isValidPoint(op)) continue;
    let bestDist = Infinity;
    let bestDef = -1;
    let bestPt: [number, number] | null = null;
    for (let j = 5; j < 10; j++) {
      const dp = frame[j];
      if (!isValidPoint(dp)) continue;
      const d = Math.hypot(op[0] - dp[0], op[1] - dp[1]);
      if (d < bestDist) {
        bestDist = d;
        bestDef = j;
        bestPt = dp;
      }
    }
    if (bestDef >= 0 && bestPt) {
      links.push({ offSlot: i, defSlot: bestDef, dist: bestDist, from: op, to: bestPt });
    }
  }
  return links;
}

/** Compute difference between metric value and reference metric value. */
export function deltaValue(val: number | null, ref: number | null): number | null {
  if (val === null || ref === null) return null;
  return val - ref;
}

/** Format game clock seconds (e.g. 512.4 -> "8:32"). */
export function formatGameClock(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "--:--";
  const clamped = Math.max(0, Math.floor(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatMeters(val: number | null | undefined, digits = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return `${val.toFixed(digits)}m`;
}

export function formatDelta(val: number | null | undefined, digits = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const sign = val > 0.004 ? "+" : val < -0.004 ? "" : "±";
  return `${sign}${val.toFixed(digits)}m`;
}

export function formatPct(val: number | null | undefined, digits = 1): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return `${(val * 100).toFixed(digits)}%`;
}

export function formatTimeOffset(timelineIdx: number): string {
  const sec = timelineIdxToSec(timelineIdx);
  if (Math.abs(sec) < 0.01) return "0.0s (기준)";
  return sec > 0 ? `+${sec.toFixed(1)}s` : `${sec.toFixed(1)}s`;
}

/** Infer which hoop the offense is likely attacking (left -12.425 or right +12.425). */
export function inferAttackingSide(scene: SceneDetail): "left" | "right" {
  const ev = scene.meta?.event_location;
  if (ev && Number.isFinite(ev[0])) {
    return ev[0] < 0 ? "left" : "right";
  }
  const anchor = scene.actual?.[0];
  if (anchor) {
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < 5; i++) {
      const p = anchor[i];
      if (isValidPoint(p)) {
        sum += p[0];
        cnt++;
      }
    }
    if (cnt > 0) return sum / cnt < 0 ? "left" : "right";
  }
  return "right";
}

export function argmax(arr: number[] | null | undefined): number | null {
  if (!arr || arr.length === 0) return null;
  let bestIdx = 0;
  let bestVal = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > bestVal) {
      bestVal = arr[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Map canonical meters (x in [-14, 14], y in [-7.5, 7.5]) to SVG coordinates with padding. */
export function createCourtProjector(viewW: number, viewH: number, padX = 24, padY = 20) {
  const innerW = viewW - padX * 2;
  const innerH = viewH - padY * 2;
  const toX = (mx: number) => padX + ((mx + COURT_HALF_X) / COURT_LENGTH_M) * innerW;
  // Flip Y so positive Y is top of court for crisp broadcast perspective
  const toY = (my: number) => padY + ((COURT_HALF_Y - my) / COURT_WIDTH_M) * innerH;
  const scaleX = innerW / COURT_LENGTH_M;
  const scaleY = innerH / COURT_WIDTH_M;
  return { toX, toY, scaleX, scaleY, innerW, innerH, padX, padY };
}
