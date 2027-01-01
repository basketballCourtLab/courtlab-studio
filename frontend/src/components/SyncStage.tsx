import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  VideoOff,
} from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Slider } from "@astryxdesign/core/Slider";
import { Text } from "@astryxdesign/core/Text";
import { Switch } from "@astryxdesign/core/Switch";
import { VStack } from "@astryxdesign/core/VStack";
import { Attacker, CourtFloor, NumberedDefender, tokenLabel } from "./Court";
import { SourceBadge } from "./WhatIfComparisonStrip";
import { useLocale, useT } from "../i18n";
import { COURT_L, landscape } from "../lib/court";
import { playerLabel } from "../lib/serverCopy";
import {
  buildPlayerTrail,
  formatMs,
  resolveFrameAtTime,
} from "../lib/sync";
import { PHONE, useMedia } from "../lib/useMedia";
import {
  ANCHOR_TOLERANCE_MS,
  assumedBallAt,
  computeSpacing,
  findDecisionScene,
  getWhatIf,
  hasVerifiedBall,
  pointsInPlayerOrder,
  WHAT_IF_MS,
  getChosenWhatIf,
  keyOpenness,
  momentAt,
  playerName,
  playerStatus,
  trackAt,
  type Comparison,
  type WhatIfChoice,
  type WhatIfMode,
} from "../lib/whatif";
import type {
  Player,
  PredictionAction,
  Result,
  Scene,
} from "../types/api";

export interface SyncStageProps {
  result: Result;
  scene: Scene | null;
  currentMs: number;
  playing: boolean;
  speed: 0.5 | 1;
  selectedPlayerId: string | null;
  mode: WhatIfMode;
  onTimeChange: (tMs: number, options?: { fromVideo?: boolean }) => void;
  onTogglePlay: () => void;
  /** Not needed when `simple`. */
  onToggleSpeed?: () => void;
  onSelectPlayer: (playerId: string | null) => void;
  /** The four outcomes shown above the stage; its real +1.0s positions are marked on the court. */
  comparison?: Comparison | null;
  onWatchFromStart?: () => void;
  choice?: WhatIfChoice | null;
  /** Lets the user start a What-if from the current moment, also by clicking the court. */
  onAssume?: (action: PredictionAction, receiverId?: string) => void;
  seekRequest: { tMs: number; nonce: number } | null;
  noteTimestampsMs?: number[];
  /** Only the question's essentials: choose, watch the court, read one result. No video, legend or fine controls. */
  simple?: boolean;
}

const ATTACK_TRACK: Record<PredictionAction, { stroke: string; dash?: string; legendDash?: string }> = {
  pass: { stroke: "var(--color-pass)", dash: "24 18", legendDash: "5 3" },
  drive: { stroke: "var(--color-chalk)", dash: "44 16 6 16", legendDash: "8 3 1 3" },
  shot: { stroke: "var(--color-shot)" },
};

/** Hypothetical-path sizes in viewBox units (centimeters). */
const TRACK_SIZES = {
  default: {
    attack: { line: 12, ringR: 34, ring: 8 },
    defense: { line: 7, ringR: 24, ring: 6 },
    gapFont: 48,
  },
  phone: {
    attack: { line: 15, ringR: 42, ring: 10 },
    defense: { line: 9, ringR: 30, ring: 7 },
    gapFont: 60,
  },
};

/** Court token sizes in viewBox units (centimeters). */
const TOKEN_SIZES = {
  default: {
    attackR: 52,
    attackFont: 60,
    discR: 40,
    armFrom: 28,
    armTo: 46,
    armStroke: 14,
    defenseFont: 52,
    hitR: 72,
    selectionR: 66,
    selectionStroke: 10,
    ballR: 22,
    ballStroke: 6,
    ringR: 28,
    ringStroke: 5,
    calloutFont: 60,
    calloutH: 80,
  },
  phone: {
    attackR: 64,
    attackFont: 76,
    discR: 50,
    armFrom: 35,
    armTo: 57,
    armStroke: 17,
    defenseFont: 64,
    hitR: 90,
    selectionR: 78,
    selectionStroke: 10,
    ballR: 28,
    ballStroke: 7,
    ringR: 35,
    ringStroke: 6,
    calloutFont: 76,
    calloutH: 100,
  },
};

type TokenSizes = (typeof TOKEN_SIZES)["default"];

/** Full name of the selected player, kept inside the court and flipped below at the top edge. */
const PlayerCallout: React.FC<{ label: string; cx: number; cy: number; size: TokenSizes }> = ({
  label,
  cx,
  cy,
  size,
}) => {
  const chars = Array.from(label);
  const text = chars.length > 16 ? `${chars.slice(0, 16).join("")}…` : label;
  const h = size.calloutH;
  const units = Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 0.62 : 1), 0);
  const w = units * size.calloutFont + 40;
  const offset = size.selectionR + 18 + h / 2;
  const x = Math.max(w / 2 + 12, Math.min(COURT_L - w / 2 - 12, cx));
  const y = cy - offset - h / 2 < 12 ? cy + offset : cy - offset;
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none" aria-hidden="true">
      <rect
        x={-w / 2}
        y={-h / 2}
        width={w}
        height={h}
        rx={8}
        fill="var(--color-court-run)"
        stroke="var(--color-chalk)"
        strokeWidth={4}
      />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={size.calloutFont}
        fontWeight={650}
        fill="var(--color-chalk)"
      >
        {text}
      </text>
    </g>
  );
};

const LegendSwatch: React.FC<{ stroke: string; width: number; dash?: string }> = ({
  stroke,
  width,
  dash,
}) => (
  <svg viewBox="0 0 28 12" width="28" height="12" className="rounded-sm bg-court" aria-hidden="true">
    <path d="M3 6H25" stroke={stroke} strokeWidth={width} strokeDasharray={dash} />
  </svg>
);

/** The answer to the question in one sentence. The change is taken from the rounded distances shown. */
const KeyResult: React.FC<{ name: string; before: number; after: number; actual?: number }> = ({
  name,
  before,
  after,
  actual,
}) => {
  const t = useT();
  const from = before.toFixed(1);
  const to = after.toFixed(1);
  const change = Number(to) - Number(from);
  const size = Math.abs(change).toFixed(1);
  const dir = change > 0 ? "farther" : change < 0 ? "closer" : "same";
  const { lead, strong } = t.stage.keyResult(name, dir, size);
  return (
    <Text as="p" size="lg" hasTabularNumbers>
      {lead}{" "}
      <Text size="lg" weight="bold" hasTabularNumbers>
        {strong}
      </Text>{" "}
      <Text color="secondary" hasTabularNumbers>
        {t.stage.keyResultDetail(
          from,
          t.space[playerStatus(before)],
          to,
          t.space[playerStatus(after)]
        )}
        {actual !== undefined &&
          t.stage.keyResultActual(actual.toFixed(1), t.space[playerStatus(actual)])}
      </Text>
    </Text>
  );
};

/** What happened, not a sentence: translated at render so it follows a language switch. */
type Announcement = { kind: "actual" } | { kind: "mode"; mode: PredictionAction };

export const SyncStage: React.FC<SyncStageProps> = ({
  result,
  scene,
  currentMs,
  playing,
  speed,
  selectedPlayerId,
  mode,
  onTimeChange,
  onTogglePlay,
  onToggleSpeed,
  onSelectPlayer,
  comparison = null,
  onWatchFromStart,
  choice = null,
  onAssume,
  seekRequest,
  noteTimestampsMs = [],
  simple = false,
}) => {
  const t = useT();
  const locale = useLocale();
  const [showGaps, setShowGaps] = useState(simple);
  const [showActual, setShowActual] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeekMsRef = useRef<number | null>(null);
  const currentMsRef = useRef(currentMs);
  currentMsRef.current = currentMs;

  const durationMs = Math.max(0, result.clip.duration_ms);
  // Without the video on screen the court runs on its own clock.
  const playbackUrl = simple ? null : result.clip.playback_url;

  // Apply explicit seek requests to <video>
  useEffect(() => {
    if (!seekRequest || !playbackUrl) return;
    const video = videoRef.current;
    if (!video) return;

    if (video.readyState >= 1) {
      video.currentTime = seekRequest.tMs / 1000;
      pendingSeekMsRef.current = null;
    } else {
      pendingSeekMsRef.current = seekRequest.tMs;
    }
  }, [seekRequest, playbackUrl]);

  // Sync playbackRate with speed
  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.playbackRate = speed;
    }
  }, [speed, playbackUrl]);

  // Sync play/pause with <video>
  useEffect(() => {
    if (!playbackUrl) return;
    const video = videoRef.current;
    if (!video) return;

    if (playing) {
      video.playbackRate = speed;
      const playPromise = video.play();
      if (playPromise) {
        playPromise.catch(() => {
          // Autoplay or transient interrupt; ignore cleanly
        });
      }
    } else {
      video.pause();
    }
  }, [playing, speed, playbackUrl]);

  // RAF loop: read <video> time when video is connected, or run virtual clock when playback_url === null
  useEffect(() => {
    if (!playing) return;

    let rafId = 0;
    let lastPerf = performance.now();

    const tick = (now: number) => {
      if (playbackUrl) {
        const video = videoRef.current;
        if (video && !video.paused && !video.ended) {
          onTimeChange(Math.round(video.currentTime * 1000), { fromVideo: true });
        }
      } else {
        const dt = (now - lastPerf) * speed;
        lastPerf = now;
        const nextMs = Math.min(durationMs, Math.round(currentMsRef.current + dt));
        if (nextMs !== currentMsRef.current) {
          onTimeChange(nextMs, { fromVideo: true });
        }
        if (nextMs >= durationMs) {
          onTogglePlay();
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, playbackUrl, speed, durationMs, onTimeChange, onTogglePlay]);

  const obs = useMemo(() => resolveFrameAtTime(scene, currentMs), [scene, currentMs]);

  const playerTrail = useMemo(() => {
    if (!scene || !selectedPlayerId || !obs.hasObservation || obs.frameIdx < 0) {
      return [];
    }
    return buildPlayerTrail(scene, selectedPlayerId, obs.frameIdx);
  }, [scene, selectedPlayerId, obs.hasObservation, obs.frameIdx]);

  const spacing = useMemo(
    () =>
      obs.frame?.metrics
        ? computeSpacing(result.players, pointsInPlayerOrder(result.players, obs.frame.positions))
        : null,
    [result.players, obs.frame]
  );

  const decisionScene = useMemo(() => findDecisionScene(result, scene), [result, scene]);
  const whatIf = useMemo(
    () => {
      if (mode === "actual") return null;
      return choice ? getChosenWhatIf(result, mode, choice) : getWhatIf(result, scene, mode);
    },
    [result, scene, mode, choice]
  );
  const moment = useMemo(
    () => (onAssume ? momentAt(result, currentMs) : null),
    [result, currentMs, onAssume]
  );
  const keyResult = whatIf && mode !== "actual" ? keyOpenness(whatIf, mode) : null;
  // What really happened 1s after the same anchor as the What-if on screen.
  const actualAfter =
    whatIf && comparison?.anchorMs === whatIf.anchorMs ? comparison.actual : null;
  const pathsVisible =
    whatIf !== null &&
    whatIf.anchorMs - ANCHOR_TOLERANCE_MS <= currentMs &&
    currentMs <= whatIf.anchorMs + WHAT_IF_MS;

  // The simple stage plays an assumption: seconds since its anchor, restarted by every new What-if.
  const [assumedS, setAssumedS] = useState(0);
  useLayoutEffect(() => {
    if (!simple || !whatIf) return;
    const endS = WHAT_IF_MS / 1000;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setAssumedS(endS);
      return;
    }
    setAssumedS(0);
    let startedAt: number | null = null;
    let rafId = requestAnimationFrame(function tick(now) {
      startedAt ??= now;
      const elapsed = Math.min((now - startedAt) / 1000, endS);
      setAssumedS(elapsed);
      if (elapsed < endS) rafId = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(rafId);
  }, [simple, whatIf]);
  const assumed = simple && pathsVisible ? whatIf : null;

  // Gap lines follow the tokens, which move while an assumption plays.
  const shownSpacing = assumed
    ? computeSpacing(result.players, assumed.tracks.map((t) => trackAt(t.points, assumedS)))
    : spacing;
  const gaps = showGaps ? shownSpacing : null;
  const actualMarkers =
    showActual && pathsVisible && mode !== "actual" ? actualAfter?.points ?? null : null;

  // Draw order: defense, attack, then the selected player on top.
  const drawnTracks = useMemo(() => {
    const rank = (p: Player) =>
      p.id === selectedPlayerId ? 2 : p.role === "attack" ? 1 : 0;
    return [...(whatIf?.tracks ?? [])].sort((p, q) => rank(p.player) - rank(q.player));
  }, [whatIf, selectedPlayerId]);

  // Announce mode changes only, never the initial mode.
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const announcedModeRef = useRef(mode);
  useEffect(() => {
    if (announcedModeRef.current === mode) return;
    announcedModeRef.current = mode;
    setAnnouncement(mode === "actual" ? { kind: "actual" } : { kind: "mode", mode });
  }, [mode]);

  const labelOf = (player: Player): string => playerLabel(player.label, locale);
  const nameOf = (player: Player): string => playerName({ ...player, label: labelOf(player) });

  const castRing = (playerId: string): "actor" | "receiver" | null => {
    if (!pathsVisible || !whatIf?.cast) return null;
    if (playerId === whatIf.cast.actor.id) return "actor";
    return mode === "pass" && playerId === whatIf.cast.receiver?.id ? "receiver" : null;
  };

  const positionByPlayerId = useMemo(() => {
    const map = new Map<string, [number, number] | null>();
    if (obs.hasObservation && obs.frame) {
      for (const pos of obs.frame.positions) {
        map.set(pos.player_id, pos.xy_m);
      }
    }
    return map;
  }, [obs.hasObservation, obs.frame]);

  const missingPlayers = useMemo(() => {
    if (!obs.hasObservation || !obs.frame) return [];
    return result.players.filter((p) => positionByPlayerId.get(p.id) == null);
  }, [obs.hasObservation, obs.frame, result.players, positionByPlayerId]);

  const isPhone = useMedia(PHONE);
  const size = isPhone ? TOKEN_SIZES.phone : TOKEN_SIZES.default;
  const trackSize = isPhone ? TRACK_SIZES.phone : TRACK_SIZES.default;

  // Draw order: defenders, attackers, then the selected player on top.
  const drawnPlayers = useMemo(() => {
    const rank = (p: Player) =>
      p.id === selectedPlayerId ? 2 : p.role === "attack" ? 1 : 0;
    return result.players
      .flatMap((player) => {
        const track = assumed?.tracks.find((t) => t.player.id === player.id);
        const xy = track ? trackAt(track.points, assumedS) : positionByPlayerId.get(player.id);
        if (!xy) return [];
        const [cx, cy] = landscape(xy);
        return [{ player, cx, cy }];
      })
      .sort((p, q) => rank(p.player) - rank(q.player));
  }, [result.players, positionByPlayerId, selectedPlayerId, assumed, assumedS]);

  const selectedDrawn = drawnPlayers.find(({ player }) => player.id === selectedPlayerId);

  // The observed ball is shown only where it was measured: never held, interpolated or inferred.
  // While an assumption plays, the assumed one with a dashed ring takes its place. Neither is
  // drawn for a result whose ball is not verified.
  const ballStatus = result.pipeline_meta?.ball_status;
  const ballVerified = hasVerifiedBall(result);
  const observedBall =
    ballVerified && obs.hasObservation ? obs.frame?.ball_xy_m ?? null : null;
  const ballXy =
    assumed && mode !== "actual"
      ? ballVerified
        ? assumedBallAt(assumed, mode, moment?.input ?? null, assumedS)
        : null
      : observedBall;
  const ballPoint = ballXy ? landscape(ballXy) : null;

  const stepBy = (deltaMs: number) => {
    const next = Math.max(0, Math.min(durationMs, currentMs + deltaMs));
    onTimeChange(next);
  };

  const seekAnchor = (anchorMs: number) => {
    if (playing) onTogglePlay();
    onTimeChange(anchorMs);
  };

  const namedIds = new Set(
    pathsVisible && whatIf?.cast
      ? [whatIf.cast.actor.id, ...(mode === "pass" && whatIf.cast.receiver ? [whatIf.cast.receiver.id] : [])]
      : moment
        ? [moment.holder.id]
        : []
  );
  const nameFont = isPhone ? 96 : 52;

  const anchorMs = whatIf?.anchorMs ?? decisionScene?.prediction?.anchor_ms ?? null;

  const controls = decisionScene?.prediction && anchorMs !== null && (
    <HStack gap={2} hAlign="end" wrap="wrap">
      <Button label={t.stage.anchorBtn(formatMs(anchorMs))} onClick={() => seekAnchor(anchorMs)} />
      {onWatchFromStart && <Button label={t.stage.fromStartBtn} onClick={onWatchFromStart} />}
    </HStack>
  );

  const court = (
    <div className="relative overflow-hidden rounded-xl bg-court">
      <svg
        viewBox="0 0 2800 1500"
        className="block h-auto w-full max-w-full select-none"
        role="group"
        aria-label={t.stage.courtAria}
      >
        <CourtFloor />

        {/* Gap from each attacker to the nearest defender */}
        {gaps && (
          <g pointerEvents="none" aria-hidden="true">
            {gaps.openness.map((o) => {
              const [x1, y1] = landscape(o.from);
              const [x2, y2] = landscape(o.to);
              const isMax = o === gaps.mostOpen;
              return (
                <line
                  key={o.player.id}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={isMax ? "var(--color-chalk)" : "var(--color-court-muted)"}
                  strokeWidth={isMax ? 9 : 5}
                  strokeDasharray={isMax ? "2 18" : "10 14"}
                  strokeLinecap={isMax ? "round" : undefined}
                  opacity={isMax ? 1 : 0.7}
                />
              );
            })}
          </g>
        )}

        {/* What-if player paths: anchor to +1.0s */}
        {pathsVisible && mode !== "actual" && (
          <g pointerEvents="none" aria-hidden="true">
            {drawnTracks.map(({ player, points }) => {
              const isAttack = player.role === "attack";
              const stroke = isAttack ? ATTACK_TRACK[mode].stroke : "var(--color-defense)";
              const dims = trackSize[player.role];
              const opacity =
                player.id === selectedPlayerId
                  ? 1
                  : selectedPlayerId
                    ? isAttack ? 0.45 : 0.3
                    : isAttack ? 1 : 0.55;
              // While it plays, a track grows behind its player from a ring where they started.
              const drawn = assumed
                ? [...points.slice(0, Math.floor(assumedS * 5) + 1), trackAt(points, assumedS)]
                : points;
              const [ringX, ringY] = landscape(assumed ? points[0] : points[5]);
              return (
                <g key={player.id} opacity={opacity}>
                  <polyline
                    points={drawn.map((xy) => landscape(xy).join(",")).join(" ")}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={dims.line}
                    strokeDasharray={isAttack ? ATTACK_TRACK[mode].dash : "12 16"}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={ringX}
                    cy={ringY}
                    r={dims.ringR}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={dims.ring}
                  />
                </g>
              );
            })}
          </g>
        )}

        {/* Where the attackers really were at +1.0s */}
        {actualMarkers && (
          <g pointerEvents="none" aria-hidden="true">
            {result.players.map((p, i) => {
              if (p.role !== "attack") return null;
              const [x, y] = landscape(actualMarkers[i]);
              const r = isPhone ? 58 : 46;
              const d = `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`;
              return (
                <g key={p.id} transform={`translate(${x} ${y})`}>
                  <path d={d} fill="none" stroke="var(--color-court-run)" strokeWidth={14} />
                  <path d={d} fill="none" stroke="var(--color-chalk)" strokeWidth={6} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={isPhone ? 46 : 36}
                    fontWeight={650}
                    fill="var(--color-chalk)"
                    stroke="var(--color-court-run)"
                    strokeWidth={8}
                    paintOrder="stroke"
                  >
                    {tokenLabel(p.label)}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Rim under attack: click to assume a shot */}
        {onAssume && moment && (
          <g
            transform={`translate(${landscape(moment.input.hoop).join(" ")})`}
            role="button"
            tabIndex={0}
            aria-label={t.stage.hoopAria}
            aria-pressed={mode === "shot"}
            style={{ cursor: "pointer" }}
            onClick={() => onAssume("shot")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onAssume("shot");
              }
            }}
          >
            <circle
              r={90}
              fill="transparent"
              stroke="var(--color-shot)"
              strokeWidth={7}
              strokeDasharray="18 14"
            />
          </g>
        )}

        {/* Selected player contiguous prior trail: chalk like the drive paths, so observed view only */}
        {mode === "actual" && playerTrail.length >= 2 && (
          <polyline
            points={playerTrail.map((xy) => landscape(xy).join(",")).join(" ")}
            fill="none"
            stroke="var(--color-chalk)"
            strokeWidth={8}
            opacity={0.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Player bodies */}
        {drawnPlayers.map(({ player, cx, cy }) => {
          const isSelected = selectedPlayerId === player.id;
          const canPass =
            onAssume !== undefined &&
            moment !== null &&
            player.role === "attack" &&
            player.id !== moment.holder.id;
          const activate = () =>
            canPass
              ? onAssume("pass", player.id)
              : onSelectPlayer(isSelected ? null : player.id);
          const ring = castRing(player.id);
          return (
            <g
              key={player.id}
              transform={`translate(${cx} ${cy})`}
              onClick={activate}
              style={{ cursor: "pointer" }}
              role="button"
              tabIndex={0}
              aria-pressed={canPass ? ring === "receiver" : isSelected}
              aria-label={`${labelOf(player)} (${
                canPass ? t.stage.passRole : player.role === "attack" ? t.stage.offense : t.stage.defense
              })`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  activate();
                }
              }}
            >
              <circle r={size.hitR} fill="transparent" />
              {ring && mode !== "actual" && (
                <circle
                  r={size.selectionR}
                  fill="none"
                  stroke={ATTACK_TRACK[mode].stroke}
                  strokeWidth={size.selectionStroke}
                  strokeDasharray={ring === "receiver" ? "16 12" : undefined}
                />
              )}
              {isSelected && (
                <circle
                  r={size.selectionR}
                  fill="none"
                  stroke="var(--color-chalk)"
                  strokeWidth={size.selectionStroke}
                />
              )}
              {player.role === "attack" ? (
                <Attacker r={size.attackR} />
              ) : (
                <NumberedDefender
                  a={size.armFrom}
                  b={size.armTo}
                  armStroke={size.armStroke}
                  discR={size.discR}
                />
              )}
            </g>
          );
        })}

        {/* Ball */}
        {ballPoint && (
          <g
            transform={`translate(${ballPoint[0]} ${ballPoint[1]})`}
            pointerEvents="none"
            role="img"
            aria-label={assumed ? t.stage.ballAssumedAria : t.stage.ballAria}
          >
            <circle
              r={size.ringR}
              fill="none"
              stroke="var(--color-chalk)"
              strokeWidth={size.ringStroke}
              strokeDasharray={assumed ? "14 10" : undefined}
            />
            <circle
              r={size.ballR}
              fill="var(--color-ball)"
              stroke="#10201b"
              strokeWidth={size.ballStroke}
            />
          </g>
        )}

        {/* Numbers sit above the ball so a ball handler stays identifiable */}
        <g pointerEvents="none" aria-hidden="true">
          {drawnPlayers.map(({ player, cx, cy }) => {
            const isAttack = player.role === "attack";
            return (
              <text
                key={player.id}
                x={cx}
                y={cy}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={isAttack ? size.attackFont : size.defenseFont}
                fontWeight={650}
                fill={isAttack ? "#10201b" : "var(--color-defense)"}
                stroke={isAttack ? undefined : "var(--color-court-run)"}
                strokeWidth={isAttack ? undefined : 10}
                paintOrder={isAttack ? undefined : "stroke"}
              >
                {tokenLabel(player.label)}
              </text>
            );
          })}
        </g>

        {/* Distance label of the most open attacker */}
        {gaps && (
          <text
            x={(landscape(gaps.mostOpen.from)[0] + landscape(gaps.mostOpen.to)[0]) / 2}
            y={(landscape(gaps.mostOpen.from)[1] + landscape(gaps.mostOpen.to)[1]) / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={trackSize.gapFont}
            fontWeight={650}
            fill="var(--color-chalk)"
            stroke="var(--color-court-run)"
            strokeWidth={12}
            paintOrder="stroke"
            pointerEvents="none"
            aria-hidden="true"
          >
            {gaps.mostOpen.distance.toFixed(1)}m
          </text>
        )}

        {/* Names of the players the question is about */}
        {simple && (
          <g pointerEvents="none" aria-hidden="true">
            {drawnPlayers
              .filter(({ player }) => player.id !== selectedPlayerId && namedIds.has(player.id))
              .map(({ player, cx, cy }) => {
                const below = cy + size.selectionR + nameFont * 0.7;
                return (
                  <text
                    key={player.id}
                    x={Math.max(180, Math.min(COURT_L - 180, cx))}
                    y={below > 1470 ? cy - size.selectionR - size.ringR - nameFont * 0.7 : below}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={nameFont}
                    fontWeight={650}
                    fill="var(--color-chalk)"
                    stroke="var(--color-court-run)"
                    strokeWidth={nameFont / 5}
                    paintOrder="stroke"
                  >
                    {nameOf(player)}
                  </text>
                );
              })}
          </g>
        )}

        {/* Selected player callout */}
        {selectedDrawn && (
          <PlayerCallout
            label={labelOf(selectedDrawn.player)}
            cx={selectedDrawn.cx}
            cy={selectedDrawn.cy}
            size={size}
          />
        )}
      </svg>

      {/* Empty scenes overlay */}
      {(result.scenes.length === 0 || scene === null) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-court-run/75 p-4">
          <div className="rounded border border-court-line/50 bg-court-run/95 px-4 py-3 text-center text-sm text-chalk">
            {t.stage.emptyScenes}
          </div>
        </div>
      )}

      {/* Missing observation (>200ms gap) badge */}
      {scene !== null && !obs.hasObservation && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div className="rounded border border-warn/60 bg-court-run/90 px-3.5 py-2 text-xs font-semibold text-shot">
            {t.stage.noObservation}
          </div>
        </div>
      )}
    </div>
  );

  const switches = (
    <HStack gap={3} vAlign="center" wrap="wrap">
      <Switch
        label={t.stage.gapSwitch}
        value={showGaps && shownSpacing !== null}
        isDisabled={shownSpacing === null}
        onChange={setShowGaps}
      />
      {mode !== "actual" && comparison?.actual && (
        <Switch label={t.stage.actualSwitch} value={showActual} onChange={setShowActual} />
      )}
    </HStack>
  );

  const legend = (
    <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
      <HStack gap={3} vAlign="center" wrap="wrap">
        <Text type="supporting">{t.stage.legendOffense}</Text>
        <Text type="supporting">{t.stage.legendDefense}</Text>
        {ballVerified && (
          <HStack gap={1.5} vAlign="center">
            <span className="h-2.5 w-2.5 rounded-full bg-ball" aria-hidden="true" />
            <Text type="supporting">{ballPoint ? t.stage.legendBall : t.stage.legendNoBall}</Text>
          </HStack>
        )}
        {ballStatus === "unverified_hidden" && <Text type="supporting">{t.stage.legendBallHidden}</Text>}
        {mode !== "actual" && (
          <>
            <HStack gap={1.5} vAlign="center">
              <LegendSwatch
                stroke={ATTACK_TRACK[mode].stroke}
                width={2.5}
                dash={ATTACK_TRACK[mode].legendDash}
              />
              <Text type="supporting">{t.stage.legendAttackMove}</Text>
            </HStack>
            <HStack gap={1.5} vAlign="center">
              <LegendSwatch stroke="var(--color-defense)" width={1.5} dash="3 3" />
              <Text type="supporting">{t.stage.legendDefenseMove}</Text>
            </HStack>
            <Text type="supporting">{actualMarkers ? t.stage.legendAssumedAfterPos : t.stage.legendAfterPos}</Text>
            {actualMarkers && <Text type="supporting">{t.stage.legendActualAfterPos}</Text>}
          </>
        )}
      </HStack>
      {switches}
    </HStack>
  );

  const shownMs = Math.min(assumed ? assumed.anchorMs + assumedS * 1000 : currentMs, durationMs);

  const transport = (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <HStack gap={1} vAlign="center">
        <IconButton
          label={assumed ? t.stage.replayAssume : playing ? t.stage.pause : t.stage.play}
          tooltip={assumed ? t.stage.replayAssumeTip : playing ? t.stage.pauseTip : t.stage.playTip}
          variant="primary"
          size="lg"
          icon={<Icon icon={assumed ? RotateCcw : playing ? Pause : Play} />}
          onClick={onTogglePlay}
        />
        {!simple && (
          <>
            <IconButton
              label={t.stage.stepBack}
              tooltip={t.stage.stepBackTip}
              variant="ghost"
              size="lg"
              icon={<Icon icon={ChevronLeft} />}
              onClick={() => stepBy(-200)}
            />
            <IconButton
              label={t.stage.stepForward}
              tooltip={t.stage.stepForwardTip}
              variant="ghost"
              size="lg"
              icon={<Icon icon={ChevronRight} />}
              onClick={() => stepBy(200)}
            />
          </>
        )}
      </HStack>
      <div className={`min-w-0 flex-1 ${simple ? "" : "max-sm:order-last max-sm:basis-full"}`}>
        <Slider
          label={t.stage.timelineLabel}
          isLabelHidden
          min={0}
          max={durationMs}
          step={20}
          value={shownMs}
          onChange={(value: number) => onTimeChange(value)}
          formatValue={formatMs}
          valueDisplay="none"
          marks={noteTimestampsMs.map((value) => ({ value }))}
        />
      </div>
      <Text hasTabularNumbers className="max-sm:ml-auto">
        {formatMs(shownMs)}{" "}
        <Text color="secondary" hasTabularNumbers>
          / {formatMs(durationMs)}
        </Text>
      </Text>
      {onToggleSpeed && (
        <Button
          label={t.stage.speedLabel(speed)}
          tooltip={t.stage.speedTip}
          variant="ghost"
          onClick={onToggleSpeed}
        >
          {speed === 0.5 ? "0.5×" : "1×"}
        </Button>
      )}
    </HStack>
  );

  const video = (
    <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-black">
      {playbackUrl ? (
        <video
          ref={videoRef}
          src={playbackUrl}
          playsInline
          preload="metadata"
          className="h-full w-full object-contain"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            v.playbackRate = speed;
            if (pendingSeekMsRef.current !== null) {
              v.currentTime = pendingSeekMsRef.current / 1000;
              pendingSeekMsRef.current = null;
            }
          }}
          onTimeUpdate={(e) => {
            onTimeChange(Math.round(e.currentTarget.currentTime * 1000), {
              fromVideo: true,
            });
          }}
          onEnded={() => {
            if (playing) onTogglePlay();
          }}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-court-run px-4 text-center text-chalk">
          <VideoOff className="h-7 w-7 text-court-muted" aria-hidden="true" />
          <p className="text-sm font-medium">
            {result.data_source === "nba_sportvu_demo"
              ? t.stage.previewDisconnected
              : t.stage.videoDisconnected}
          </p>
          <p className="tabular-nums text-xs text-court-muted">
            {t.stage.timeProgress(formatMs(currentMs), formatMs(durationMs))}
          </p>
        </div>
      )}
    </div>
  );

  const liveStatus = (
    <p className="sr-only" aria-live="polite">
      {announcement &&
        (announcement.kind === "actual"
          ? t.stage.returnedActual
          : t.stage.showingMode(t.action[announcement.mode]))}
    </p>
  );

  if (simple) {
    return (
      <VStack gap={4} className="min-w-0">
        {liveStatus}
        <HStack gap={3} vAlign="center" wrap="wrap" className="min-h-10">
          {keyResult ? (
            <KeyResult
              name={nameOf(keyResult.player)}
              before={keyResult.before}
              after={keyResult.after}
              actual={
                actualAfter?.spacing.openness.find((o) => o.player.id === keyResult.player.id)
                  ?.distance
              }
            />
          ) : (
            <Text as="p" color="secondary">
              {whatIf && mode !== "actual"
                ? t.stage.showingMode(t.action[mode])
                : moment
                  ? t.stage.simpleHintCanAssume
                  : ballVerified
                    ? t.stage.simpleHintBallMoving
                    : t.ball[ballStatus ?? "not_available"]}
            </Text>
          )}
        </HStack>
        {court}
        {transport}
        {switches}
        {actualMarkers && (
          <Text type="supporting" as="p">
            {t.stage.simpleActualLegend}
          </Text>
        )}
        <HStack gap={2} vAlign="center" wrap="wrap">
          {whatIf && <SourceBadge source={whatIf.source} modelVersion={whatIf.modelVersion} />}
          <Text type="supporting" as="p">
            {whatIf ? t.stage.simpleAssumedCaption[whatIf.source] : t.stage.simpleObservedCaption}
          </Text>
        </HStack>
      </VStack>
    );
  }

  return (
    <VStack gap={4} className="min-w-0">
      {controls}
      {liveStatus}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-center">
        {video}
        {court}
      </div>
      {transport}
      {legend}

      {mode !== "actual" && (
        <Banner
          status="info"
          title={t.stage.experimentalTitle}
          description={t.stage.experimentalDesc(pathsVisible)}
          endContent={
            whatIf && <SourceBadge source={whatIf.source} modelVersion={whatIf.modelVersion} />
          }
        />
      )}

      {missingPlayers.length > 0 && (
        <Text type="supporting" as="p">
          {t.stage.missingInFrame(missingPlayers.map(labelOf).join(", "))}
        </Text>
      )}
    </VStack>
  );
};
