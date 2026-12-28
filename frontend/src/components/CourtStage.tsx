import React, { useMemo } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack } from "lucide-react";
import {
  ACTION_ORDER,
  type ActionKey,
  type LayerToggles,
  type SceneDetail,
  type SpacingMetrics,
  type ViewMode,
} from "../types/studio";
import {
  ACTION_IDX,
  ACTION_LABEL,
  ANCHOR_TIMELINE_IDX,
  MODE_LABEL,
  MODE_ORDER,
  TOTAL_TIMELINE_STEPS,
  argmax,
  computeNearestDefenderLinks,
  formatGameClock,
  formatTimeOffset,
  getFrameForMode,
  isValidPoint,
  resolveLastKnownPositions,
} from "../lib/spacing";
import { COURT_L, LINE_COLOR, ballSlot, deepestPoint, futurePath, landscape, moveLine, polyline } from "../lib/court";
import { DID, SAID, outcomeText } from "../lib/playCopy";
import { ActionGlyph, Attacker, CourtFloor, Defender } from "./Court";

interface CourtStageProps {
  scene: SceneDetail | null;
  loading: boolean;
  mode: ViewMode;
  onChangeMode: (m: ViewMode) => void;
  compareEnabled: boolean;
  onToggleCompare: () => void;
  compareMode: ViewMode;
  onChangeCompareMode: (m: ViewMode) => void;
  timelineIdx: number;
  onChangeTimelineIdx: (idx: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  speed: 0.5 | 1;
  onToggleSpeed: () => void;
  layers: LayerToggles;
  onToggleLayer: (key: keyof LayerToggles) => void;
  currentMetrics: SpacingMetrics;
  fanMode: boolean;
  fanGuess: ActionKey | null;
  onFanGuess: (action: ActionKey) => void;
  fanRevealed: boolean;
  onFanReveal: () => void;
  onFanReset: () => void;
}

const SLOTS = Array.from({ length: 10 }, (_, i) => i);
const O_R = 46;
const X_R = 27;

/** Below this the model all but rules a path out, and the path is often far off the court. */
const MIN_PATH_WEIGHT = 0.05;

/** Shown when the play stays near one hoop. Otherwise the whole court is shown. */
const CLOSE_L = 2100;

const LAYERS: { key: keyof LayerToggles; label: string; hint: string }[] = [
  { key: "history", label: "Last 2 seconds", hint: "Where everyone came from" },
  { key: "multiMode", label: "All model paths", hint: "Every path the model gave a real chance for this move" },
  { key: "actorProbs", label: "Likely mover", hint: "How likely the model thinks each attacker is to make the move" },
  { key: "nearestDefender", label: "Closest defender", hint: "Distance from each attacker to the closest defender" },
  { key: "mostOpen", label: "Most open", hint: "The attacker with the most room" },
];

/** Small text on the court, on a dark plate so lines never run through it. */
const CourtTag: React.FC<{ x: number; y: number; text: string; strong?: boolean }> = ({ x, y, text, strong }) => {
  const width = text.length * 24 + 30;
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      <rect x={-width / 2} y={-32} width={width} height={64} rx={6} fill="var(--color-court-run)" />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={48}
        fontWeight={strong ? 700 : 550}
        fill={strong ? "var(--color-chalk)" : "var(--color-court-muted)"}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {text}
      </text>
    </g>
  );
};

const trailStyle = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
/** Short dots mark a path the model drew. A solid line was observed. */
const MODEL_DOTS = "2 13";

export const CourtStage: React.FC<CourtStageProps> = ({
  scene,
  loading,
  mode,
  onChangeMode,
  compareEnabled,
  onToggleCompare,
  compareMode,
  onChangeCompareMode,
  timelineIdx,
  onChangeTimelineIdx,
  playing,
  onTogglePlay,
  speed,
  onToggleSpeed,
  layers,
  onToggleLayer,
  currentMetrics,
  fanMode,
  fanGuess,
  onFanGuess,
  fanRevealed,
  onFanReveal,
  onFanReset,
}) => {
  const hideResult = fanMode && !fanRevealed;
  const hiddenView = hideResult && mode === "actual";
  // While the result is hidden, "What happened" stops at the moment of the call.
  const idx = hiddenView ? Math.min(timelineIdx, ANCHOR_TIMELINE_IDX) : timelineIdx;

  const players = useMemo(() => (scene ? resolveLastKnownPositions(scene, mode, idx) : []), [scene, mode, idx]);
  const frame = useMemo(() => (scene ? getFrameForMode(scene, mode, idx) : []), [scene, mode, idx]);

  const showCompare = compareEnabled && compareMode !== mode && !(hideResult && compareMode === "actual");
  const compareFrame = useMemo(
    () => (scene && showCompare ? getFrameForMode(scene, compareMode, Math.max(ANCHOR_TIMELINE_IDX, idx)) : null),
    [scene, showCompare, compareMode, idx]
  );

  const links = useMemo(
    () => (layers.nearestDefender ? computeNearestDefenderLinks(frame) : []),
    [layers.nearestDefender, frame]
  );

  const ball = scene ? ballSlot(scene, mode, idx) : null;
  const move = scene && !hiddenView ? moveLine(scene, mode, landscape) : null;
  const compareMove = scene && showCompare ? moveLine(scene, compareMode, landscape) : null;
  const likelyActor = argmax(scene?.actor_probs);
  const noFuture = scene !== null && scene.actual.length <= 1;
  const courtLength = scene && deepestPoint(scene) + 100 > CLOSE_L ? COURT_L : CLOSE_L;
  const openSlot = layers.mostOpen ? currentMetrics.most_open_slot : null;
  const outcome = scene ? outcomeText(scene.meta) : null;
  const when = scene ? `Q${scene.meta.period ?? "?"} ${formatGameClock(scene.meta.game_clock)}` : "";

  return (
    <main className="flex min-h-0 min-w-0 flex-col gap-3 px-5 py-4 text-[15px] max-lg:order-first">
      {/* Title and views */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <h1 className="subheading text-[22px]">
          {!scene
            ? "Studio"
            : hideResult || !scene.action
              ? when
              : `${ACTION_LABEL[scene.action]}, ${when}`}
        </h1>
        <div className="flex flex-wrap items-center gap-1">
          {MODE_ORDER.map((m, i) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => onChangeMode(m)}
              className="pick"
              title={`Shortcut: ${i + 1}`}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
      </div>

      {/* What the lines mean, and the facts of this play */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-1 text-sm text-muted">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span className="inline-flex items-center gap-2">
            <svg width="26" height="4" aria-hidden="true">
              <path d="M0 2H26" stroke="currentColor" strokeWidth="2" />
            </svg>
            Tracked
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="26" height="4" aria-hidden="true">
              <path d="M1 2H26" stroke="currentColor" strokeWidth="2.4" strokeDasharray=".5 5" strokeLinecap="round" />
            </svg>
            Drawn by the model
          </span>
          {currentMetrics.missing_count > 0 && scene && (
            <span className="inline-flex items-center gap-2 font-semibold text-warn">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 2.4" />
              </svg>
              {currentMetrics.missing_count} not seen
            </span>
          )}
        </div>
        {scene && (
          <div className="flex flex-wrap items-center gap-x-4 tabular-nums">
            {scene.meta.shot_clock ? <span>{scene.meta.shot_clock.toFixed(1)} on the shot clock</span> : null}
            {scene.meta.has_screen && <span>Screen</span>}
            {!hideResult && outcome && <span>Ended in {outcome}</span>}
          </div>
        )}
      </div>

      {/* Hidden result: make a call first */}
      {fanMode && scene && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded border border-rule bg-surface py-2 pr-2 pl-4">
          {hideResult ? (
            <>
              <span className="font-semibold">The result is hidden. What do they do next?</span>
              <div className="flex flex-wrap items-center gap-1">
                {ACTION_ORDER.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={fanGuess === a}
                    onClick={() => onFanGuess(a)}
                    className="pick inline-flex items-center gap-2.5"
                  >
                    {ACTION_LABEL[a]}
                    <ActionGlyph action={a} width={36} />
                  </button>
                ))}
                <button type="button" onClick={onFanReveal} disabled={!fanGuess} className="btn btn-primary ml-1">
                  Show the result
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="font-semibold">
                {fanGuess && scene.action
                  ? fanGuess === scene.action
                    ? `You called it. ${DID[scene.action]}`
                    : `You said ${SAID[fanGuess]}. ${DID[scene.action]}`
                  : "This play has no recorded move."}
              </span>
              <button type="button" onClick={onFanReset} className="btn">
                Hide it again
              </button>
            </>
          )}
        </div>
      )}

      {/* Court */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {!scene && (
          <p className="py-24 text-center text-muted">{loading ? "Loading the play" : "Pick a play from the list."}</p>
        )}
        {scene && (
          <svg
            viewBox={`-50 -50 ${courtLength + 100} 1600`}
            className="max-h-full w-full rounded bg-court-run select-none"
            role="img"
            aria-label={`Court seen from above, ${MODE_LABEL[mode]}, ${formatTimeOffset(idx)}. Attackers are O, defenders are X, the orange O has the ball.`}
          >
            <CourtFloor stroke={5} />

            {/* All model paths for this move, stronger when the model leans that way */}
            {layers.multiMode &&
              mode !== "actual" &&
              scene.all_mode_paths?.[ACTION_IDX[mode]]?.map((path, k) => {
                const weight = scene.mode_weights?.[ACTION_IDX[mode]]?.[k] ?? 0.25;
                if (weight < MIN_PATH_WEIGHT) return null;
                return (
                  <path
                    key={k}
                    d={SLOTS.map((slot) =>
                      polyline([scene.actual?.[0]?.[slot] ?? null, ...path.map((f) => f?.[slot] ?? null)], landscape)
                    ).join("")}
                    {...trailStyle}
                    stroke={LINE_COLOR[mode]}
                    strokeWidth={5}
                    opacity={0.3 + 0.5 * weight}
                  />
                );
              })}

            {layers.history && scene.history && (
              <path
                d={SLOTS.map((slot) =>
                  polyline(scene.history!.slice(0, Math.min(ANCHOR_TIMELINE_IDX, idx) + 1).map((f) => f?.[slot] ?? null), landscape)
                ).join("")}
                {...trailStyle}
                stroke="var(--color-court-line)"
                strokeWidth={5}
                opacity={0.6}
              />
            )}

            {/* Paths of the picked view */}
            {!hiddenView && (
              <path
                d={SLOTS.map((slot) =>
                  move && slot === scene.actual_actor_slot ? "" : polyline(futurePath(scene, mode, slot), landscape)
                ).join("")}
                {...trailStyle}
                stroke="var(--color-chalk)"
                strokeWidth={6}
                strokeDasharray={mode === "actual" ? undefined : MODEL_DOTS}
                opacity={0.85}
              />
            )}

            {/* Second view: its paths, where its players are, and how far apart the two are */}
            {showCompare && (
              <g>
                <path
                  d={SLOTS.map((slot) =>
                    compareMove && slot === scene.actual_actor_slot
                      ? ""
                      : polyline(futurePath(scene, compareMode, slot), landscape)
                  ).join("")}
                  {...trailStyle}
                  stroke={LINE_COLOR[compareMode]}
                  strokeWidth={5}
                  strokeDasharray={compareMode === "actual" ? undefined : MODEL_DOTS}
                  opacity={0.8}
                />
                {compareMove && (
                  <path
                    d={compareMove.d}
                    {...trailStyle}
                    stroke={LINE_COLOR[compareMove.kind]}
                    strokeWidth={7}
                    strokeDasharray={compareMove.kind === "pass" ? "24 18" : undefined}
                    opacity={0.75}
                  />
                )}
                {SLOTS.map((slot) => {
                  const a = frame[slot];
                  const b = compareFrame?.[slot];
                  if (!isValidPoint(b)) return null;
                  const [bx, by] = landscape(b);
                  const apart = isValidPoint(a) && Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.12;
                  const [ax, ay] = isValidPoint(a) ? landscape(a) : [bx, by];
                  return (
                    <g key={slot} stroke={LINE_COLOR[compareMode]} fill="none" strokeWidth={6}>
                      {apart && <path d={`M${ax} ${ay}L${bx} ${by}`} strokeWidth={4} strokeDasharray="10 8" />}
                      {slot < 5 ? (
                        <circle cx={bx} cy={by} r={O_R - 6} />
                      ) : (
                        <path d={`M${bx - 20} ${by - 20}l40 40m0-40l-40 40`} strokeLinecap="round" />
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {move && (
              <path
                d={move.d}
                {...trailStyle}
                stroke={LINE_COLOR[move.kind]}
                strokeWidth={9}
                strokeDasharray={move.kind === "pass" ? "24 18" : undefined}
              />
            )}

            {links.map((link) => {
              const [x1, y1] = landscape(link.from);
              const [x2, y2] = landscape(link.to);
              const strong = link.offSlot === openSlot;
              return (
                <path
                  key={link.offSlot}
                  d={`M${x1} ${y1}L${x2} ${y2}`}
                  stroke={strong ? "var(--color-chalk)" : "var(--color-court-muted)"}
                  strokeWidth={strong ? 6 : 4}
                  strokeDasharray="4 12"
                  strokeLinecap="round"
                />
              );
            })}

            {/* Defenders first, so an attacker is never hidden under an X. */}
            {[5, 6, 7, 8, 9, 0, 1, 2, 3, 4].map((slot) => {
              const player = players[slot];
              if (!player?.pos) return null;
              const [x, y] = landscape(player.pos);
              const name = slot < 5 ? `Attacker ${slot + 1}` : `Defender ${slot - 4}`;
              const chance = slot < 5 && layers.actorProbs ? (scene.actor_probs?.[slot] ?? 0) : 0;
              return (
                <g key={slot} className="court-move" style={{ transform: `translate(${x}px, ${y}px)` }}>
                  <title>
                    {player.occluded ? `${name}, not seen in this frame` : name}
                    {slot === ball ? ", has the ball" : ""}
                  </title>
                  {player.occluded ? (
                    <>
                      <circle
                        r={O_R}
                        fill="var(--color-court-run)"
                        fillOpacity={0.6}
                        stroke={slot === ball ? "var(--color-ball)" : slot < 5 ? "var(--color-chalk)" : "var(--color-defense)"}
                        strokeWidth={6}
                        strokeDasharray="16 12"
                      />
                      <text textAnchor="middle" dominantBaseline="central" fontSize={44} fontWeight={650} fill="var(--color-chalk)">
                        ?
                      </text>
                    </>
                  ) : slot < 5 ? (
                    <>
                      {chance >= 0.08 && (
                        <circle
                          r={O_R + 10 + chance * 24}
                          fill="none"
                          stroke={slot === likelyActor ? "var(--color-chalk)" : "var(--color-court-muted)"}
                          strokeWidth={slot === likelyActor ? 6 : 4}
                          strokeOpacity={slot === likelyActor ? 1 : 0.7}
                        />
                      )}
                      <Attacker r={O_R} ball={slot === ball} label={String(slot + 1)} />
                    </>
                  ) : (
                    <>
                      <circle r={O_R} fill="transparent" />
                      <Defender r={X_R} />
                    </>
                  )}
                </g>
              );
            })}

            {/* Numbers go on top of the players */}
            {links.map((link) => {
              if (link.offSlot === openSlot || link.dist < 2) return null;
              const [x1, y1] = landscape(link.from);
              const [x2, y2] = landscape(link.to);
              return <CourtTag key={link.offSlot} x={(x1 + x2) / 2} y={(y1 + y2) / 2} text={`${link.dist.toFixed(1)} m`} />;
            })}
            {openSlot !== null &&
              isValidPoint(frame[openSlot]) &&
              (() => {
                const [x, y] = landscape(frame[openSlot]);
                return (
                  <CourtTag
                    x={Math.min(courtLength - 150, Math.max(150, x))}
                    y={y < 130 ? y + 112 : y - 112}
                    text={`${currentMetrics.max_openness_m?.toFixed(1)} m open`}
                    strong
                  />
                );
              })()}
            {layers.actorProbs &&
              likelyActor !== null &&
              isValidPoint(frame[likelyActor]) &&
              (() => {
                const [x, y] = landscape(frame[likelyActor]);
                const above = y > 1360;
                return (
                  <CourtTag
                    x={x}
                    y={above ? y - (likelyActor === openSlot && y >= 130 ? 186 : 112) : y + 112}
                    text={`${Math.round((scene.actor_probs?.[likelyActor] ?? 0) * 100)}%`}
                  />
                );
              })()}

            {mode === "actual" && noFuture && !hideResult && (
              <CourtTag x={courtLength / 2} y={60} text="Only one frame was tracked" />
            )}
          </svg>
        )}
      </div>

      {/* Layers and the second view */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 text-sm">
        {LAYERS.map(({ key, label, hint }) => (
          <button
            key={key}
            type="button"
            aria-pressed={layers[key]}
            onClick={() => onToggleLayer(key)}
            className="pick min-h-9! px-2.5!"
            title={hint}
          >
            {label}
          </button>
        ))}
        <select
          value={compareEnabled && compareMode !== mode ? compareMode : ""}
          onChange={(e) => {
            const picked = e.target.value as ViewMode | "";
            if (picked) onChangeCompareMode(picked);
            if (compareEnabled !== Boolean(picked)) onToggleCompare();
          }}
          className="field sm:ml-auto min-h-9! w-auto! py-1! text-sm!"
          aria-label="Compare with a second view"
        >
          <option value="">Compare with</option>
          {MODE_ORDER.filter((m) => m !== mode).map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
      </div>

      {/* Playback */}
      <div className="flex shrink-0 items-center gap-3">
        <button
          type="button"
          onClick={onTogglePlay}
          className="flex size-11 flex-none items-center justify-center rounded-full bg-action text-on-action"
          title="Shortcut: Space"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={20} fill="currentColor" strokeWidth={0} /> : <Play size={20} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
        <div className="flex flex-none max-sm:hidden">
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(ANCHOR_TIMELINE_IDX)}
            className="flex h-11 w-9 items-center justify-center text-muted hover:text-ink"
            title="Go to the call"
            aria-label="Go to the call"
          >
            <SkipBack size={18} />
          </button>
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(Math.max(0, timelineIdx - 1))}
            className="flex h-11 w-9 items-center justify-center text-muted hover:text-ink"
            title="Shortcut: left arrow"
            aria-label="Back 0.2 seconds"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(Math.min(TOTAL_TIMELINE_STEPS - 1, timelineIdx + 1))}
            className="flex h-11 w-9 items-center justify-center text-muted hover:text-ink"
            title="Shortcut: right arrow"
            aria-label="Forward 0.2 seconds"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={TOTAL_TIMELINE_STEPS - 1}
            step={1}
            value={timelineIdx}
            onChange={(e) => onChangeTimelineIdx(Number(e.target.value))}
            className="studio-slider block w-full"
            aria-label="Time"
            aria-valuetext={formatTimeOffset(timelineIdx)}
          />
          <div className="relative h-5 text-sm text-muted">
            <span className="absolute left-0 max-sm:hidden">2 s before</span>
            <span className="absolute left-[66.67%] -translate-x-1/2 whitespace-nowrap">The call</span>
            <span className="absolute right-0 max-sm:hidden">1 s after</span>
          </div>
        </div>
        <span className="w-[88px] flex-none text-right font-semibold tabular-nums max-sm:hidden">
          {formatTimeOffset(timelineIdx)}
        </span>
        <button type="button" onClick={onToggleSpeed} aria-pressed={speed === 0.5} className="pick flex-none">
          Half speed
        </button>
      </div>
    </main>
  );
};
