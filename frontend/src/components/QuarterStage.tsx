import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, VideoOff } from "lucide-react";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Slider } from "@astryxdesign/core/Slider";
import { Attacker, CourtFloor, NumberedDefender, tokenLabel } from "./Court";
import { useLocale, useT } from "../i18n";
import { landscape } from "../lib/court";
import { playerLabel } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import type { Player, QuarterFrame } from "../types/api";

const STEP_MS = 200;

export interface QuarterStageHandle {
  seek: (tMs: number) => void;
}

export interface QuarterStageProps {
  ref?: React.Ref<QuarterStageHandle>;
  playbackUrl: string | null;
  durationMs: number;
  currentMs: number;
  /** The frame for `currentMs`; null hides every player. */
  frame: QuarterFrame | null;
  players: Player[];
  /** Why there is no frame. */
  emptyMessage: React.ReactNode;
  onTimeChange: (tMs: number) => void;
}

export const QuarterStage: React.FC<QuarterStageProps> = ({
  ref,
  playbackUrl,
  durationMs,
  currentMs,
  frame,
  players,
  emptyMessage,
  onTimeChange,
}) => {
  const t = useT();
  const locale = useLocale();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  /** Unrounded, so the clock used without a video does not drift. */
  const clockRef = useRef(currentMs);
  // Without a usable video the court runs on its own clock.
  const videoUrl = videoFailed ? null : playbackUrl;

  const moveTo = useCallback(
    (tMs: number) => {
      const clamped = Math.max(0, Math.min(durationMs, tMs));
      clockRef.current = clamped;
      onTimeChange(Math.round(clamped));
    },
    [durationMs, onTimeChange]
  );

  const seek = useCallback(
    (tMs: number) => {
      moveTo(tMs);
      const video = videoRef.current;
      // Before the metadata is in, onLoadedMetadata applies the position instead.
      if (video && video.readyState >= 1) video.currentTime = clockRef.current / 1000;
    },
    [moveTo]
  );

  useImperativeHandle(ref, () => ({ seek }), [seek]);

  useEffect(() => {
    if (!playing) return;
    const video = videoUrl ? videoRef.current : null;
    video?.play().catch((err: unknown) => {
      // Pausing right after Play aborts it; anything else means it cannot play.
      if (!(err instanceof DOMException && err.name === "AbortError")) setPlaying(false);
    });

    let last = performance.now();
    let rafId = requestAnimationFrame(function tick(now) {
      if (video) {
        // While paused or seeking the video reports a time other than the one asked for.
        if (!video.paused && !video.seeking) moveTo(video.currentTime * 1000);
      } else {
        moveTo(clockRef.current + Math.max(0, now - last));
        last = now;
        if (clockRef.current >= durationMs) {
          setPlaying(false);
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(rafId);
      video?.pause();
    };
  }, [playing, videoUrl, durationMs, moveTo]);

  const togglePlay = () => {
    if (!playing && clockRef.current >= durationMs) seek(0);
    setPlaying(!playing);
  };

  const step = (deltaMs: number) => {
    setPlaying(false);
    seek(clockRef.current + deltaMs);
  };

  const drawn = useMemo(() => {
    const xyById = new Map(frame?.positions.map((p) => [p.player_id, p.xy_m]));
    return players
      .flatMap((player) => {
        const xy = xyById.get(player.id);
        if (!xy) return [];
        const [x, y] = landscape(xy);
        return [{ player, x, y }];
      })
      .sort((a, b) => Number(a.player.role === "attack") - Number(b.player.role === "attack"));
  }, [frame, players]);

  const missing = frame
    ? players.filter((p) => !drawn.some((d) => d.player.id === p.id))
    : [];

  return (
    <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-center">
        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-black">
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              playsInline
              preload="metadata"
              className="h-full w-full object-contain"
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = clockRef.current / 1000;
              }}
              onEnded={() => {
                setPlaying(false);
                moveTo(durationMs);
              }}
              onError={() => setVideoFailed(true)}
              data-testid="quarter-video"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-court-run px-4 text-center text-sm text-chalk">
              <VideoOff className="h-7 w-7 text-court-muted" aria-hidden="true" />
              <p>{t.stage.videoDisconnected}</p>
            </div>
          )}
        </div>

        <div className="relative overflow-hidden rounded-xl bg-court">
          <svg
            viewBox="0 0 2800 1500"
            className="block h-auto w-full"
            role="group"
            aria-label={t.stage.courtAria}
            data-testid="quarter-court"
          >
            <CourtFloor />
            {drawn.map(({ player, x, y }) => {
              const isAttack = player.role === "attack";
              return (
                <g
                  key={player.id}
                  transform={`translate(${x} ${y})`}
                  role="img"
                  aria-label={`${playerLabel(player.label, locale)} (${
                    isAttack ? t.stage.offense : t.stage.defense
                  })`}
                  data-testid="quarter-player"
                >
                  {isAttack ? (
                    <Attacker r={58} label={tokenLabel(player.label)} />
                  ) : (
                    <>
                      <NumberedDefender a={31} b={52} armStroke={15} discR={45} />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={56}
                        fontWeight={650}
                        fill="var(--color-defense)"
                      >
                        {tokenLabel(player.label)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
          {!frame && (
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <div className="rounded border border-court-line/50 bg-court-run/95 px-3.5 py-2 text-center text-sm text-chalk">
                {emptyMessage}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <IconButton
            label={playing ? t.stage.pause : t.stage.play}
            variant="primary"
            size="lg"
            icon={<Icon icon={playing ? Pause : Play} />}
            onClick={togglePlay}
            data-testid="quarter-play"
          />
          <IconButton
            label={t.stage.stepBack}
            variant="ghost"
            size="lg"
            icon={<Icon icon={ChevronLeft} />}
            onClick={() => step(-STEP_MS)}
          />
          <IconButton
            label={t.stage.stepForward}
            variant="ghost"
            size="lg"
            icon={<Icon icon={ChevronRight} />}
            onClick={() => step(STEP_MS)}
          />
        </div>
        <div className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full">
          <Slider
            label={t.stage.timelineLabel}
            isLabelHidden
            min={0}
            max={durationMs}
            step={20}
            value={currentMs}
            onChange={(value: number) => seek(value)}
            formatValue={formatMs}
            valueDisplay="none"
          />
        </div>
        <span className="text-sm tabular-nums text-ink max-sm:ml-auto" data-testid="quarter-time">
          {formatMs(currentMs)} <span className="text-muted">/ {formatMs(durationMs)}</span>
        </span>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span>{t.stage.legendOffense}</span>
        <span>{t.stage.legendDefense}</span>
        {/* Quarter results carry no ball verification, so the ball is never drawn. */}
        <span>{t.stage.legendBallHidden}</span>
        {missing.length > 0 && (
          <span>
            {t.stage.missingInFrame(missing.map((p) => playerLabel(p.label, locale)).join(", "))}
          </span>
        )}
      </div>
    </div>
  );
};
