type XY = [number, number];

// --- Drawing coordinates, in centimeters --------------------------------------
//
// Full FIBA court: 28m x 15m, origin at center, x along length, y along width.
// Positive y is the left side of a team attacking the left hoop.

export const COURT_L = 2800;
export const COURT_W = 1500;

export type Project = (p: XY) => XY;

/** Whole court on its side, attacking the hoop on the left. */
export const landscape: Project = ([x, y]) => [(x + 14) * 100, (7.5 + y) * 100];

/** Court standing up, attacking the hoop at the top. */
export const portrait: Project = ([x, y]) => [(7.5 - y) * 100, (x + 14) * 100];

/** Markings at the left end of a court lying down. Turned 180 degrees they are the right end. */
export const COURT_END = {
  key: { x: 0, y: 505, width: 580, height: 490 },
  lines:
    "M580 570a180 180 0 0 1 0 360M3 90H299A675 675 0 0 1 299 1410H3M120 625H157.5a125 125 0 0 1 0 250H120",
  board: "M120 660V840",
  rim: { cx: 157.5, cy: 750, r: 23 },
};

export const LOGO_ORANGE =
  "M271.38 681.85A290 290 0 0 1 679.85 273.38L552.65 400.58A112 112 0 0 0 398.58 554.65Z";
export const LOGO_MARK =
  "M752.62 342.15A290 290 0 0 1 344.15 750.62L471.35 623.42A112 112 0 0 0 625.42 469.35Z";

export function polyline(points: Array<XY | null | undefined>, project: Project): string {
  const valid: XY[] = [];
  for (const p of points) {
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
      valid.push(project(p));
    }
  }
  if (valid.length < 2) return "";
  return `M${valid.map((p) => `${Math.round(p[0])} ${Math.round(p[1])}`).join("L")}`;
}
