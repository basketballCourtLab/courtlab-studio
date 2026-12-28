import React, { useMemo, useState } from "react";
import type { SpatialEventPoint } from "../types/studio";
import {
  ACTION_COLOR,
  ACTION_LABEL_KO,
  COURT_HALF_X,
  COURT_HALF_Y,
  COURT_LENGTH_M,
  COURT_WIDTH_M,
  HOOP_X_LEFT,
  HOOP_X_RIGHT,
  KEY_LENGTH,
  KEY_WIDTH,
  THREE_PT_CORNER_Y,
  THREE_PT_RADIUS,
  createCourtProjector,
  formatGameClock,
  formatMeters,
} from "../lib/spacing";

interface MiniCourtMapProps {
  points: SpatialEventPoint[];
  selectedSceneId: string | null;
  fanMode: boolean;
  onSelectScene: (sceneId: string) => void;
}

const W = 280;
const H = 154;

function buildArcPath(
  hoopX: number,
  isLeft: boolean,
  proj: ReturnType<typeof createCourtProjector>
): string {
  const dir = isLeft ? 1 : -1;
  const dy = THREE_PT_CORNER_Y;
  const dx = Math.sqrt(Math.max(0, THREE_PT_RADIUS * THREE_PT_RADIUS - dy * dy));
  const cornerX = hoopX + dir * dx;
  const xBase = isLeft ? -COURT_HALF_X : COURT_HALF_X;

  const p0x = proj.toX(xBase);
  const p0y = proj.toY(dy);
  const p1x = proj.toX(cornerX);
  const p1y = proj.toY(dy);
  const p2x = proj.toX(cornerX);
  const p2y = proj.toY(-dy);
  const p3x = proj.toX(xBase);
  const p3y = proj.toY(-dy);
  const rx = THREE_PT_RADIUS * proj.scaleX;
  const ry = THREE_PT_RADIUS * proj.scaleY;
  const sweep = isLeft ? 1 : 0;

  return `M ${p0x} ${p0y} L ${p1x} ${p1y} A ${rx} ${ry} 0 0 ${sweep} ${p2x} ${p2y} L ${p3x} ${p3y}`;
}

export const MiniCourtMap: React.FC<MiniCourtMapProps> = ({
  points,
  selectedSceneId,
  fanMode,
  onSelectScene,
}) => {
  const [hovered, setHovered] = useState<SpatialEventPoint | null>(null);
  const proj = useMemo(() => createCourtProjector(W, H, 10, 8), []);

  const left3 = useMemo(() => buildArcPath(HOOP_X_LEFT, true, proj), [proj]);
  const right3 = useMemo(() => buildArcPath(HOOP_X_RIGHT, false, proj), [proj]);

  const courtX = proj.toX(-COURT_HALF_X);
  const courtY = proj.toY(COURT_HALF_Y);
  const courtW = COURT_LENGTH_M * proj.scaleX;
  const courtH = COURT_WIDTH_M * proj.scaleY;

  return (
    <div className="relative overflow-hidden rounded-lg border border-[#252D38] bg-[#0F141B] p-1.5">
      <div className="mb-1 flex items-center justify-between px-1 text-[10px]">
        <span className="font-medium tracking-wide text-[#9AA5B4]">
          공간 이벤트 맵 (28×15m)
        </span>
        {fanMode ? (
          <span className="text-[#FF9225]">행동 색상 숨김</span>
        ) : (
          <div className="flex items-center gap-2 text-[#8A95A5]">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
              패스
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF9225]" />
              돌파
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
              슛
            </span>
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full select-none rounded border border-[#1E2631] bg-[#131922]"
      >
        {/* Court surface */}
        <rect
          x={courtX}
          y={courtY}
          width={courtW}
          height={courtH}
          fill="#171E28"
          stroke="#2F3B4D"
          strokeWidth={1.1}
        />
        {/* Half-court line */}
        <line
          x1={proj.toX(0)}
          y1={proj.toY(COURT_HALF_Y)}
          x2={proj.toX(0)}
          y2={proj.toY(-COURT_HALF_Y)}
          stroke="#2B3646"
          strokeWidth={0.9}
        />
        {/* Center circle */}
        <ellipse
          cx={proj.toX(0)}
          cy={proj.toY(0)}
          rx={1.8 * proj.scaleX}
          ry={1.8 * proj.scaleY}
          fill="none"
          stroke="#2B3646"
          strokeWidth={0.9}
        />
        {/* Keys */}
        <rect
          x={proj.toX(-COURT_HALF_X)}
          y={proj.toY(KEY_WIDTH / 2)}
          width={KEY_LENGTH * proj.scaleX}
          height={KEY_WIDTH * proj.scaleY}
          fill="#1D2633"
          stroke="#2F3B4D"
          strokeWidth={0.9}
        />
        <rect
          x={proj.toX(COURT_HALF_X - KEY_LENGTH)}
          y={proj.toY(KEY_WIDTH / 2)}
          width={KEY_LENGTH * proj.scaleX}
          height={KEY_WIDTH * proj.scaleY}
          fill="#1D2633"
          stroke="#2F3B4D"
          strokeWidth={0.9}
        />
        {/* 3pt arcs */}
        <path d={left3} fill="none" stroke="#2F3B4D" strokeWidth={0.9} />
        <path d={right3} fill="none" stroke="#2F3B4D" strokeWidth={0.9} />
        {/* Hoops */}
        <circle
          cx={proj.toX(HOOP_X_LEFT)}
          cy={proj.toY(0)}
          r={2.5}
          fill="none"
          stroke="#FF9225"
          strokeOpacity={0.7}
          strokeWidth={0.9}
        />
        <circle
          cx={proj.toX(HOOP_X_RIGHT)}
          cy={proj.toY(0)}
          r={2.5}
          fill="none"
          stroke="#FF9225"
          strokeOpacity={0.7}
          strokeWidth={0.9}
        />

        {/* Event points */}
        {points.map((pt) => {
          const isSelected = pt.id === selectedSceneId;
          const isHover = hovered?.id === pt.id;
          const cx = proj.toX(Math.max(-COURT_HALF_X, Math.min(COURT_HALF_X, pt.x)));
          const cy = proj.toY(Math.max(-COURT_HALF_Y, Math.min(COURT_HALF_Y, pt.y)));
          const color = fanMode
            ? "#94A3B8"
            : pt.action
              ? ACTION_COLOR[pt.action]
              : "#94A3B8";

          return (
            <g
              key={pt.id}
              onClick={() => onSelectScene(pt.id)}
              onMouseEnter={() => setHovered(pt)}
              onMouseLeave={() => setHovered((prev) => (prev?.id === pt.id ? null : prev))}
              className="cursor-pointer"
            >
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={7.5}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth={1.3}
                  strokeOpacity={0.95}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 4.4 : isHover ? 4.2 : 2.9}
                fill={color}
                fillOpacity={isSelected ? 1 : isHover ? 0.95 : 0.72}
                stroke={isSelected ? "#0D1014" : "#0D1014"}
                strokeWidth={isSelected ? 1.1 : 0.6}
              />
            </g>
          );
        })}
      </svg>

      {/* Hover bar */}
      <div className="mt-1 flex h-4 items-center justify-between px-1 text-[10px] text-[#8A95A5]">
        {hovered ? (
          <>
            <span className="truncate">
              <strong className="text-[#E2E8F0]">
                Q{hovered.period ?? "?"} {formatGameClock(hovered.game_clock)}
              </strong>
              {" · "}
              {fanMode ? (
                <span className="text-[#FF9225]">행동 숨김</span>
              ) : (
                <span style={{ color: hovered.action ? ACTION_COLOR[hovered.action] : "#94A3B8" }}>
                  {hovered.action ? ACTION_LABEL_KO[hovered.action] : "미분류"}
                </span>
              )}
              {hovered.has_screen ? " · 스크린" : ""}
            </span>
            <span className="font-mono-num shrink-0 text-[#4CE0CE]">
              여유 {formatMeters(hovered.max_openness_m, 1)}
            </span>
          </>
        ) : (
          <span className="text-[#687385]">
            점을 클릭해 해당 공격권을 즉시 열기 ({points.length}개 표시)
          </span>
        )}
      </div>
    </div>
  );
};
