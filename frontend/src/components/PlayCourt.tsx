import React, { useMemo } from "react";
import type { SceneDetail, ViewMode } from "../types/studio";
import {
  COURT_L,
  COURT_W,
  LINE_COLOR,
  ballSlot,
  deepestPoint,
  futurePath,
  moveLine,
  polyline,
  portrait,
} from "../lib/court";
import { ANCHOR_TIMELINE_IDX, resolveLastKnownPositions } from "../lib/spacing";
import { Attacker, CourtFloor, Defender } from "./Court";

const HALF = COURT_L / 2;
const APRON = 50;

/** Half a court, or more when somebody stands beyond the half-court line. */
function courtDepth(scene: SceneDetail): number {
  return Math.min(COURT_L, Math.max(HALF, Math.ceil(deepestPoint(scene)) + 70));
}

interface PlayCourtProps {
  scene: SceneDetail | null;
  view?: ViewMode;
  timelineIdx?: number;
  /** Draw the lines. Off until the reader has made a call. */
  revealed?: boolean;
  /** Small court for a list: always half a court, bigger marks, no numbers. */
  mini?: boolean;
}

export const PlayCourt: React.FC<PlayCourtProps> = ({
  scene,
  view = "actual",
  timelineIdx = ANCHOR_TIMELINE_IDX,
  revealed = false,
  mini = false,
}) => {
  const depth = useMemo(() => (scene && !mini ? courtDepth(scene) : HALF), [scene, mini]);
  const players = scene ? resolveLastKnownPositions(scene, view, timelineIdx) : [];
  const ball = scene ? ballSlot(scene, view, timelineIdx) : null;
  // A deeper court is drawn smaller, so its marks grow a little.
  const scale = (mini ? 1.15 : 1) * (1 + (depth - HALF) / COURT_L);

  const move = scene && revealed ? moveLine(scene, view, portrait) : null;
  const trails =
    scene && revealed
      ? Array.from({ length: 10 }, (_, slot) =>
          move && slot === scene.actual_actor_slot ? "" : polyline(futurePath(scene, view, slot), portrait)
        ).join("")
      : "";

  return (
    <svg
      viewBox={`${-APRON} ${-APRON} ${COURT_W + APRON * 2} ${depth + APRON}`}
      role="img"
      aria-label="Court seen from above. Attackers are O, defenders are X, the orange O has the ball."
      className="block w-full bg-court-run"
      style={mini ? undefined : { maxHeight: "max(420px, 78vh)" }}
    >
      <g transform="matrix(0 1 -1 0 1500 0)">
        <CourtFloor />
      </g>
      {trails && <path d={trails} fill="none" stroke="var(--color-chalk)" strokeWidth={3 * scale} opacity={0.5} />}
      {move && (
        <path
          d={move.d}
          fill="none"
          stroke={LINE_COLOR[move.kind]}
          strokeWidth={7 * scale}
          strokeDasharray={move.kind === "pass" ? "24 18" : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {/* Defenders first, so an attacker is never hidden under an X. */}
      {[5, 6, 7, 8, 9, 0, 1, 2, 3, 4].map((slot) => {
        const player = players[slot];
        if (!player?.pos) return null;
        const [x, y] = portrait(player.pos);
        return (
          <g
            key={slot}
            className="court-move"
            style={{ transform: `translate(${x}px, ${y}px)` }}
            opacity={player.occluded ? 0.45 : 1}
          >
            {slot < 5 ? (
              <Attacker r={48 * scale} ball={slot === ball} label={mini ? undefined : String(slot + 1)} />
            ) : (
              <Defender r={23 * scale} />
            )}
          </g>
        );
      })}
    </svg>
  );
};
