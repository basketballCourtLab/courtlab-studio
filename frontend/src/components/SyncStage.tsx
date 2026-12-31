import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  VideoOff,
} from "lucide-react";
import { ActionGlyph, Attacker, CourtFloor, NumberedDefender, tokenLabel } from "./Court";
import { DataSourceBadge } from "./MetricsAndReviewPanel";
import { COURT_L, landscape } from "../lib/court";
import {
  buildPlayerTrail,
  formatMs,
  resolveFrameAtTime,
} from "../lib/sync";
import { PHONE, useMedia } from "../lib/useMedia";
import {
  ACTION_LABELS,
  ACTIONS,
  ANCHOR_TOLERANCE_MS,
  availableActions,
  computeSpacing,
  findDecisionScene,
  getWhatIf,
  pointsInPlayerOrder,
  WHAT_IF_MS,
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
  onToggleSpeed: () => void;
  onSelectPlayer: (playerId: string | null) => void;
  onSelectMode: (mode: WhatIfMode) => void;
  seekRequest: { tMs: number; nonce: number } | null;
  noteTimestampsMs?: number[];
}

const MODES: WhatIfMode[] = ["actual", ...ACTIONS];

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
  onSelectMode,
  seekRequest,
  noteTimestampsMs = [],
}) => {
  const [showGaps, setShowGaps] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeekMsRef = useRef<number | null>(null);
  const currentMsRef = useRef(currentMs);
  currentMsRef.current = currentMs;

  const durationMs = Math.max(0, result.clip.duration_ms);
  const playbackUrl = result.clip.playback_url;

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
  const gaps = showGaps ? spacing : null;

  const actions = useMemo(() => availableActions(result, scene), [result, scene]);
  const decisionScene = useMemo(() => findDecisionScene(result, scene), [result, scene]);
  const whatIf = useMemo(
    () => (mode === "actual" ? null : getWhatIf(result, scene, mode)),
    [result, scene, mode]
  );
  const pathsVisible =
    whatIf !== null &&
    whatIf.anchorMs - ANCHOR_TOLERANCE_MS <= currentMs &&
    currentMs <= whatIf.anchorMs + WHAT_IF_MS;

  // Draw order: defense, attack, then the selected player on top.
  const drawnTracks = useMemo(() => {
    const rank = (p: Player) =>
      p.id === selectedPlayerId ? 2 : p.role === "attack" ? 1 : 0;
    return [...(whatIf?.tracks ?? [])].sort((p, q) => rank(p.player) - rank(q.player));
  }, [whatIf, selectedPlayerId]);

  // Announce mode changes only, never the initial mode.
  const [announcement, setAnnouncement] = useState("");
  const announcedModeRef = useRef(mode);
  useEffect(() => {
    if (announcedModeRef.current === mode) return;
    announcedModeRef.current = mode;
    setAnnouncement(
      mode === "actual"
        ? "관측 화면으로 돌아왔습니다."
        : `${ACTION_LABELS[mode]} 가정 경로를 표시합니다.`
    );
  }, [mode]);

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
        const xy = positionByPlayerId.get(player.id);
        if (!xy) return [];
        const [cx, cy] = landscape(xy);
        return [{ player, cx, cy }];
      })
      .sort((p, q) => rank(p.player) - rank(q.player));
  }, [result.players, positionByPlayerId, selectedPlayerId]);

  const selectedDrawn = drawnPlayers.find(({ player }) => player.id === selectedPlayerId);

  // The ball is shown only where it was measured: never held, interpolated or inferred.
  const ballStatus = result.pipeline_meta?.ball_status;
  const ballXy =
    ballStatus === "verified" && obs.hasObservation ? obs.frame?.ball_xy_m ?? null : null;
  const ballPoint = ballXy ? landscape(ballXy) : null;

  const stepBy = (deltaMs: number) => {
    const next = Math.max(0, Math.min(durationMs, currentMs + deltaMs));
    onTimeChange(next);
  };

  const seekAnchor = (anchorMs: number) => {
    if (playing) onTogglePlay();
    onTimeChange(anchorMs);
  };

  const sceneStartPct =
    scene && durationMs > 0 ? Math.max(0, Math.min(100, (scene.start_ms / durationMs) * 100)) : 0;
  const sceneWidthPct =
    scene && durationMs > 0
      ? Math.max(0, Math.min(100 - sceneStartPct, ((scene.end_ms - scene.start_ms) / durationMs) * 100))
      : 0;

  return (
    <section className="rounded border border-rule bg-surface">
      {/* Side-by-side main stage */}
      <div className="grid grid-cols-1 divide-y divide-rule lg:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:divide-x lg:divide-y-0">
        {/* Left: Video */}
        <div className="flex min-w-0 flex-col bg-court-run">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule/30 bg-surface px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ink">
                {result.data_source === "nba_sportvu_demo"
                  ? "좌표 재구성 프리뷰"
                  : "원본 경기 영상"}
              </span>
              <DataSourceBadge source={result.data_source} />
            </div>
            <span className="tabular-nums text-xs text-muted">
              {formatMs(currentMs)} / {formatMs(durationMs)}
            </span>
          </div>

          <div className="relative flex aspect-video w-full items-center justify-center bg-black">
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
                  {result.data_source === "nba_sportvu_demo" ? "프리뷰 영상 미연결 · 타임라인으로 2D 코트 재생 중" : "원본 영상 미연결 · 타임라인으로 2D 코트 재생 중"}
                </p>
                <p className="tabular-nums text-xs text-court-muted">
                  현재 {formatMs(currentMs)} / 전체 {formatMs(durationMs)}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right: 2D Court SVG */}
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-surface px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-ink">2D 코트 동기화</span>
              {scene && (
                <span className="rounded bg-selected px-1.5 py-0.5 text-xs font-medium text-ink">
                  {scene.title}
                </span>
              )}
            </div>

            <button
              type="button"
              aria-pressed={showGaps && spacing !== null}
              disabled={spacing === null}
              title={spacing === null ? "간격 지표가 없는 프레임입니다" : undefined}
              onClick={() => setShowGaps((v) => !v)}
              className="pick !min-h-[32px] border border-rule !px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50 max-sm:!min-h-[40px]"
            >
              수비 간격선
            </button>
          </div>

          {/* What-if toolbar */}
          {decisionScene?.prediction &&
            (decisionScene.id !== scene?.id ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-ground px-3 py-2">
                <span className="text-xs text-muted">
                  패스 · 돌파 · 슛을 비교할 수 있는 장면이 있습니다.
                </span>
                <button
                  type="button"
                  onClick={() => onSelectMode(availableActions(result, decisionScene)[0])}
                  className="btn btn-primary !min-h-[40px] !px-3 text-sm max-sm:w-full"
                >
                  결정의 순간 보기 ({formatMs(decisionScene.prediction.anchor_ms)})
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 border-b border-rule bg-ground px-3 py-2 2xl:flex-row 2xl:items-center">
                <div
                  role="group"
                  aria-label="관측과 What-if 선택"
                  className="grid min-w-0 flex-1 grid-cols-4 gap-px overflow-hidden rounded border border-rule bg-rule"
                >
                  {MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={mode === m}
                      disabled={m !== "actual" && !actions.includes(m)}
                      title={m === "actual" ? "관측 (Actual)" : undefined}
                      onClick={() => onSelectMode(m)}
                      className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-xs focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                        mode === m
                          ? "bg-action font-semibold text-on-action"
                          : "bg-surface font-medium text-ink hover:bg-selected"
                      }`}
                    >
                      {m === "actual" ? (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ActionGlyph action={m} width={32} />
                      )}
                      <span className="whitespace-nowrap">
                        {m === "actual" ? "관측" : `${ACTION_LABELS[m]} 가정`}
                      </span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => seekAnchor(decisionScene.prediction!.anchor_ms)}
                  className="btn !min-h-[40px] flex-none !px-3 text-xs tabular-nums"
                >
                  기준 시점 ({formatMs(decisionScene.prediction.anchor_ms)})
                </button>
              </div>
            ))}
          <p className="sr-only" aria-live="polite">
            {announcement}
          </p>

          <div className="relative flex flex-1 items-center justify-center bg-court-run p-0 sm:p-3">
            <svg
              viewBox="0 0 2800 1500"
              className="block h-auto w-full max-w-full select-none"
              role="group"
              aria-label="2D 농구 코트 선수 위치"
            >
              <CourtFloor />

              {/* Observed gap from each attacker to the nearest defender */}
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
                    const [endX, endY] = landscape(points[5]);
                    return (
                      <g key={player.id} opacity={opacity}>
                        <polyline
                          points={points.map((xy) => landscape(xy).join(",")).join(" ")}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={dims.line}
                          strokeDasharray={isAttack ? ATTACK_TRACK[mode].dash : "12 16"}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <circle
                          cx={endX}
                          cy={endY}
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

              {/* Selected player contiguous prior trail: chalk like the drive paths, so 관측 only */}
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
                const toggle = () => onSelectPlayer(isSelected ? null : player.id);
                return (
                  <g
                    key={player.id}
                    transform={`translate(${cx} ${cy})`}
                    onClick={toggle}
                    style={{ cursor: "pointer" }}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`${player.label} (${
                      player.role === "attack" ? "공격" : "수비"
                    })`}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggle();
                      }
                    }}
                  >
                    <circle r={size.hitR} fill="transparent" />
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
                  aria-label="공 위치"
                >
                  <circle
                    r={size.ringR}
                    fill="none"
                    stroke="var(--color-chalk)"
                    strokeWidth={size.ringStroke}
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

              {/* Selected player callout */}
              {selectedDrawn && (
                <PlayerCallout
                  label={selectedDrawn.player.label}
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
                  표시할 장면이 없습니다. 영상과 검토 안내를 확인해 주세요.
                </div>
              </div>
            )}

            {/* Missing observation (>200ms gap) badge */}
            {scene !== null && !obs.hasObservation && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                <div className="rounded border border-warn/60 bg-court-run/90 px-3.5 py-2 text-xs font-semibold text-shot">
                  관측 없음 (200ms 초과 공백)
                </div>
              </div>
            )}
          </div>

          {/* Court legend and ball status */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule bg-surface px-3 py-1.5 text-xs text-muted">
            <span>○ 공격</span>
            <span>× 수비</span>
            {ballStatus === "verified" && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full border border-ink bg-ball"
                  aria-hidden="true"
                />
                <span>{ballPoint ? "공" : "이 프레임 공 관측 없음"}</span>
              </span>
            )}
            {ballStatus === "unverified_hidden" && <span>공 위치 미채택 · 숨김</span>}
            {mode !== "actual" && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <LegendSwatch
                    stroke={ATTACK_TRACK[mode].stroke}
                    width={2.5}
                    dash={ATTACK_TRACK[mode].legendDash}
                  />
                  공격 가정 이동
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <LegendSwatch stroke="var(--color-defense)" width={1.5} dash="3 3" />
                  수비 가정 반응
                </span>
                <span>◯ +1.0초 위치</span>
                <span>선은 선수 이동이며 공의 궤적이 아닙니다</span>
              </>
            )}
          </div>

          {mode !== "actual" && (
            <p role="note" className="border-t border-rule bg-selected px-3 py-2 text-xs text-ink">
              실험용 What-if 가정 경로 (기준 시점 +1.0초) · 득점 확률이나 정답 추천이 아닌 선택별 공간 변화 탐색용입니다.
              {!pathsVisible && " 경로를 다시 보려면 ‘기준 시점’을 누르세요."}
            </p>
          )}

          {/* Missing players chips */}
          {missingPlayers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-rule bg-ground px-3 py-1.5 text-xs text-muted">
              <span>현재 프레임 미관측:</span>
              {missingPlayers.map((p) => (
                <span
                  key={p.id}
                  className="rounded border border-rule bg-surface px-1.5 py-0.5 text-[11px] text-muted"
                >
                  {p.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Unified Timeline Bar */}
      <div className="border-t border-rule bg-surface px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            className="btn btn-primary !min-h-[38px] !px-3 text-sm"
            aria-label={playing ? "일시정지 (Space)" : "재생 (Space)"}
            title={playing ? "일시정지 (Space)" : "재생 (Space)"}
          >
            {playing ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{playing ? "일시정지" : "재생"}</span>
          </button>

          <button
            type="button"
            onClick={() => stepBy(-200)}
            className="btn !min-h-[38px] !px-2.5 text-xs"
            aria-label="200ms 뒤로 (←)"
            title="200ms 뒤로 (←)"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>-0.2s</span>
          </button>

          <button
            type="button"
            onClick={() => stepBy(200)}
            className="btn !min-h-[38px] !px-2.5 text-xs"
            aria-label="200ms 앞으로 (→)"
            title="200ms 앞으로 (→)"
          >
            <span>+0.2s</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleSpeed}
            className="btn !min-h-[38px] !px-2.5 tabular-nums text-xs"
            aria-label="재생 속도 전환"
            title="재생 속도 전환"
          >
            {speed === 0.5 ? "0.5×" : "1×"}
          </button>

          {/* Range Slider with Scene Highlight & Note Ticks */}
          <div className="relative flex min-w-[160px] flex-1 basis-full items-center sm:basis-0 py-2">
            {/* Track background */}
            <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-rule">
              {scene && durationMs > 0 && (
                <div
                  className="absolute top-0 h-full rounded-full bg-bar/40"
                  style={{
                    left: `${sceneStartPct}%`,
                    width: `${sceneWidthPct}%`,
                  }}
                />
              )}
              {durationMs > 0 &&
                noteTimestampsMs.map((tMs, idx) => {
                  const pct = Math.max(0, Math.min(100, (tMs / durationMs) * 100));
                  return (
                    <span
                      key={`${tMs}-${idx}`}
                      className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-ball"
                      style={{ left: `${pct}%` }}
                    />
                  );
                })}
            </div>

            <input
              type="range"
              min={0}
              max={durationMs}
              step={20}
              value={Math.min(currentMs, durationMs)}
              onChange={(e) => onTimeChange(Number(e.target.value))}
              aria-label="타임라인 위치"
              className="relative z-10 w-full cursor-pointer accent-action"
            />
          </div>

          <div className="tabular-nums text-xs font-medium text-ink">
            {formatMs(currentMs)} <span className="text-muted">/ {formatMs(durationMs)}</span>
          </div>
        </div>
      </div>
    </section>
  );
};
