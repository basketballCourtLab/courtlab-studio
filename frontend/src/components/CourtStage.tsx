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
import { useI18n, type TranslationKey } from "../lib/i18n";
import {
  ACTION_IDX,
  ANCHOR_TIMELINE_IDX,
  MODE_ORDER,
  TOTAL_TIMELINE_STEPS,
  actionLabel,
  argmax,
  computeNearestDefenderLinks,
  formatGameClock,
  formatTimeOffset,
  getFrameForMode,
  isValidPoint,
  modeLabel,
  resolveLastKnownPositions,
} from "../lib/spacing";
import { COURT_L, LINE_COLOR, ballSlot, deepestPoint, futurePath, landscape, moveLine, polyline } from "../lib/court";
import { didText, outcomeText, quarterShort, saidText } from "../lib/playCopy";
import { PHONE, useMedia } from "../lib/useMedia";
import { ActionGlyph, Attacker, CourtFloor, Defender } from "./Court";

interface CourtStageProps {
  /** Below 1024px only the active panel shows. */
  active: boolean;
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
/** Marks and numbers are drawn this much bigger on a phone, where the court is small. */
const PHONE_SCALE = 1.35;

/** Below this the model all but rules a path out, and the path is often far off the court. */
const MIN_PATH_WEIGHT = 0.05;

/** Shown when the play stays near one hoop. Otherwise the whole court is shown. */
const CLOSE_L = 2100;

const LAYERS: { key: keyof LayerToggles; labelKey: TranslationKey; hintKey: TranslationKey }[] = [
  { key: "history", labelKey: "stage.layer.history", hintKey: "stage.layer.historyHint" },
  { key: "multiMode", labelKey: "stage.layer.multiMode", hintKey: "stage.layer.multiModeHint" },
  { key: "actorProbs", labelKey: "stage.layer.actorProbs", hintKey: "stage.layer.actorProbsHint" },
  { key: "nearestDefender", labelKey: "stage.layer.nearestDefender", hintKey: "stage.layer.nearestDefenderHint" },
  { key: "mostOpen", labelKey: "stage.layer.mostOpen", hintKey: "stage.layer.mostOpenHint" },
];

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

const WIDE_CHAR_RE = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;

function estimateTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += WIDE_CHAR_RE.test(ch) ? 1.85 : 1;
  }
  return units;
}

interface CourtTagProps {
  x: number;
  y: number;
  text: string;
  strong?: boolean;
  scale: number;
  courtLength: number;
}

/** Small text on the court, on a dark plate so lines never run through it. Always fully in view. */
const CourtTag: React.FC<CourtTagProps> = ({ x, y, text, strong, scale, courtLength }) => {
  const width = estimateTextUnits(text) * 24 + 34;
  const halfW = (width / 2) * scale;
  const halfH = 32 * scale;
  const left = clamp(x, halfW - 45, courtLength + 45 - halfW);
  const top = clamp(y, halfH - 45, 1545 - halfH);
  return (
    <g transform={`translate(${left} ${top}) scale(${scale})`} pointerEvents="none">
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
  active,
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
  const { t } = useI18n();
  const scale = useMedia(PHONE) ? PHONE_SCALE : 1;
  const O_R = 46 * scale;
  const X_R = 27 * scale;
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
  const outcome = scene ? outcomeText(t, scene.meta) : null;
  const when = scene ? `${quarterShort(t, scene.meta.period)} ${formatGameClock(scene.meta.game_clock)}` : "";
  const timeOffsetText = formatTimeOffset(idx, t);
  const sliderTimeText = formatTimeOffset(timelineIdx, t);

  return (
    <main className={`stage flex min-h-0 min-w-0 flex-col gap-3 px-5 py-4 text-[15px] ${active ? "" : "max-lg:hidden!"}`}>
      {/* Title and views */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 max-lg:flex-col max-lg:flex-nowrap max-lg:items-stretch">
        <h1 className="subheading text-[22px] max-lg:text-xl">
          {!scene
            ? t("studio.name")
            : hideResult || !scene.action
              ? when
              : `${actionLabel(t, scene.action)}, ${when}`}
        </h1>
        <div className="rail flex flex-wrap items-center gap-1">
          {MODE_ORDER.map((m, i) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => onChangeMode(m)}
              className="pick"
              title={t("stage.shortcut", { key: i + 1 })}
            >
              {modeLabel(t, m)}
            </button>
          ))}
        </div>
      </div>

      {/* What the lines mean, and the facts of this play */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-1 text-sm text-muted max-lg:order-2">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span className="inline-flex items-center gap-2">
            <svg width="26" height="4" aria-hidden="true">
              <path d="M0 2H26" stroke="currentColor" strokeWidth="2" />
            </svg>
            {t("stage.tracked")}
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="26" height="4" aria-hidden="true">
              <path d="M1 2H26" stroke="currentColor" strokeWidth="2.4" strokeDasharray=".5 5" strokeLinecap="round" />
            </svg>
            {t("stage.modelDrawn")}
          </span>
          {currentMetrics.missing_count > 0 && scene && (
            <span className="inline-flex items-center gap-2 font-semibold text-warn">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 2.4" />
              </svg>
              {t("stage.notSeenCount", { count: currentMetrics.missing_count })}
            </span>
          )}
        </div>
        {scene && (
          <div className="flex flex-wrap items-center gap-x-4 tabular-nums">
            {scene.meta.shot_clock ? <span>{t("stage.shotClock", { sec: scene.meta.shot_clock.toFixed(1) })}</span> : null}
            {scene.meta.has_screen && <span>{t("common.screen")}</span>}
            {!hideResult && outcome && <span>{t("stage.endedIn", { outcome })}</span>}
          </div>
        )}
      </div>

      {/* Hidden result: make a call first */}
      {fanMode && scene && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded border border-rule bg-surface py-2 pr-2 pl-4 max-lg:p-3">
          {hideResult ? (
            <>
              <span className="font-semibold">{t("stage.hiddenPrompt")}</span>
              <div className="flex flex-wrap items-center gap-1 max-lg:grid max-lg:w-full max-lg:grid-cols-3">
                {ACTION_ORDER.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={fanGuess === a}
                    onClick={() => onFanGuess(a)}
                    className="pick inline-flex items-center gap-2.5 max-lg:min-h-14 max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:px-1"
                  >
                    {actionLabel(t, a)}
                    <ActionGlyph action={a} width={36} />
                  </button>
                ))}
                <button type="button" onClick={onFanReveal} disabled={!fanGuess} className="btn btn-primary ml-1 max-lg:col-span-3 max-lg:mt-1 max-lg:ml-0">
                  {t("stage.showResult")}
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="font-semibold">
                {fanGuess && scene.action
                  ? fanGuess === scene.action
                    ? t("play.calledIt", { did: didText(t, scene.action) })
                    : t("play.youSaid", { said: saidText(t, fanGuess), did: didText(t, scene.action) })
                  : t("stage.noRecordedMove")}
              </span>
              <button type="button" onClick={onFanReset} className="btn max-lg:flex-1">
                {t("stage.hideAgain")}
              </button>
            </>
          )}
        </div>
      )}

      {/* Court */}
      <div className="stage-court relative flex min-h-0 flex-1 items-center justify-center">
        {!scene && (
          <p className="py-24 text-center text-muted">
            {loading ? t("stage.loadingPlay") : t("stage.pickPlay")}
          </p>
        )}
        {scene && (
          <svg
            viewBox={`-50 -50 ${courtLength + 100} 1600`}
            className="max-h-full w-full rounded bg-court-run select-none"
            role="img"
            aria-label={t("stage.courtAria", { mode: modeLabel(t, mode), time: timeOffsetText })}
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
              const name =
                slot < 5
                  ? t("stage.attacker", { num: slot + 1 })
                  : t("stage.defender", { num: slot - 4 });
              const chance = slot < 5 && layers.actorProbs ? (scene.actor_probs?.[slot] ?? 0) : 0;
              return (
                <g key={slot} className="court-move" style={{ transform: `translate(${x}px, ${y}px)` }}>
                  <title>
                    {player.occluded ? t("stage.notSeenFrame", { name }) : name}
                    {slot === ball ? `, ${t("stage.hasBall")}` : ""}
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
                      <text textAnchor="middle" dominantBaseline="central" fontSize={44 * scale} fontWeight={650} fill="var(--color-chalk)">
                        ?
                      </text>
                    </>
                  ) : slot < 5 ? (
                    <>
                      {chance >= 0.08 && (
                        <circle
                          r={O_R + (10 + chance * 24) * scale}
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
              return (
                <CourtTag
                  key={link.offSlot}
                  x={(x1 + x2) / 2}
                  y={(y1 + y2) / 2}
                  text={`${link.dist.toFixed(1)} m`}
                  scale={scale}
                  courtLength={courtLength}
                />
              );
            })}
            {openSlot !== null &&
              isValidPoint(frame[openSlot]) &&
              (() => {
                const [x, y] = landscape(frame[openSlot]);
                return (
                  <CourtTag
                    x={Math.min(courtLength - 150, Math.max(150, x))}
                    y={y < 130 * scale ? y + 112 * scale : y - 112 * scale}
                    text={t("stage.openTag", { meters: currentMetrics.max_openness_m?.toFixed(1) ?? "—" })}
                    strong
                    scale={scale}
                    courtLength={courtLength}
                  />
                );
              })()}
            {layers.actorProbs &&
              likelyActor !== null &&
              isValidPoint(frame[likelyActor]) &&
              (() => {
                const [x, y] = landscape(frame[likelyActor]);
                const above = y > 1500 - 140 * scale;
                return (
                  <CourtTag
                    x={x}
                    y={y + (above ? (likelyActor === openSlot && y >= 130 * scale ? -186 : -112) : 112) * scale}
                    text={`${Math.round((scene.actor_probs?.[likelyActor] ?? 0) * 100)}%`}
                    scale={scale}
                    courtLength={courtLength}
                  />
                );
              })()}

            {mode === "actual" && noFuture && !hideResult && (
              <CourtTag
                x={courtLength / 2}
                y={60}
                text={t("stage.oneFrame")}
                scale={scale}
                courtLength={courtLength}
              />
            )}
          </svg>
        )}
      </div>

      {/* Layers and the second view */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 text-sm max-lg:order-1 max-lg:flex-col max-lg:flex-nowrap max-lg:items-stretch max-lg:gap-2">
        <div className="rail lg:contents">
          {LAYERS.map(({ key, labelKey, hintKey }) => (
            <button
              key={key}
              type="button"
              aria-pressed={layers[key]}
              onClick={() => onToggleLayer(key)}
              className="pick px-2.5! lg:min-h-9!"
              title={t(hintKey)}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
        <select
          value={compareEnabled && compareMode !== mode ? compareMode : ""}
          onChange={(e) => {
            const picked = e.target.value as ViewMode | "";
            if (picked) onChangeCompareMode(picked);
            if (compareEnabled !== Boolean(picked)) onToggleCompare();
          }}
          className="field py-1! lg:ml-auto lg:min-h-9! lg:w-auto! lg:text-sm!"
          aria-label={t("stage.compareAria")}
        >
          <option value="">{t("stage.compareWith")}</option>
          {MODE_ORDER.filter((m) => m !== mode).map((m) => (
            <option key={m} value={m}>
              {modeLabel(t, m)}
            </option>
          ))}
        </select>
      </div>

      {/* Playback */}
      <div className="flex shrink-0 items-center gap-3 max-lg:flex-wrap max-lg:gap-y-1 short:gap-x-1">
        <button
          type="button"
          onClick={onTogglePlay}
          className="flex size-11 flex-none items-center justify-center rounded-full bg-action text-on-action"
          title={t("stage.shortcutSpace")}
          aria-label={playing ? t("stage.pause") : t("stage.play")}
        >
          {playing ? <Pause size={20} fill="currentColor" strokeWidth={0} /> : <Play size={20} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
        <div className="flex flex-none">
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(ANCHOR_TIMELINE_IDX)}
            className="flex h-11 w-9 max-lg:w-11 items-center justify-center text-muted hover:text-ink"
            title={t("stage.goToCall")}
            aria-label={t("stage.goToCall")}
          >
            <SkipBack size={18} />
          </button>
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(Math.max(0, timelineIdx - 1))}
            className="flex h-11 w-9 max-lg:w-11 items-center justify-center text-muted hover:text-ink"
            title={t("stage.shortcutLeft")}
            aria-label={t("stage.backStep")}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            onClick={() => onChangeTimelineIdx(Math.min(TOTAL_TIMELINE_STEPS - 1, timelineIdx + 1))}
            className="flex h-11 w-9 max-lg:w-11 items-center justify-center text-muted hover:text-ink"
            title={t("stage.shortcutRight")}
            aria-label={t("stage.forwardStep")}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="min-w-0 flex-1 max-lg:order-first max-lg:basis-[calc(100%-104px)]">
          <input
            type="range"
            min={0}
            max={TOTAL_TIMELINE_STEPS - 1}
            step={1}
            value={timelineIdx}
            onChange={(e) => onChangeTimelineIdx(Number(e.target.value))}
            className="studio-slider block w-full"
            aria-label={t("stage.timeAria")}
            aria-valuetext={sliderTimeText}
          />
          <div className="relative h-5 text-sm text-muted">
            <span className="absolute left-0 max-sm:hidden short:hidden lg:max-xl:hidden">{t("time.twoBefore")}</span>
            <span className="absolute left-[66.67%] -translate-x-1/2 whitespace-nowrap">{t("time.call")}</span>
            <span className="absolute right-0 max-sm:hidden short:hidden lg:max-xl:hidden">{t("time.oneAfter")}</span>
          </div>
        </div>
        <span className="min-w-[88px] flex-none text-right font-semibold whitespace-nowrap tabular-nums max-lg:order-first max-lg:min-w-20 max-lg:text-sm">
          {sliderTimeText}
        </span>
        <button type="button" onClick={onToggleSpeed} aria-pressed={speed === 0.5} className="pick flex-none max-lg:ml-auto short:px-2 short:text-sm">
          {t("stage.halfSpeed")}
        </button>
      </div>
    </main>
  );
};
