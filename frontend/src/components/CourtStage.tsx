import React, { useMemo } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  GitCompare,
  History,
  Pause,
  Play,
  Radar,
  SkipBack,
  Sparkles,
  Target,
  UserCheck,
} from "lucide-react";
import type {
  ActionKey,
  LayerToggles,
  SceneDetail,
  SpacingMetrics,
  ViewMode,
} from "../types/studio";
import {
  ACTION_COLOR,
  ACTION_IDX,
  ACTION_LABEL_KO,
  ANCHOR_TIMELINE_IDX,
  CENTER_CIRCLE_RADIUS,
  COURT_HALF_X,
  COURT_HALF_Y,
  COURT_LENGTH_M,
  COURT_WIDTH_M,
  HOOP_X_LEFT,
  HOOP_X_RIGHT,
  KEY_LENGTH,
  KEY_WIDTH,
  MODE_COLOR,
  MODE_SHORT_KO,
  RESTRICTED_RADIUS,
  THREE_PT_CORNER_Y,
  THREE_PT_RADIUS,
  TOTAL_TIMELINE_STEPS,
  argmax,
  computeNearestDefenderLinks,
  createCourtProjector,
  formatGameClock,
  formatTimeOffset,
  getFrameForMode,
  inferAttackingSide,
  isValidPoint,
  resolveLastKnownPositions,
  timelineIdxToFutureStep,
} from "../lib/spacing";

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
  compareMetrics: SpacingMetrics | null;
  fanMode: boolean;
  fanGuess: ActionKey | null;
  onFanGuess: (action: ActionKey) => void;
  fanRevealed: boolean;
  onFanReveal: () => void;
  onFanReset: () => void;
}

const VIEW_W = 860;
const VIEW_H = 472;

function buildThreePointPath(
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

function buildPolylinePoints(
  pts: ([number, number] | null | undefined)[],
  proj: ReturnType<typeof createCourtProjector>
): string {
  return pts
    .filter((p): p is [number, number] => isValidPoint(p))
    .map((p) => `${proj.toX(p[0]).toFixed(1)},${proj.toY(p[1]).toFixed(1)}`)
    .join(" ");
}

function buildSemiCirclePath(
  cxM: number,
  cyM: number,
  rM: number,
  facesRight: boolean,
  proj: ReturnType<typeof createCourtProjector>
): string {
  const x = proj.toX(cxM);
  const yTop = proj.toY(cyM + rM);
  const yBot = proj.toY(cyM - rM);
  const rx = rM * proj.scaleX;
  const ry = rM * proj.scaleY;
  const sweep = facesRight ? 1 : 0;
  return `M ${x} ${yTop} A ${rx} ${ry} 0 0 ${sweep} ${x} ${yBot}`;
}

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
  const proj = useMemo(() => createCourtProjector(VIEW_W, VIEW_H, 28, 22), []);

  const hideActualOutcome = fanMode && !fanRevealed;
  const effectiveRenderMode: ViewMode =
    hideActualOutcome && mode === "actual" ? "drive" : mode;
  const effectiveRenderIdx =
    hideActualOutcome && mode === "actual" && timelineIdx > ANCHOR_TIMELINE_IDX
      ? ANCHOR_TIMELINE_IDX
      : timelineIdx;

  // Derived court geometry
  const courtX = proj.toX(-COURT_HALF_X);
  const courtY = proj.toY(COURT_HALF_Y);
  const courtW = COURT_LENGTH_M * proj.scaleX;
  const courtH = COURT_WIDTH_M * proj.scaleY;
  const left3 = useMemo(() => buildThreePointPath(HOOP_X_LEFT, true, proj), [proj]);
  const right3 = useMemo(() => buildThreePointPath(HOOP_X_RIGHT, false, proj), [proj]);
  const leftRestricted = useMemo(
    () => buildSemiCirclePath(HOOP_X_LEFT, 0, RESTRICTED_RADIUS, true, proj),
    [proj]
  );
  const rightRestricted = useMemo(
    () => buildSemiCirclePath(HOOP_X_RIGHT, 0, RESTRICTED_RADIUS, false, proj),
    [proj]
  );
  const leftFTSemi = useMemo(
    () => buildSemiCirclePath(-COURT_HALF_X + KEY_LENGTH, 0, 1.8, true, proj),
    [proj]
  );
  const rightFTSemi = useMemo(
    () => buildSemiCirclePath(COURT_HALF_X - KEY_LENGTH, 0, 1.8, false, proj),
    [proj]
  );

  // Player positions for primary mode
  const resolvedPlayers = useMemo(() => {
    if (!scene) return [];
    const baseMode = hideActualOutcome && mode === "actual" ? "actual" : mode;
    return resolveLastKnownPositions(scene, baseMode, effectiveRenderIdx);
  }, [scene, mode, effectiveRenderIdx, hideActualOutcome]);

  // Frame for nearest defender links
  const activeFrame = useMemo(() => {
    if (!scene) return [];
    return getFrameForMode(
      scene,
      hideActualOutcome && mode === "actual" ? "actual" : mode,
      effectiveRenderIdx
    );
  }, [scene, mode, effectiveRenderIdx, hideActualOutcome]);

  // Compare frame for A/B overlay
  const showCompare = compareEnabled && compareMode !== mode && !(hideActualOutcome && compareMode === "actual");
  const compareFrame = useMemo(() => {
    if (!scene || !showCompare) return null;
    return getFrameForMode(scene, compareMode, Math.max(ANCHOR_TIMELINE_IDX, effectiveRenderIdx));
  }, [scene, showCompare, compareMode, effectiveRenderIdx]);

  const defenderLinks = useMemo(
    () => (layers.nearestDefender ? computeNearestDefenderLinks(activeFrame) : []),
    [layers.nearestDefender, activeFrame]
  );

  const predictedActorSlot = useMemo(
    () => argmax(scene?.actor_probs),
    [scene?.actor_probs]
  );

  const attackingSide = useMemo(
    () => (scene ? inferAttackingSide(scene) : "right"),
    [scene]
  );

  const futureStep = timelineIdxToFutureStep(effectiveRenderIdx);
  const occludedCount = currentMetrics.missing_count;

  const getFutureTrajectory = (m: ViewMode, slot: number): ([number, number] | null)[] => {
    if (!scene) return [];
    const anchor = scene.actual?.[0]?.[slot] ?? scene.history?.[ANCHOR_TIMELINE_IDX]?.[slot] ?? null;
    if (m === "actual") {
      if (hideActualOutcome) return [];
      const arr = [anchor];
      for (let s = 1; s < scene.actual.length; s++) {
        arr.push(scene.actual[s]?.[slot] ?? null);
      }
      return arr;
    }
    const aIdx = ACTION_IDX[m];
    const pathFrames = scene.paths?.[aIdx] ?? [];
    return [anchor, ...pathFrames.map((fr) => fr?.[slot] ?? null)];
  };

  const getHistoryTrajectory = (slot: number): ([number, number] | null)[] => {
    if (!scene?.history) return [];
    const end = Math.min(ANCHOR_TIMELINE_IDX, effectiveRenderIdx);
    const slice = scene.history.slice(0, end + 1);
    return slice.map((fr) => fr?.[slot] ?? null);
  };

  const renderModeList: { id: ViewMode; label: string; hotkey: string; disabled?: boolean }[] = [
    { id: "actual", label: "관측 (Actual)", hotkey: "1" },
    { id: "pass", label: "패스 (Pass)", hotkey: "2" },
    { id: "drive", label: "돌파 (Drive)", hotkey: "3" },
    { id: "shot", label: "슛 (Shot)", hotkey: "4" },
  ];

  const isActualFutureAvailable = (scene?.actual?.length ?? 0) > 1;
  const fanCorrect =
    fanRevealed && fanGuess !== null && scene?.action !== null && fanGuess === scene?.action;

  return (
    <main className="flex h-full min-h-0 flex-col bg-[#0D1014]">
      {/* Mode bar & A/B overlay control */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#252D38] bg-[#12171E] px-3 py-2">
        {/* Mode Tabs */}
        <div className="flex items-center gap-1 rounded-lg border border-[#252D38] bg-[#0D1014] p-0.5">
          {renderModeList.map((tab) => {
            const active = mode === tab.id;
            const c = MODE_COLOR[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeMode(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-all ${
                  active
                    ? "bg-[#212936] text-[#F1F3F5] shadow-xs"
                    : "text-[#8A95A5] hover:text-[#CBD5E1]"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: tab.id === "actual" && hideActualOutcome ? "#64748B" : c,
                  }}
                />
                <span>{tab.label}</span>
                <kbd className="hidden rounded border border-[#2E3847] px-1 font-mono-num text-[9px] text-[#687385] sm:inline">
                  {tab.hotkey}
                </kbd>
              </button>
            );
          })}
        </div>

        {/* A/B Overlay Toggle */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleCompare}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              compareEnabled
                ? "border-[#4CE0CE] bg-[#4CE0CE]/15 text-[#4CE0CE]"
                : "border-[#252D38] bg-[#151A21] text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
            }`}
            title="두 가지 행동 경로를 코트 위에 동시에 겹쳐 차이 벡터 비교"
          >
            <GitCompare className="h-3.5 w-3.5" />
            <span>A/B 오버레이</span>
          </button>

          {compareEnabled && (
            <select
              value={compareMode}
              onChange={(e) => onChangeCompareMode(e.target.value as ViewMode)}
              className="rounded-lg border border-[#4CE0CE]/50 bg-[#0F141B] px-2 py-1 text-[11px] font-medium text-[#4CE0CE] focus:outline-none"
              aria-label="비교 모드 B 선택"
            >
              {renderModeList
                .filter((m) => m.id !== mode)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    비교 B: {m.label}
                  </option>
                ))}
            </select>
          )}
        </div>
      </div>

      {/* Data-type Legend & Scene Meta Banner */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1E2530] bg-[#0F141A] px-3 py-1.5 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-3 text-[#9AA5B4]">
          <span className="inline-flex items-center gap-1.5">
            <svg width="18" height="4" className="shrink-0">
              <line x1="0" y1="2" x2="18" y2="2" stroke="#F1F3F5" strokeWidth="2.2" />
            </svg>
            <span className="font-medium text-[#E2E8F0]">관측 Actual</span>
            <span className="text-[#687385]">(실선)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="18" height="4" className="shrink-0">
              <line
                x1="0"
                y1="2"
                x2="18"
                y2="2"
                stroke="#FF9225"
                strokeWidth="2.2"
                strokeDasharray="4 2.5"
              />
            </svg>
            <span className="font-medium text-[#FFB366]">가정 경로 B_rel512</span>
            <span className="text-[#687385]">(점선)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-dashed border-[#F59E0B] bg-[#F59E0B]/20 text-center text-[7px] font-bold leading-[8px] text-[#F59E0B]">
              ?
            </span>
            <span className="text-[#CBD5E1]">관측 공백</span>
            {occludedCount > 0 && (
              <span className="font-mono-num rounded bg-[#F59E0B]/15 px-1 text-[9.5px] font-semibold text-[#F59E0B]">
                {occludedCount}명 미검출
              </span>
            )}
          </span>
          <span className="hidden items-center gap-1.5 text-[#8A95A5] xl:inline-flex">
            <span className="h-2 w-2 rounded-full bg-[#FF9225]" /> 공격 #1–#5
            <span className="ml-1 h-2 w-2 rounded-full bg-[#4CE0CE]" /> 수비 #1–#5
          </span>
        </div>

        {scene && (
          <div className="flex items-center gap-2 font-mono-num text-[10.5px] text-[#8A95A5]">
            <span>
              Q{scene.meta.period ?? "?"} · {formatGameClock(scene.meta.game_clock)}
            </span>
            {scene.meta.shot_clock != null && (
              <span className="rounded bg-[#1B222C] px-1.5 py-0.5 text-[#FF9225]">
                SC {scene.meta.shot_clock.toFixed(1)}s
              </span>
            )}
            {scene.meta.has_screen && (
              <span className="rounded border border-[#FF9225]/40 bg-[#FF9225]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFB366]">
                스크린
              </span>
            )}
            {!hideActualOutcome && scene.meta.outcome && (
              <span className="rounded border border-[#2C3645] bg-[#151A21] px-1.5 py-0.5 text-[10px] text-[#CBD5E1]">
                {scene.meta.outcome}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Fan Mode Interactive Prediction Bar */}
      {fanMode && scene && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#FF9225]/35 bg-[#FF9225]/10 px-3 py-2 text-[11.5px]">
          {!fanRevealed ? (
            <>
              <div className="flex items-center gap-2 text-[#FFD6A8]">
                <Eye className="h-4 w-4 text-[#FF9225]" />
                <span className="font-semibold">팬 모드 (결과 가림):</span>
                <span className="text-[#E2E8F0]">
                  0.2초 뒤 실제 공격 선택을 먼저 예측해 보세요.
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {(["pass", "drive", "shot"] as ActionKey[]).map((a) => {
                  const selected = fanGuess === a;
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => onFanGuess(a)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-all ${
                        selected
                          ? "border-white text-[#0D1014] shadow-xs"
                          : "border-[#3B475A] bg-[#151A21] text-[#CBD5E1] hover:border-white/50"
                      }`}
                      style={selected ? { backgroundColor: ACTION_COLOR[a] } : undefined}
                    >
                      {ACTION_LABEL_KO[a]}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={onFanReveal}
                  disabled={!fanGuess}
                  className="ml-1 rounded-md bg-[#F1F3F5] px-3 py-1 text-[11px] font-semibold text-[#0D1014] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  실제 결과 공개
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[10.5px] font-bold ${
                    fanCorrect
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-[#EF4444]/20 text-[#FCA5A5]"
                  }`}
                >
                  {fanCorrect ? "예측 적중!" : "예측 불일치"}
                </span>
                <span className="text-[#E2E8F0]">
                  내 예측:{" "}
                  <strong style={{ color: fanGuess ? ACTION_COLOR[fanGuess] : "#fff" }}>
                    {fanGuess ? ACTION_LABEL_KO[fanGuess] : "—"}
                  </strong>
                  {" · "}실제 선택:{" "}
                  <strong
                    style={{ color: scene.action ? ACTION_COLOR[scene.action] : "#fff" }}
                  >
                    {scene.action ? ACTION_LABEL_KO[scene.action] : "미분류"}
                  </strong>
                  {scene.meta.outcome && (
                    <span className="ml-1.5 text-[#9AA5B4]">({scene.meta.outcome})</span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onFanReset}
                className="rounded border border-[#FF9225]/40 px-2.5 py-0.5 text-[11px] font-medium text-[#FFD6A8] hover:bg-[#FF9225]/15"
              >
                다시 가리기
              </button>
            </>
          )}
        </div>
      )}

      {/* Main Court Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2.5">
        {loading && !scene && (
          <div className="text-[13px] text-[#8A95A5]">코트 데이터를 불러오는 중...</div>
        )}
        {!loading && !scene && (
          <div className="flex flex-col items-center gap-2 text-center text-[#8A95A5]">
            <AlertCircle className="h-6 w-6 text-[#4B5668]" />
            <div className="text-[13px]">좌측 탐색기에서 공격권 장면을 선택하세요.</div>
          </div>
        )}

        {scene && (
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="max-h-full w-full max-w-[1120px] select-none rounded-xl border border-[#252D38] bg-[#0B0E12] shadow-[0_12px_40px_rgba(0,0,0,0.55)]"
          >
            <defs>
              {/* Dark Broadcast Hardwood Plank Pattern */}
              <pattern
                id="hardwood-planks"
                width="48"
                height="24"
                patternUnits="userSpaceOnUse"
              >
                <rect width="48" height="24" fill="#181C22" />
                <rect x="0" y="0" width="48" height="6" fill="#1A1F26" />
                <rect x="0" y="6" width="48" height="6" fill="#171C22" />
                <rect x="0" y="12" width="48" height="6" fill="#1B2028" />
                <rect x="0" y="18" width="48" height="6" fill="#161A20" />
                <line x1="0" y1="6" x2="48" y2="6" stroke="#222933" strokeWidth="0.6" />
                <line x1="0" y1="12" x2="48" y2="12" stroke="#222933" strokeWidth="0.6" />
                <line x1="0" y1="18" x2="48" y2="18" stroke="#222933" strokeWidth="0.6" />
                <line x1="0" y1="24" x2="48" y2="24" stroke="#222933" strokeWidth="0.6" />
                <line x1="16" y1="0" x2="16" y2="6" stroke="#212832" strokeWidth="0.5" />
                <line x1="34" y1="6" x2="34" y2="12" stroke="#212832" strokeWidth="0.5" />
                <line x1="10" y1="12" x2="10" y2="18" stroke="#212832" strokeWidth="0.5" />
                <line x1="28" y1="18" x2="28" y2="24" stroke="#212832" strokeWidth="0.5" />
              </pattern>

              <radialGradient id="court-vignette" cx="50%" cy="50%" r="65%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.03" />
                <stop offset="100%" stopColor="#000000" stopOpacity="0.32" />
              </radialGradient>

              <filter id="glow-offense" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              <filter id="glow-open" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Outer Broadcast Floor Apron */}
            <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="#0B0E12" />

            {/* Hardwood Surface */}
            <rect
              x={courtX}
              y={courtY}
              width={courtW}
              height={courtH}
              fill="url(#hardwood-planks)"
            />

            {/* Attacking half subtle tint */}
            <rect
              x={attackingSide === "left" ? courtX : proj.toX(0)}
              y={courtY}
              width={courtW / 2}
              height={courtH}
              fill="#FF9225"
              fillOpacity={0.028}
            />

            {/* Court Paint Areas */}
            <rect
              x={proj.toX(-COURT_HALF_X)}
              y={proj.toY(KEY_WIDTH / 2)}
              width={KEY_LENGTH * proj.scaleX}
              height={KEY_WIDTH * proj.scaleY}
              fill="#1E2836"
              fillOpacity={attackingSide === "left" ? 0.72 : 0.45}
              stroke="#475569"
              strokeWidth={1.3}
            />
            <rect
              x={proj.toX(COURT_HALF_X - KEY_LENGTH)}
              y={proj.toY(KEY_WIDTH / 2)}
              width={KEY_LENGTH * proj.scaleX}
              height={KEY_WIDTH * proj.scaleY}
              fill="#1E2836"
              fillOpacity={attackingSide === "right" ? 0.72 : 0.45}
              stroke="#475569"
              strokeWidth={1.3}
            />

            {/* Subtle vignette over court */}
            <rect
              x={courtX}
              y={courtY}
              width={courtW}
              height={courtH}
              fill="url(#court-vignette)"
              pointerEvents="none"
            />

            {/* Outer boundary & half-court line */}
            <rect
              x={courtX}
              y={courtY}
              width={courtW}
              height={courtH}
              fill="none"
              stroke="#64748B"
              strokeWidth={1.6}
            />
            <line
              x1={proj.toX(0)}
              y1={proj.toY(COURT_HALF_Y)}
              x2={proj.toX(0)}
              y2={proj.toY(-COURT_HALF_Y)}
              stroke="#526074"
              strokeWidth={1.3}
            />

            {/* Center circle & brand dot */}
            <ellipse
              cx={proj.toX(0)}
              cy={proj.toY(0)}
              rx={CENTER_CIRCLE_RADIUS * proj.scaleX}
              ry={CENTER_CIRCLE_RADIUS * proj.scaleY}
              fill="#161C24"
              fillOpacity={0.65}
              stroke="#526074"
              strokeWidth={1.3}
            />
            <circle cx={proj.toX(0)} cy={proj.toY(0)} r={3.2} fill="#FF9225" fillOpacity={0.45} />

            {/* Free-throw semicircles */}
            <path d={leftFTSemi} fill="none" stroke="#526074" strokeWidth={1.2} />
            <path d={rightFTSemi} fill="none" stroke="#526074" strokeWidth={1.2} />

            {/* Restricted arcs */}
            <path d={leftRestricted} fill="none" stroke="#64748B" strokeWidth={1.1} />
            <path d={rightRestricted} fill="none" stroke="#64748B" strokeWidth={1.1} />

            {/* 3-Point Arcs */}
            <path d={left3} fill="none" stroke="#64748B" strokeWidth={1.4} />
            <path d={right3} fill="none" stroke="#64748B" strokeWidth={1.4} />

            {/* Backboards & Rims */}
            <line
              x1={proj.toX(-COURT_HALF_X + 1.2)}
              y1={proj.toY(0.9)}
              x2={proj.toX(-COURT_HALF_X + 1.2)}
              y2={proj.toY(-0.9)}
              stroke="#CBD5E1"
              strokeWidth={2.2}
            />
            <circle
              cx={proj.toX(HOOP_X_LEFT)}
              cy={proj.toY(0)}
              r={0.23 * proj.scaleX}
              fill="none"
              stroke="#FF9225"
              strokeWidth={2}
            />

            <line
              x1={proj.toX(COURT_HALF_X - 1.2)}
              y1={proj.toY(0.9)}
              x2={proj.toX(COURT_HALF_X - 1.2)}
              y2={proj.toY(-0.9)}
              stroke="#CBD5E1"
              strokeWidth={2.2}
            />
            <circle
              cx={proj.toX(HOOP_X_RIGHT)}
              cy={proj.toY(0)}
              r={0.23 * proj.scaleX}
              fill="none"
              stroke="#FF9225"
              strokeWidth={2}
            />

            {/* Coordinate micro labels */}
            <text
              x={courtX + 6}
              y={courtY + courtH + 14}
              fill="#4B5668"
              fontSize="9.5"
              fontFamily="ui-monospace, monospace"
            >
              -14m
            </text>
            <text
              x={proj.toX(0)}
              y={courtY + courtH + 14}
              fill="#4B5668"
              fontSize="9.5"
              textAnchor="middle"
              fontFamily="ui-monospace, monospace"
            >
              0m (FIBA 28×15m)
            </text>
            <text
              x={courtX + courtW - 6}
              y={courtY + courtH + 14}
              fill="#4B5668"
              fontSize="9.5"
              textAnchor="end"
              fontFamily="ui-monospace, monospace"
            >
              +14m
            </text>

            {/* Layer 1: Multi-mode uncertainty fan (all_mode_paths) */}
            {layers.multiMode &&
              effectiveRenderMode !== "actual" &&
              scene.all_mode_paths && (
                <g opacity={0.9}>
                  {(() => {
                    const aIdx = ACTION_IDX[effectiveRenderMode];
                    const modePaths = scene.all_mode_paths?.[aIdx] ?? [];
                    const weights = scene.mode_weights?.[aIdx] ?? [0.25, 0.25, 0.25, 0.25];
                    return modePaths.map((singleModeFrames, kIdx) => {
                      const w = weights[kIdx] ?? 0.2;
                      const opacity = Math.max(0.1, Math.min(0.42, w * 0.58));
                      return Array.from({ length: 10 }, (_, slot) => {
                        const anchor = scene.actual?.[0]?.[slot] ?? null;
                        const pts = [anchor, ...singleModeFrames.map((f) => f?.[slot] ?? null)];
                        const d = buildPolylinePoints(pts, proj);
                        if (!d) return null;
                        return (
                          <polyline
                            key={`mm-${kIdx}-${slot}`}
                            points={d}
                            fill="none"
                            stroke={slot < 5 ? ACTION_COLOR[effectiveRenderMode] : "#4CE0CE"}
                            strokeWidth={1.1 + w * 1.4}
                            strokeOpacity={opacity}
                            strokeDasharray="2 3"
                          />
                        );
                      });
                    });
                  })()}
                </g>
              )}

            {/* Layer 2: 2s History trajectories (-2.0s .. 0.0s) */}
            {layers.history && scene.history && (
              <g>
                {Array.from({ length: 10 }, (_, slot) => {
                  const pts = getHistoryTrajectory(slot);
                  const d = buildPolylinePoints(pts, proj);
                  if (!d) return null;
                  return (
                    <polyline
                      key={`hist-${slot}`}
                      points={d}
                      fill="none"
                      stroke={slot < 5 ? "#FF9225" : "#4CE0CE"}
                      strokeWidth={1.4}
                      strokeOpacity={0.32}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}
              </g>
            )}

            {/* Layer 3: Future Trajectories (Primary Mode A) */}
            <g>
              {Array.from({ length: 10 }, (_, slot) => {
                const isOff = slot < 5;
                const renderModeForPath = hideActualOutcome && mode === "actual" ? "drive" : mode;
                const pts = getFutureTrajectory(renderModeForPath, slot);
                const d = buildPolylinePoints(pts, proj);
                if (!d) return null;
                const isHyp = renderModeForPath !== "actual";
                const strokeColor =
                  isHyp && isOff
                    ? ACTION_COLOR[renderModeForPath]
                    : isOff
                      ? "#F1F3F5"
                      : "#4CE0CE";
                const lastPt = pts.filter((p): p is [number, number] => isValidPoint(p)).at(-1);

                return (
                  <g key={`path-a-${slot}`}>
                    <polyline
                      points={d}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={isOff ? 2.4 : 1.9}
                      strokeOpacity={isOff ? 0.9 : 0.72}
                      strokeDasharray={isHyp ? "6 3.5" : undefined}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {lastPt && (
                      <circle
                        cx={proj.toX(lastPt[0])}
                        cy={proj.toY(lastPt[1])}
                        r={isOff ? 2.8 : 2.2}
                        fill={strokeColor}
                        fillOpacity={0.75}
                      />
                    )}
                  </g>
                );
              })}
            </g>

            {/* Layer 4: A/B Overlay Compare Mode B Trajectories & Difference Vectors */}
            {showCompare && (
              <g>
                {Array.from({ length: 10 }, (_, slot) => {
                  const isOff = slot < 5;
                  const ptsB = getFutureTrajectory(compareMode, slot);
                  const dB = buildPolylinePoints(ptsB, proj);
                  const isHypB = compareMode !== "actual";
                  const colorB =
                    isHypB && isOff
                      ? ACTION_COLOR[compareMode]
                      : isOff
                        ? "#FFFFFF"
                        : "#2DD4BF";

                  const ptA = activeFrame[slot];
                  const ptB = compareFrame?.[slot] ?? null;

                  return (
                    <g key={`path-b-${slot}`}>
                      {dB && (
                        <polyline
                          points={dB}
                          fill="none"
                          stroke={colorB}
                          strokeWidth={isOff ? 2 : 1.5}
                          strokeOpacity={0.62}
                          strokeDasharray={isHypB ? "3 3" : undefined}
                          strokeLinecap="round"
                        />
                      )}
                      {/* Displacement vector between A and B at current step */}
                      {isValidPoint(ptA) && isValidPoint(ptB) && Math.hypot(ptB[0] - ptA[0], ptB[1] - ptA[1]) > 0.12 && (
                        <line
                          x1={proj.toX(ptA[0])}
                          y1={proj.toY(ptA[1])}
                          x2={proj.toX(ptB[0])}
                          y2={proj.toY(ptB[1])}
                          stroke="#FBBF24"
                          strokeWidth={1.3}
                          strokeOpacity={0.78}
                          strokeDasharray="2 2"
                        />
                      )}
                      {/* Ghost dot at Mode B current position */}
                      {isValidPoint(ptB) && (
                        <circle
                          cx={proj.toX(ptB[0])}
                          cy={proj.toY(ptB[1])}
                          r={isOff ? 6.5 : 5.5}
                          fill={colorB}
                          fillOpacity={0.18}
                          stroke={colorB}
                          strokeWidth={1.6}
                          strokeDasharray={isHypB ? "2.5 1.5" : undefined}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Layer 5: Nearest Defender Distance Links */}
            {layers.nearestDefender && (
              <g>
                {defenderLinks.map((lnk) => {
                  const isMostOpen = lnk.offSlot === currentMetrics.most_open_slot;
                  const x1 = proj.toX(lnk.from[0]);
                  const y1 = proj.toY(lnk.from[1]);
                  const x2 = proj.toX(lnk.to[0]);
                  const y2 = proj.toY(lnk.to[1]);
                  const mx = (x1 + x2) / 2;
                  const my = (y1 + y2) / 2;
                  const lineColor = isMostOpen
                    ? "#34D399"
                    : lnk.dist < 1.5
                      ? "#EF4444"
                      : lnk.dist < 3.0
                        ? "#F59E0B"
                        : "#4CE0CE";

                  return (
                    <g key={`nd-${lnk.offSlot}`}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={lineColor}
                        strokeWidth={isMostOpen ? 2 : 1.15}
                        strokeOpacity={isMostOpen ? 0.92 : 0.45}
                        strokeDasharray="3 3"
                      />
                      {(isMostOpen || lnk.dist >= 1.0) && (
                        <g>
                          <rect
                            x={mx - 15}
                            y={my - 7}
                            width={30}
                            height={14}
                            rx={3}
                            fill="#0D1014"
                            fillOpacity={0.86}
                            stroke={lineColor}
                            strokeWidth={isMostOpen ? 1 : 0.5}
                            strokeOpacity={isMostOpen ? 0.9 : 0.4}
                          />
                          <text
                            x={mx}
                            y={my + 3}
                            fill={lineColor}
                            fontSize="8.5"
                            fontWeight={isMostOpen ? "700" : "500"}
                            textAnchor="middle"
                            fontFamily="ui-monospace, monospace"
                          >
                            {lnk.dist.toFixed(1)}m
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Layer 6: Anchor reference marker for offense & defense players */}
            {resolvedPlayers.map((entry, slot) => {
              if (!entry.pos) return null;
              const isOff = slot < 5;
              const cx = proj.toX(entry.pos[0]);
              const cy = proj.toY(entry.pos[1]);
              const label = isOff ? `${slot + 1}` : `${slot - 4}`;
              const isMostOpen = isOff && layers.mostOpen && slot === currentMetrics.most_open_slot;
              const actorProb = isOff ? (scene.actor_probs?.[slot] ?? 0) : 0;
              const isPredActor = isOff && layers.actorProbs && slot === predictedActorSlot;
              const isActualActor =
                isOff && !hideActualOutcome && scene.actual_actor_slot === slot;

              // Occluded player rendering
              if (entry.occluded) {
                return (
                  <g key={`p-${slot}`}>
                    <title>
                      {isOff ? `공격 #${label}` : `수비 #${label}`} · 관측 공백 (Occluded)
                    </title>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={13}
                      fill="#F59E0B"
                      fillOpacity={0.14}
                      stroke="#F59E0B"
                      strokeWidth={1.8}
                      strokeDasharray="3.5 2.5"
                    />
                    <text
                      x={cx}
                      y={cy + 4}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="#FCD34D"
                      fontFamily="ui-monospace, monospace"
                    >
                      ?
                    </text>
                    <text
                      x={cx}
                      y={cy - 17}
                      textAnchor="middle"
                      fontSize="8.5"
                      fontWeight="600"
                      fill="#F59E0B"
                    >
                      미검출
                    </text>
                  </g>
                );
              }

              return (
                <g key={`p-${slot}`}>
                  {/* Most open attacker glowing halo */}
                  {isMostOpen && (
                    <>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={21}
                        fill="#34D399"
                        fillOpacity={0.12}
                        stroke="#34D399"
                        strokeWidth={1.6}
                        strokeDasharray="4 2"
                        filter="url(#glow-open)"
                      />
                      <rect
                        x={cx - 26}
                        y={cy - 34}
                        width={52}
                        height={13}
                        rx={3}
                        fill="#064E3B"
                        stroke="#34D399"
                        strokeWidth={0.8}
                      />
                      <text
                        x={cx}
                        y={cy - 24.5}
                        textAnchor="middle"
                        fontSize="8"
                        fontWeight="700"
                        fill="#6EE7B7"
                      >
                        최대 여유 {currentMetrics.max_openness_m?.toFixed(1)}m
                      </text>
                    </>
                  )}

                  {/* Actor probability ring */}
                  {isOff && layers.actorProbs && actorProb >= 0.08 && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={14 + actorProb * 6}
                      fill="none"
                      stroke={isPredActor ? "#FBBF24" : "#FF9225"}
                      strokeWidth={isPredActor ? 2.2 : 1.1}
                      strokeOpacity={isPredActor ? 0.95 : Math.min(0.65, actorProb * 0.9)}
                      strokeDasharray={isPredActor ? undefined : "2 2"}
                    />
                  )}

                  {/* Actual Actor badge */}
                  {isActualActor && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={15.5}
                      fill="none"
                      stroke="#FFFFFF"
                      strokeWidth={1.8}
                    />
                  )}

                  {/* Player Marker */}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isOff ? 11.2 : 10.2}
                    fill={isOff ? "#FF9225" : "#12292B"}
                    stroke={isOff ? "#FFF4E5" : "#4CE0CE"}
                    strokeWidth={isOff ? 1.8 : 2}
                    filter={isOff ? "url(#glow-offense)" : undefined}
                  />
                  <text
                    x={cx}
                    y={cy + 3.8}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight="800"
                    fill={isOff ? "#0D1014" : "#7DF2E4"}
                    fontFamily="ui-monospace, monospace"
                  >
                    {label}
                  </text>

                  {/* Predicted actor % chip */}
                  {isPredActor && (
                    <g>
                      <rect
                        x={cx - 17}
                        y={cy + 14}
                        width={34}
                        height={11.5}
                        rx={3}
                        fill="#451A03"
                        stroke="#FBBF24"
                        strokeWidth={0.7}
                      />
                      <text
                        x={cx}
                        y={cy + 22.5}
                        textAnchor="middle"
                        fontSize="7.5"
                        fontWeight="700"
                        fill="#FDE68A"
                        fontFamily="ui-monospace, monospace"
                      >
                        주체 {(actorProb * 100).toFixed(0)}%
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Frame Status Watermark inside SVG */}
            <g>
              <rect
                x={courtX + 8}
                y={courtY + 8}
                width={showCompare ? 228 : 148}
                height={22}
                rx={5}
                fill="#0D1014"
                fillOpacity={0.82}
                stroke="#2C3645"
                strokeWidth={0.9}
              />
              <circle
                cx={courtX + 19}
                cy={courtY + 19}
                r={3.5}
                fill={
                  hideActualOutcome && mode === "actual"
                    ? "#64748B"
                    : MODE_COLOR[mode]
                }
              />
              <text
                x={courtX + 27}
                y={courtY + 22.5}
                fill="#E2E8F0"
                fontSize="10"
                fontWeight="600"
                fontFamily="ui-monospace, monospace"
              >
                {showCompare
                  ? `A:${MODE_SHORT_KO[mode]} vs B:${MODE_SHORT_KO[compareMode]} · ${formatTimeOffset(effectiveRenderIdx)}`
                  : `${MODE_SHORT_KO[mode]} · ${formatTimeOffset(effectiveRenderIdx)}`}
              </text>
            </g>

            {mode === "actual" && !isActualFutureAvailable && !hideActualOutcome && (
              <g>
                <rect
                  x={courtX + courtW - 196}
                  y={courtY + 8}
                  width={188}
                  height={22}
                  rx={5}
                  fill="#451A03"
                  fillOpacity={0.85}
                  stroke="#F59E0B"
                  strokeWidth={0.8}
                />
                <text
                  x={courtX + courtW - 102}
                  y={courtY + 22.5}
                  textAnchor="middle"
                  fill="#FCD34D"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  단일 앵커 프레임 (미래 실측 없음)
                </text>
              </g>
            )}
          </svg>
        )}
      </div>

      {/* Bottom Layer Toggles & Playback Timeline */}
      <div className="shrink-0 space-y-2 border-t border-[#252D38] bg-[#12171E] px-3.5 py-2.5">
        {/* Visual Layer Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-[#687385]">
            레이어
          </span>
          {(
            [
              { key: "history", label: "2초 과거 이력", icon: History },
              { key: "multiMode", label: "4-모드 불확실성 팬", icon: Radar },
              { key: "actorProbs", label: "공격 주체 예측 링", icon: UserCheck },
              { key: "nearestDefender", label: "최근접 수비 거리선", icon: Target },
              { key: "mostOpen", label: "최대 여유 하이라이트", icon: Sparkles },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const on = layers[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => onToggleLayer(key)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                  on
                    ? "border-[#4CE0CE]/50 bg-[#4CE0CE]/12 text-[#7DF2E4]"
                    : "border-[#252D38] bg-[#0F141B] text-[#7D889A] hover:border-[#344052] hover:text-[#CBD5E1]"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Playback Controls + Timeline Slider */}
        <div className="flex items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeTimelineIdx(ANCHOR_TIMELINE_IDX)}
              className="rounded-md border border-[#252D38] bg-[#151A21] p-1.5 text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
              title="기준 프레임(0.0s)으로 이동"
              aria-label="기준 프레임"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeTimelineIdx(Math.max(0, timelineIdx - 1))}
              className="rounded-md border border-[#252D38] bg-[#151A21] p-1.5 text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
              title="이전 프레임 -0.2s (←)"
              aria-label="이전 프레임"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#FF9225] text-[#0D1014] shadow-sm transition-colors hover:bg-[#FFA246]"
              title="재생/일시정지 (Space)"
              aria-label={playing ? "일시정지" : "재생"}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeTimelineIdx(Math.min(TOTAL_TIMELINE_STEPS - 1, timelineIdx + 1))
              }
              className="rounded-md border border-[#252D38] bg-[#151A21] p-1.5 text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
              title="다음 프레임 +0.2s (→)"
              aria-label="다음 프레임"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleSpeed}
              className="ml-0.5 rounded-md border border-[#252D38] bg-[#151A21] px-2 py-1.5 font-mono-num text-[11px] font-semibold text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
              title="재생 속도 전환"
            >
              {speed}×
            </button>
          </div>

          {/* Slider */}
          <div className="flex min-w-0 flex-1 flex-col">
            <input
              type="range"
              min={0}
              max={TOTAL_TIMELINE_STEPS - 1}
              step={1}
              value={timelineIdx}
              onChange={(e) => onChangeTimelineIdx(Number(e.target.value))}
              className="studio-slider w-full"
              aria-label="타임라인 슬라이더"
            />
            <div className="mt-0.5 flex items-center justify-between font-mono-num text-[9.5px] text-[#687385]">
              <span>-2.0s</span>
              <span>-1.0s</span>
              <span className="font-semibold text-[#FF9225]">0.0s 기준</span>
              <span>+0.6s</span>
              <span>+1.0s</span>
            </div>
          </div>

          {/* Current timestamp pill */}
          <div className="shrink-0 rounded-md border border-[#252D38] bg-[#0D1014] px-2.5 py-1 text-right font-mono-num">
            <div className="text-[11.5px] font-semibold text-[#F1F3F5]">
              {formatTimeOffset(timelineIdx)}
            </div>
            <div className="text-[9.5px] text-[#687385]">
              {timelineIdx < ANCHOR_TIMELINE_IDX
                ? `과거 ${timelineIdx}/10`
                : `스텝 ${futureStep}/5`}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};
