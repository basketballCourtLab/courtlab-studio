import { useId, type KeyboardEvent } from "react";
import { useLocale, useT } from "../i18n";
import { COURT_L, COURT_W, landscape, polyline } from "../lib/court";
import { playerLabel } from "../lib/serverCopy";
import { PHONE, useMedia } from "../lib/useMedia";
import { formatM, playerName, type XY } from "../lib/whatif";
import type { CourtFocus, DefenderGap } from "../lib/whatifEngine";
import type { Player } from "../types/api";
import { Attacker, CourtFloor, NumberedDefender, tokenLabel } from "./Court";

export interface GameCourtProps {
  players: Player[];
  /** In `players` order. Null: unobserved, so not drawn. */
  positions: (XY | null)[];
  /** Verified ball, or null when there is none to show. */
  ball: XY | null;
  /** Compare only: in Watch and Decide they would give the outcome away. A gap splits a player's trail in two. */
  trails?: { playerId: string; role: Player["role"]; points: XY[] }[];
  /** Whose trail is the ball color. Unlike handlerId it stays the same after the ball is passed. */
  trailLeadId?: string | null;
  /** Who has the ball now: orange token with a halo. */
  handlerId?: string | null;
  /** Decide only: teammates who can be clicked as the pass target. */
  selectableReceiverIds?: string[];
  selectedReceiverId?: string | null;
  onSelectReceiver?: (playerId: string) => void;
  /** Part of the court to show. */
  focus?: CourtFocus;
  /** Compare only, in `players` order: a ghost ring where each player who moved started. */
  startPositions?: (XY | null)[];
  /** Compare only: the verified ball's way until now, without gaps. */
  ballTrail?: XY[];
  /** Compare only: a measured line from an attacker to the nearest defender. */
  focusGap?: DefenderGap | null;
  /** Compare only: the player to follow, named on the court. */
  highlightPlayerId?: string | null;
  /** Small still preview for scene cards. */
  compact?: boolean;
  ariaLabel?: string;
  "data-testid"?: string;
  "data-elapsed-ms"?: number;
  "data-anchor-ms"?: number;
}

/** Floor shown around the court, so tokens and rings at the sideline are not cut off. */
const APRON = 70;

/** Width of a half view without its apron: half a court and 2 m more. */
const HALF_L = 1600;
const VIEWS: Record<CourtFocus, { x: number; length: number }> = {
  full: { x: 0, length: COURT_L },
  left: { x: 0, length: HALF_L },
  right: { x: COURT_L - HALF_L, length: HALF_L },
};

/** Players who moved less than this get no ghost ring. */
const MOVED_M = 0.4;

/** In viewBox units (centimeters). */
const SIZES = {
  default: {
    attackR: 58,
    attackFont: 68,
    disc: { a: 32, b: 52, armStroke: 15, discR: 45 },
    defenseFont: 56,
    ringR: 80,
    hitR: 110,
    ballR: 22,
    nameFont: 60,
    gapFont: 60,
    line: 1,
  },
  /** Small courts need bigger tokens to stay readable. */
  small: {
    attackR: 70,
    attackFont: 84,
    disc: { a: 38, b: 62, armStroke: 18, discR: 54 },
    defenseFont: 68,
    ringR: 96,
    hitR: 140,
    ballR: 26,
    nameFont: 96,
    gapFont: 88,
    line: 1,
  },
  /** Half views are drawn 1.7 times larger, so tokens take less of the floor and still look bigger. */
  half: {
    attackR: 46,
    attackFont: 54,
    disc: { a: 26, b: 42, armStroke: 12, discR: 37 },
    defenseFont: 46,
    ringR: 64,
    hitR: 90,
    ballR: 18,
    nameFont: 44,
    gapFont: 44,
    line: 0.75,
  },
  halfSmall: {
    attackR: 54,
    attackFont: 64,
    disc: { a: 30, b: 48, armStroke: 14, discR: 42 },
    defenseFont: 54,
    ringR: 74,
    hitR: 110,
    ballR: 21,
    nameFont: 60,
    gapFont: 60,
    line: 0.85,
  },
};

/** The line between two points, cut short so it does not run under their tokens. */
function guideLine(from: XY, to: XY, inset: number, endInset = inset): string | null {
  const [x1, y1] = landscape(from);
  const [x2, y2] = landscape(to);
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length <= inset + endInset) return null;
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  return `M${x1 + ux * inset} ${y1 + uy * inset}L${x2 - ux * endInset} ${y2 - uy * endInset}`;
}

/**
 * A trail without its last `cut` units, which the token and the arrowhead cover. Null when nothing
 * is left. Not rounded, and without tiny last steps: the arrowhead takes its direction from them.
 */
function shortenedTrail(points: XY[], cut: number): string | null {
  const path = points.map(landscape);
  let left = cut;
  while (path.length > 1) {
    const [x2, y2] = path[path.length - 1];
    const [x1, y1] = path[path.length - 2];
    const step = Math.hypot(x2 - x1, y2 - y1);
    if (step > left + 1) {
      const k = left / step;
      path[path.length - 1] = [x2 + (x1 - x2) * k, y2 + (y1 - y2) * k];
      return `M${path.map((p) => p.join(" ")).join("L")}`;
    }
    left = Math.max(0, left - step);
    path.pop();
  }
  return null;
}

/** Estimated, as SVG cannot size a box to its text. CJK characters are about twice as wide. */
const textWidth = (text: string, font: number): number =>
  Array.from(text).reduce((sum, c) => sum + (c > "\u2e80" ? 1 : 0.6), 0) * font;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));

/** Text on a dark box, readable on top of lines and players. */
function Pill({ x, y, width, font, text, stroke }: {
  x: number;
  y: number;
  width: number;
  font: number;
  text: string;
  stroke: string;
}) {
  const height = font * PILL_HEIGHT;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        rx={height / 2}
        fill="#10201b"
        stroke={stroke}
        strokeWidth={4}
      />
      <text fontSize={font} fill="#ffffff" style={{ fontVariantNumeric: "tabular-nums" }}>
        {text}
      </text>
    </g>
  );
}

/** In font sizes. */
const PILL_HEIGHT = 1.4;

/** The court in the game: numbered players, who has the ball, and nothing analytical. */
export function GameCourt({
  players,
  positions,
  ball,
  trails,
  trailLeadId = null,
  handlerId = null,
  selectableReceiverIds,
  selectedReceiverId = null,
  onSelectReceiver,
  focus = "full",
  startPositions,
  ballTrail,
  focusGap = null,
  highlightPlayerId = null,
  compact = false,
  ariaLabel,
  "data-testid": testId,
  "data-elapsed-ms": elapsedMs,
  "data-anchor-ms": anchorMs,
}: GameCourtProps) {
  const t = useT();
  const locale = useLocale();
  const isPhone = useMedia(PHONE);
  const small = compact || isPhone;
  const size =
    focus === "full"
      ? small ? SIZES.small : SIZES.default
      : small ? SIZES.halfSmall : SIZES.half;
  const view = VIEWS[focus];
  // React's ids have characters that are not safe inside url(#...).
  const arrowId = `arrow-${useId().replace(/[^\w-]/g, "")}`;
  const arrow = 66 * size.line;
  const nameOf = (player: Player) =>
    playerName({ ...player, label: playerLabel(player.label, locale) });

  const drawn = players.flatMap((player, i) => {
    const xy = positions[i];
    if (!xy) return [];
    const [cx, cy] = landscape(xy);
    const selectable =
      !compact &&
      onSelectReceiver !== undefined &&
      player.role === "attack" &&
      player.id !== handlerId &&
      (selectableReceiverIds?.includes(player.id) ?? false);
    return [{ player, xy, cx, cy, selectable }];
  });
  // Painted in this order: the ball handler stays readable in a crowd.
  const layer = ({ player }: { player: Player }) =>
    player.id === handlerId ? 2 : player.role === "attack" ? 1 : 0;
  drawn.sort((a, b) => layer(a) - layer(b));
  const interactive = drawn.some((d) => d.selectable);
  const handler = drawn.find((d) => d.player.id === handlerId);
  const selected = compact ? undefined : drawn.find((d) => d.player.id === selectedReceiverId);
  const guide =
    interactive && handler && selected ? guideLine(handler.xy, selected.xy, size.ringR + 14) : null;
  const ballPoint = ball && landscape(ball);
  const highlighted = compact ? undefined : drawn.find((d) => d.player.id === highlightPlayerId);
  const nameBelow = selected ? selected.cy + size.ringR + size.nameFont * 0.7 : 0;

  const ghosts = compact
    ? []
    : players.flatMap((player, i) => {
        const [start, now] = [startPositions?.[i], positions[i]];
        if (!start || !now || Math.hypot(now[0] - start[0], now[1] - start[1]) <= MOVED_M) return [];
        const key = [trailLeadId, selectedReceiverId, highlightPlayerId, focusGap?.defenderId].includes(player.id);
        return [{ player, at: landscape(start), key }];
      });

  const gap = compact || !focusGap ? null : gapBadge(focusGap);
  /** Halfway along the line, or beside it while the two are too close for the badge to fit between. */
  function gapBadge({ attackerXY, defenderXY, distanceM }: DefenderGap) {
    const text = formatM(distanceM);
    const width = textWidth(text, size.gapFont) + size.gapFont * 0.6;
    const height = size.gapFont * PILL_HEIGHT;
    const [x1, y1] = landscape(attackerXY);
    const [x2, y2] = landscape(defenderXY);
    const length = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = length > 0 ? [(x2 - x1) / length, (y2 - y1) / length] : [1, 0];
    const spare = length / 2 - size.ringR - (Math.abs(ux) * width + Math.abs(uy) * height) / 2;
    // Moves over gradually, so the badge does not jump during playback.
    const aside =
      clamp(1 - spare / 40, 0, 1) *
      (size.ringR + 10 + (Math.abs(uy) * width + Math.abs(ux) * height) / 2);
    return {
      text,
      width,
      line: guideLine(attackerXY, defenderXY, size.attackR + 8, size.disc.discR + 10),
      x: clamp((x1 + x2) / 2 + uy * aside, view.x + width / 2, view.x + view.length - width / 2),
      y: clamp((y1 + y2) / 2 - ux * aside, height / 2, COURT_W - height / 2),
    };
  }

  const highlight = highlighted && namePill(nameOf(highlighted.player), highlighted);
  /** Under the player, or over when the distance badge or the sideline is there. */
  function namePill(text: string, { cx, cy }: { cx: number; cy: number }) {
    const width = textWidth(text, size.nameFont) + size.nameFont * 0.8;
    const height = size.nameFont * PILL_HEIGHT;
    const offset = size.ringR + 16 + height / 2;
    const fitsBelow = cy + offset + height / 2 <= COURT_W + APRON;
    const fitsAbove = cy - offset - height / 2 >= -APRON;
    const over = !fitsBelow || (fitsAbove && gap !== null && gap.y > cy);
    return {
      text,
      width,
      x: clamp(cx, view.x + width / 2, view.x + view.length - width / 2),
      y: over ? cy - offset : cy + offset,
    };
  }

  return (
    <div
      className={`relative min-w-0 overflow-hidden bg-court ${compact ? "rounded-lg" : "rounded-xl"}`}
      data-testid={testId}
      data-elapsed-ms={elapsedMs}
      data-anchor-ms={anchorMs}
    >
      <svg
        viewBox={`${view.x - APRON} ${-APRON} ${view.length + 2 * APRON} ${COURT_W + 2 * APRON}`}
        className={`block h-auto w-full select-none ${compact ? "pointer-events-none" : ""}`}
        role={interactive ? "group" : "img"}
        aria-label={ariaLabel ?? t.stage.courtAria}
        aria-hidden={compact && !ariaLabel ? true : undefined}
      >
        <rect
          x={-APRON}
          y={-APRON}
          width={COURT_L + 2 * APRON}
          height={COURT_W + 2 * APRON}
          fill="var(--color-court-run)"
        />
        <CourtFloor />

        {!compact && trails && (
          <defs>
            {(["ball", "pass"] as const).map((color) => (
              <marker
                key={color}
                id={`${arrowId}-${color}`}
                viewBox="0 0 10 10"
                refX={1}
                refY={5}
                markerWidth={arrow}
                markerHeight={arrow}
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M0 0L10 5L0 10Z" fill={`var(--color-${color})`} />
              </marker>
            ))}
          </defs>
        )}

        {ghosts.length > 0 && (
          <g fill="none" strokeDasharray="16 13" pointerEvents="none" aria-hidden="true">
            {ghosts.map(({ player, at: [cx, cy], key }) => (
              <circle
                key={player.id}
                data-start-ring={player.id}
                cx={cx}
                cy={cy}
                r={player.role === "attack" ? size.attackR : size.disc.discR}
                stroke={player.role === "attack" ? "var(--color-chalk)" : "var(--color-defense)"}
                strokeWidth={key ? 8 : 5}
                opacity={key ? 0.8 : 0.35}
              />
            ))}
          </g>
        )}

        {!compact && trails && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden="true">
            {trails.map(({ playerId, role, points }, i) => {
              const lead = playerId === trailLeadId;
              const followed = lead || playerId === highlightPlayerId;
              const key = followed || playerId === selectedReceiverId;
              // Only where the player is now: a trail that stops at a gap has no arrowhead.
              const now = positions[players.findIndex((p) => p.id === playerId)];
              const end = points[points.length - 1];
              const reach = playerId === handlerId ? size.ringR + 12 : size.attackR + 6;
              const arrowed =
                followed && now && end && now[0] === end[0] && now[1] === end[1]
                  ? shortenedTrail(points, reach + arrow)
                  : null;
              return (
                <path
                  key={`${playerId}-${i}`}
                  d={arrowed ?? polyline(points, landscape)}
                  markerEnd={arrowed ? `url(#${arrowId}-${lead ? "ball" : "pass"})` : undefined}
                  stroke={
                    role === "defense"
                      ? "var(--color-defense)"
                      : lead
                        ? "var(--color-ball)"
                        : "var(--color-pass)"
                  }
                  strokeWidth={(role === "defense" ? 9 : key ? 20 : 13) * size.line}
                  opacity={role === "defense" ? 0.4 : key ? 0.9 : 0.5}
                />
              );
            })}
          </g>
        )}

        {!compact && ballTrail && ballTrail.length > 1 && (
          <g
            fill="none"
            stroke="var(--color-ball)"
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
            aria-hidden="true"
            data-ball-trail=""
          >
            <path d={polyline(ballTrail, landscape)} strokeWidth={30 * size.line} opacity={0.2} />
            <path
              d={polyline(ballTrail, landscape)}
              strokeWidth={14 * size.line}
              strokeDasharray={`0.1 ${34 * size.line}`}
            />
          </g>
        )}

        {gap?.line && (
          <g fill="none" strokeLinecap="round" pointerEvents="none" aria-hidden="true">
            <path d={gap.line} stroke="#10201b" strokeWidth={16 * size.line} opacity={0.6} />
            <path
              d={gap.line}
              stroke="var(--color-chalk)"
              strokeWidth={9 * size.line}
              strokeDasharray={`${20 * size.line} ${18 * size.line}`}
            />
          </g>
        )}

        {guide && (
          <path
            d={guide}
            fill="none"
            stroke="var(--color-pass)"
            strokeWidth={10}
            strokeDasharray="26 22"
            strokeLinecap="round"
            opacity={0.75}
            pointerEvents="none"
            aria-hidden="true"
          />
        )}

        {drawn.map(({ player, cx, cy, selectable }) => {
          const hasBall = player.id === handlerId;
          const isSelected = player.id === selected?.player.id;
          const choose = () => onSelectReceiver?.(player.id);
          const target = selectable
            ? {
                className: "court-target",
                role: "button",
                tabIndex: 0,
                "aria-label": t.game.choosePass(nameOf(player)),
                "aria-pressed": isSelected,
                onClick: choose,
                onKeyDown: (e: KeyboardEvent) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  if (!e.repeat) choose();
                },
              }
            : // Never in the way of a teammate underneath.
              { pointerEvents: "none" as const, "aria-hidden": true };
          return (
            <g key={player.id} data-player-id={player.id} transform={`translate(${cx} ${cy})`} {...target}>
              {selectable && <circle r={size.hitR} fill="transparent" />}
              {hasBall && (
                <>
                  <circle r={size.ringR + 12} fill="var(--color-ball)" opacity={0.22} />
                  <circle
                    className={compact || trails ? undefined : "court-halo"}
                    r={size.ringR}
                    fill="none"
                    stroke="var(--color-ball)"
                    strokeWidth={10}
                  />
                </>
              )}
              {isSelected && <circle r={size.ringR} fill="var(--color-pass)" opacity={0.25} />}
              {(isSelected || selectable) && (
                <circle
                  className="court-target-ring"
                  r={size.ringR}
                  fill="none"
                  stroke="var(--color-pass)"
                  strokeWidth={isSelected ? 14 : 9}
                  strokeDasharray={isSelected ? undefined : "24 16"}
                />
              )}
              {player.role === "attack" ? (
                <Attacker r={size.attackR} ball={hasBall} />
              ) : (
                <NumberedDefender {...size.disc} />
              )}
              {!hasBall && (
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontWeight={700}
                  fontSize={player.role === "attack" ? size.attackFont : size.defenseFont}
                  fill={player.role === "attack" ? "#10201b" : "var(--color-defense)"}
                  aria-hidden="true"
                >
                  {tokenLabel(player.label)}
                </text>
              )}
            </g>
          );
        })}

        {ballPoint && (
          <g
            data-ball=""
            transform={`translate(${ballPoint[0]} ${ballPoint[1]})`}
            pointerEvents="none"
            aria-hidden="true"
          >
            <circle r={size.ballR + 6} fill="none" stroke="var(--color-chalk)" strokeWidth={6} />
            <circle r={size.ballR} fill="var(--color-ball)" stroke="#10201b" strokeWidth={6} />
          </g>
        )}

        {/* Above the ball, so whoever has it keeps a readable number. */}
        <g
          textAnchor="middle"
          dominantBaseline="central"
          fontWeight={700}
          pointerEvents="none"
          aria-hidden="true"
        >
          {handler && (
            <text x={handler.cx} y={handler.cy} fontSize={size.attackFont} fill="#10201b">
              {tokenLabel(handler.player.label)}
            </text>
          )}
          {selected && selected !== highlighted && (
            <text
              x={clamp(selected.cx, view.x + 180, view.x + view.length - 180)}
              y={
                nameBelow > COURT_W - size.nameFont / 2
                  ? selected.cy - size.ringR - size.nameFont * 0.7
                  : nameBelow
              }
              fontSize={size.nameFont}
              fill="var(--color-chalk)"
              stroke="var(--color-court-run)"
              strokeWidth={size.nameFont / 5}
              paintOrder="stroke"
            >
              {nameOf(selected.player)}
            </text>
          )}
          {highlight && <Pill {...highlight} font={size.nameFont} stroke="var(--color-pass)" />}
          {gap && focusGap && (
            <g data-gap-m={focusGap.distanceM.toFixed(2)} data-gap-defender={focusGap.defenderId}>
              <Pill
                x={gap.x}
                y={gap.y}
                width={gap.width}
                font={size.gapFont}
                text={gap.text}
                stroke="var(--color-chalk)"
              />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
}
