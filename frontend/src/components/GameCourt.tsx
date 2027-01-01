import type { KeyboardEvent } from "react";
import { useLocale, useT } from "../i18n";
import { COURT_L, COURT_W, landscape, polyline } from "../lib/court";
import { playerLabel } from "../lib/serverCopy";
import { PHONE, useMedia } from "../lib/useMedia";
import { playerName, type XY } from "../lib/whatif";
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
  /** Small still preview for scene cards. */
  compact?: boolean;
  ariaLabel?: string;
  "data-testid"?: string;
  "data-elapsed-ms"?: number;
  "data-anchor-ms"?: number;
}

/** Floor shown around the court, so tokens and rings at the sideline are not cut off. */
const APRON = 70;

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
  },
};

/** The line between two points, cut short so it does not run under their rings. */
function guideLine(from: XY, to: XY, inset: number): string | null {
  const [x1, y1] = landscape(from);
  const [x2, y2] = landscape(to);
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length <= inset * 2) return null;
  const dx = ((x2 - x1) / length) * inset;
  const dy = ((y2 - y1) / length) * inset;
  return `M${x1 + dx} ${y1 + dy}L${x2 - dx} ${y2 - dy}`;
}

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
  compact = false,
  ariaLabel,
  "data-testid": testId,
  "data-elapsed-ms": elapsedMs,
  "data-anchor-ms": anchorMs,
}: GameCourtProps) {
  const t = useT();
  const locale = useLocale();
  const isPhone = useMedia(PHONE);
  const size = compact || isPhone ? SIZES.small : SIZES.default;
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
  const nameBelow = selected ? selected.cy + size.ringR + size.nameFont * 0.7 : 0;

  return (
    <div
      className={`relative min-w-0 overflow-hidden bg-court ${compact ? "rounded-lg" : "rounded-xl"}`}
      data-testid={testId}
      data-elapsed-ms={elapsedMs}
      data-anchor-ms={anchorMs}
    >
      <svg
        viewBox={`${-APRON} ${-APRON} ${COURT_L + 2 * APRON} ${COURT_W + 2 * APRON}`}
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
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden="true">
            {trails.map(({ playerId, role, points }, i) => {
              const lead = playerId === trailLeadId;
              const key = lead || playerId === selectedReceiverId;
              return (
                <path
                  key={`${playerId}-${i}`}
                  d={polyline(points, landscape)}
                  stroke={
                    role === "defense"
                      ? "var(--color-defense)"
                      : lead
                        ? "var(--color-ball)"
                        : "var(--color-pass)"
                  }
                  strokeWidth={role === "defense" ? 9 : key ? 20 : 13}
                  opacity={role === "defense" ? 0.4 : key ? 0.9 : 0.5}
                />
              );
            })}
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
          {selected && (
            <text
              x={Math.max(180, Math.min(COURT_L - 180, selected.cx))}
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
        </g>
      </svg>
    </div>
  );
}
