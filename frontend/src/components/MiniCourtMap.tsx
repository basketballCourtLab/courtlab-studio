import React, { useState } from "react";
import type { SpatialEventPoint } from "../types/studio";
import { ACTION_LABEL, formatGameClock, formatMeters } from "../lib/spacing";
import { LINE_COLOR, landscape } from "../lib/court";
import { CourtFloor } from "./Court";

interface MiniCourtMapProps {
  points: SpatialEventPoint[];
  selectedSceneId: string | null;
  fanMode: boolean;
  onSelectScene: (sceneId: string) => void;
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export const MiniCourtMap: React.FC<MiniCourtMapProps> = ({ points, selectedSceneId, fanMode, onSelectScene }) => {
  const [hovered, setHovered] = useState<SpatialEventPoint | null>(null);
  // The picked play is drawn last, so it stays on top.
  const ordered = [...points].sort((a, b) => Number(a.id === selectedSceneId) - Number(b.id === selectedSceneId));

  /** The dots are too small for a finger, so a tap picks the closest one. */
  const pickClosest = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const toScreen = e.currentTarget.getScreenCTM();
    if (!toScreen) return;
    const tap = new DOMPoint(e.clientX, e.clientY).matrixTransform(toScreen.inverse());
    let closest: string | null = null;
    let best = 24 / toScreen.a; // 24 screen pixels
    for (const pt of points) {
      const [x, y] = landscape([clamp(pt.x, 14), clamp(pt.y, 7.5)]);
      const away = Math.hypot(x - tap.x, y - tap.y);
      if (away < best) {
        best = away;
        closest = pt.id;
      }
    }
    if (closest) onSelectScene(closest);
  };

  return (
    <div>
      <svg
        viewBox="-40 -40 2880 1580"
        className="block w-full rounded bg-court-run select-none"
        onClick={pickClosest}
        role="img"
        aria-label="Where each play in the list happened"
      >
        <CourtFloor stroke={10} />
        {ordered.map((pt) => {
          const selected = pt.id === selectedSceneId;
          const [x, y] = landscape([clamp(pt.x, 14), clamp(pt.y, 7.5)]);
          const color = fanMode || !pt.action ? "var(--color-court-muted)" : LINE_COLOR[pt.action];
          return (
            <g
              key={pt.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectScene(pt.id);
              }}
              onMouseEnter={() => setHovered(pt)}
              onMouseLeave={() => setHovered((prev) => (prev?.id === pt.id ? null : prev))}
              className="cursor-pointer"
            >
              {selected && <circle cx={x} cy={y} r={78} fill="none" stroke="var(--color-chalk)" strokeWidth={14} />}
              <circle
                cx={x}
                cy={y}
                r={selected || hovered?.id === pt.id ? 46 : 32}
                fill={color}
                stroke="var(--color-court-run)"
                strokeWidth={8}
              />
            </g>
          );
        })}
      </svg>
      <div className="mt-1.5 flex h-5 items-center justify-between gap-3 text-[13px] text-muted tabular-nums">
        {hovered ? (
          <>
            <span className="truncate">
              Q{hovered.period ?? "?"} {formatGameClock(hovered.game_clock)}
              {!fanMode && hovered.action && `, ${ACTION_LABEL[hovered.action].toLowerCase()}`}
              {hovered.has_screen && ", screen"}
            </span>
            <span className="flex-none">{formatMeters(hovered.max_openness_m, 1)} open</span>
          </>
        ) : fanMode ? (
          <span>Moves are hidden. Click a dot to open its play.</span>
        ) : (
          (["pass", "drive", "shot"] as const).map((a) => (
            <span key={a} className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-full border border-court"
                style={{ background: LINE_COLOR[a] }}
                aria-hidden="true"
              />
              {ACTION_LABEL[a]}
            </span>
          ))
        )}
      </div>
    </div>
  );
};
