import React from "react";
import type { PredictionAction } from "../types/api";
import { COURT_END, LOGO_MARK, LOGO_ORANGE } from "../lib/court";

/** Line markings of a full court, drawn lying down in centimeters (2800 x 1500). */
const HALF = (
  <>
    <rect {...COURT_END.key} fill="var(--color-court-key)" />
    <path d={COURT_END.lines} />
    <path d={COURT_END.board} strokeWidth="8" />
    <circle {...COURT_END.rim} strokeWidth="6" />
  </>
);

export const CourtFloor: React.FC<{ stroke?: number }> = ({ stroke = 4 }) => (
  <g fill="none" stroke="var(--color-court-line)" strokeWidth={stroke}>
    <rect width="2800" height="1500" fill="var(--color-court)" />
    {HALF}
    <g transform="rotate(180 1400 750)">{HALF}</g>
    <path d="M1400 0V1500" />
    <circle cx="1400" cy="750" r="180" />
  </g>
);

const xPath = (r: number) => `M${-r} ${-r}L${r} ${r}M${r} ${-r}L${-r} ${r}`;

/** Attacker: a chalk O, orange when they have the ball. */
export const Attacker: React.FC<{ r: number; ball?: boolean; label?: string }> = ({ r, ball, label }) => (
  <>
    <circle r={r} fill={ball ? "var(--color-ball)" : "var(--color-chalk)"} />
    {label && (
      <text textAnchor="middle" dominantBaseline="central" fontSize={r * 1.04} fontWeight={650} fill="#10201b">
        {label}
      </text>
    )}
  </>
);

/** Defender: an X. */
export const Defender: React.FC<{ r: number; width?: number }> = ({ r, width = r * 0.37 }) => (
  <path d={xPath(r)} fill="none" stroke="var(--color-defense)" strokeWidth={width} strokeLinecap="round" />
);

/** Defender with room for a number: the X arms stop at a center disc. */
export const NumberedDefender: React.FC<{
  /** Arm start, on both axes. */
  a: number;
  /** Arm end, on both axes. */
  b: number;
  armStroke: number;
  discR: number;
}> = ({ a, b, armStroke, discR }) => (
  <>
    <path
      d={`M${-b} ${-b}L${-a} ${-a}M${a} ${a}L${b} ${b}M${b} ${-b}L${a} ${-a}M${-a} ${a}L${-b} ${b}`}
      fill="none"
      stroke="var(--color-defense)"
      strokeWidth={armStroke}
      strokeLinecap="round"
    />
    <circle r={discR} fill="var(--color-court-run)" stroke="var(--color-defense)" strokeWidth={5} />
  </>
);

/** "#30 Curry" -> "30", "30" -> "30", "1번" -> "1" */
export const tokenLabel = (label: string): string =>
  label.match(/\d{1,2}/)?.[0] ?? Array.from(label.trim()).slice(0, 2).join("");

const GLYPH: Record<PredictionAction, string> = {
  pass: "M3 12H56M49 5 58 12 49 19",
  drive: "M3 12 9 5 17 19 25 5 33 19 41 5 47 12H58M50 5 59 12 50 19",
  shot: "M3 8.5H53M3 15.5H53M49 3 60 12 49 21",
};

export const ActionGlyph: React.FC<{ action: PredictionAction; width?: number; title?: string }> = ({
  action,
  width = 56,
  title,
}) => (
  <svg
    viewBox="0 0 64 24"
    width={width}
    height={(width * 24) / 64}
    className="block flex-none"
    role={title ? "img" : undefined}
    aria-label={title}
    aria-hidden={title ? undefined : true}
  >
    <path
      d={GLYPH[action]}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={action === "pass" ? "7 6" : undefined}
    />
  </svg>
);

/** Same shape as public/logo.svg, in the theme's flat colors. */
export const Logo: React.FC<{ size?: number; onCourt?: boolean }> = ({ size = 24, onCourt }) => (
  <span className="inline-flex items-center gap-[9px]">
    <svg viewBox="270 270 484 484" width={size} height={size} aria-hidden="true" className="block flex-none">
      <path
        d={LOGO_ORANGE}
        fill="var(--color-ball)"
      />
      <path
        d={LOGO_MARK}
        fill={onCourt ? "var(--color-chalk)" : "var(--mark)"}
      />
    </svg>
    <span className="wordmark" style={{ fontSize: size * 0.8 }}>
      CourtLab
    </span>
  </span>
);
