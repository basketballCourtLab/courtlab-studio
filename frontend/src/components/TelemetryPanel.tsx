import React, { useMemo, useState } from "react";
import {
  BookmarkPlus,
  Compass,
  Download,
  ExternalLink,
  Info,
  Save,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type {
  ActionKey,
  ReviewRecord,
  SceneDetail,
  SimilarMatch,
  SpacingMetrics,
  ViewMode,
} from "../types/studio";
import {
  ACTION_COLOR,
  ACTION_LABEL_KO,
  COURT_HALF_X,
  COURT_HALF_Y,
  COURT_LENGTH_M,
  COURT_WIDTH_M,
  DEFAULT_DEMO_QUESTION,
  MODE_COLOR,
  MODE_SHORT_KO,
  createCourtProjector,
  deltaValue,
  formatDelta,
  formatMeters,
  formatPct,
  isValidPoint,
} from "../lib/spacing";

interface TelemetryPanelProps {
  scene: SceneDetail | null;
  mode: ViewMode;
  compareMode: ViewMode;
  onChangeMode: (m: ViewMode) => void;
  onChangeCompareMode: (m: ViewMode) => void;
  compareEnabled: boolean;
  step: number;
  currentMetrics: SpacingMetrics;
  actualMetrics: SpacingMetrics | null;
  compareMetrics: SpacingMetrics | null;
  similarMatches: SimilarMatch[];
  similarLoading: boolean;
  onOpenSimilarScene: (sceneId: string) => void;
  fanMode: boolean;
  fanRevealed: boolean;
  elapsedSec: number;
  onSaveReview: (payload: {
    mode: ViewMode;
    compare_mode: ViewMode;
    question: string;
    note: string;
  }) => Promise<void>;
  onExportReviews: () => void;
  recentReviews: ReviewRecord[];
  onOpenReviewDrawer: () => void;
}

const MiniSetupSvg: React.FC<{ scene: SceneDetail }> = ({ scene }) => {
  const w = 88;
  const h = 48;
  const proj = useMemo(() => createCourtProjector(w, h, 3, 3), []);
  const frame = scene.actual?.[0] ?? [];
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-12 w-[88px] shrink-0 rounded border border-[#252D38] bg-[#131922]"
    >
      <rect
        x={proj.toX(-COURT_HALF_X)}
        y={proj.toY(COURT_HALF_Y)}
        width={COURT_LENGTH_M * proj.scaleX}
        height={COURT_WIDTH_M * proj.scaleY}
        fill="#171E28"
        stroke="#2C3645"
        strokeWidth={0.8}
      />
      <line
        x1={proj.toX(0)}
        y1={proj.toY(COURT_HALF_Y)}
        x2={proj.toX(0)}
        y2={proj.toY(-COURT_HALF_Y)}
        stroke="#252D38"
        strokeWidth={0.7}
      />
      {frame.map((pt, slot) => {
        if (!isValidPoint(pt)) return null;
        return (
          <circle
            key={slot}
            cx={proj.toX(pt[0])}
            cy={proj.toY(pt[1])}
            r={slot < 5 ? 2.1 : 1.9}
            fill={slot < 5 ? "#FF9225" : "#4CE0CE"}
          />
        );
      })}
    </svg>
  );
};

export const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  scene,
  mode,
  compareMode,
  onChangeMode,
  onChangeCompareMode,
  compareEnabled,
  step,
  currentMetrics,
  actualMetrics,
  compareMetrics,
  similarMatches,
  similarLoading,
  onOpenSimilarScene,
  fanMode,
  fanRevealed,
  onSaveReview,
  onExportReviews,
  recentReviews,
  onOpenReviewDrawer,
}) => {
  const [question, setQuestion] = useState(DEFAULT_DEMO_QUESTION);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const hideOutcome = fanMode && !fanRevealed;
  const showDeltaVsActual = mode !== "actual" && actualMetrics !== null && !hideOutcome;
  const showDeltaVsCompare = compareEnabled && compareMetrics !== null;

  const refMetrics = showDeltaVsCompare ? compareMetrics : showDeltaVsActual ? actualMetrics : null;
  const refLabel = showDeltaVsCompare ? `vs ${MODE_SHORT_KO[compareMode]}` : "vs 관측";

  const deltaAttackWidth = refMetrics
    ? deltaValue(currentMetrics.attack_width_m, refMetrics.attack_width_m)
    : null;
  const deltaDefenseWidth = refMetrics
    ? deltaValue(currentMetrics.defense_width_m, refMetrics.defense_width_m)
    : null;
  const deltaMaxOpen = refMetrics
    ? deltaValue(currentMetrics.max_openness_m, refMetrics.max_openness_m)
    : null;

  const handleSave = async () => {
    if (!scene) return;
    setSaving(true);
    try {
      await onSaveReview({
        mode,
        compare_mode: compareMode,
        question: question.trim() || DEFAULT_DEMO_QUESTION,
        note: note.trim(),
      });
      setNote("");
    } finally {
      setSaving(false);
    }
  };

  const renderDeltaBadge = (val: number | null) => {
    if (val === null) return null;
    const pos = val > 0.02;
    const neg = val < -0.02;
    return (
      <span
        className={`font-mono-num rounded px-1 py-0.5 text-[9.5px] font-semibold ${
          pos
            ? "bg-emerald-500/15 text-emerald-400"
            : neg
              ? "bg-[#EF4444]/15 text-[#F87171]"
              : "bg-[#252D38] text-[#9AA5B4]"
        }`}
      >
        {formatDelta(val, 2)}
      </span>
    );
  };

  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-[#252D38] bg-[#13181F]">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* 1. Spacing Telemetry Card */}
        <section className="rounded-xl border border-[#252D38] bg-[#151A21] p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
              실시간 공간 지표
            </h3>
            <span className="font-mono-num rounded bg-[#0F141B] px-1.5 py-0.5 text-[10px] text-[#8A95A5]">
              {MODE_SHORT_KO[mode]} · +{((step ?? 0) * 0.2).toFixed(1)}s
              {refMetrics ? ` (${refLabel})` : ""}
            </span>
          </div>

          {/* 3 Hero KPI Tiles */}
          <div className="mb-2.5 grid grid-cols-3 gap-1.5">
            <div className="rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
              <div className="text-[9.5px] text-[#8A95A5]">공격 폭</div>
              <div className="mt-0.5 font-mono-num text-[14.5px] font-bold text-[#FF9225]">
                {formatMeters(currentMetrics.attack_width_m, 1)}
              </div>
              <div className="mt-0.5 h-4">{renderDeltaBadge(deltaAttackWidth)}</div>
            </div>
            <div className="rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
              <div className="text-[9.5px] text-[#8A95A5]">수비 폭</div>
              <div className="mt-0.5 font-mono-num text-[14.5px] font-bold text-[#4CE0CE]">
                {formatMeters(currentMetrics.defense_width_m, 1)}
              </div>
              <div className="mt-0.5 h-4">{renderDeltaBadge(deltaDefenseWidth)}</div>
            </div>
            <div className="rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
              <div className="flex items-center justify-between text-[9.5px] text-[#8A95A5]">
                <span>최대 여유</span>
                {currentMetrics.most_open_slot !== null && (
                  <span className="font-mono-num font-bold text-emerald-400">
                    #{currentMetrics.most_open_slot + 1}
                  </span>
                )}
              </div>
              <div className="mt-0.5 font-mono-num text-[14.5px] font-bold text-emerald-400">
                {formatMeters(currentMetrics.max_openness_m, 1)}
              </div>
              <div className="mt-0.5 h-4">{renderDeltaBadge(deltaMaxOpen)}</div>
            </div>
          </div>

          {/* Per-attacker nearest defender bar chart */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-[#687385]">
              <span>공격수별 최근접 수비 거리 (0–6m)</span>
              <span>공백 {currentMetrics.missing_count}명</span>
            </div>
            {currentMetrics.nearest_defender_m.map((dist, idx) => {
              const isMostOpen = idx === currentMetrics.most_open_slot;
              const pct = dist !== null ? Math.min(100, (dist / 6.0) * 100) : 0;
              const barColor =
                dist === null
                  ? "#4B5668"
                  : dist < 1.5
                    ? "#EF4444"
                    : dist < 3.0
                      ? "#F59E0B"
                      : "#4CE0CE";
              const refDist = refMetrics?.nearest_defender_m?.[idx] ?? null;
              const dDist = dist !== null && refDist !== null ? dist - refDist : null;
              const actorP = scene?.actor_probs?.[idx] ?? null;

              return (
                <div key={idx} className="flex items-center gap-2 text-[10.5px]">
                  <span
                    className={`w-6 shrink-0 font-mono-num font-semibold ${
                      isMostOpen ? "text-emerald-400" : "text-[#FF9225]"
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[#0D1014]">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{ width: `${pct}%`, backgroundColor: barColor }}
                    />
                  </div>
                  <span className="w-10 shrink-0 text-right font-mono-num font-medium text-[#E2E8F0]">
                    {dist !== null ? `${dist.toFixed(1)}m` : "공백"}
                  </span>
                  {dDist !== null ? (
                    <span
                      className={`w-10 shrink-0 text-right font-mono-num text-[9.5px] ${
                        dDist > 0.05
                          ? "text-emerald-400"
                          : dDist < -0.05
                            ? "text-[#F87171]"
                            : "text-[#687385]"
                      }`}
                    >
                      {dDist > 0 ? "+" : ""}
                      {dDist.toFixed(1)}
                    </span>
                  ) : actorP !== null ? (
                    <span className="w-10 shrink-0 text-right font-mono-num text-[9.5px] text-[#687385]">
                      {(actorP * 100).toFixed(0)}%
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. B_rel512 Model Scores & Non-Causal Guardrail */}
        {scene && (
          <section className="rounded-xl border border-[#252D38] bg-[#151A21] p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#FF9225]" />
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  B_rel512 모델 분석
                </h3>
              </div>
              {!hideOutcome && scene.meta.observed_ade_m != null && (
                <span className="font-mono-num text-[10px] text-[#8A95A5]">
                  ADE {scene.meta.observed_ade_m.toFixed(2)}m
                  {scene.meta.cv_ade_m != null && (
                    <span className="text-[#687385]"> (CV {scene.meta.cv_ade_m.toFixed(2)})</span>
                  )}
                </span>
              )}
            </div>

            {/* Raw scores vs Policy scores separated clearly */}
            <div className="grid grid-cols-2 gap-2">
              {/* Raw Observational Scores */}
              <div className="rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
                <div className="mb-1.5 text-[9.5px] font-semibold text-[#9AA5B4]">
                  원 분류 점수 <span className="font-normal text-[#687385]">(관측)</span>
                </div>
                <div className="space-y-1">
                  {(["pass", "drive", "shot"] as ActionKey[]).map((act, i) => {
                    const val = scene.scores?.[i] ?? null;
                    return (
                      <div key={act} className="space-y-0.5">
                        <div className="flex justify-between text-[10px]">
                          <span style={{ color: ACTION_COLOR[act] }}>
                            {ACTION_LABEL_KO[act]}
                          </span>
                          <span className="font-mono-num text-[#E2E8F0]">
                            {val !== null ? `${(val * 100).toFixed(1)}%` : "—"}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#1B222C]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, (val ?? 0) * 100)}%`,
                              backgroundColor: ACTION_COLOR[act],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Prior-Adjusted Policy Ranking */}
              <div className="rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
                <div className="mb-1.5 text-[9.5px] font-semibold text-[#9AA5B4]">
                  후보 탐색 순위 <span className="font-normal text-[#687385]">(보정)</span>
                </div>
                <div className="space-y-1">
                  {(["pass", "drive", "shot"] as ActionKey[]).map((act, i) => {
                    const val = scene.policy_scores?.[i] ?? null;
                    return (
                      <div key={act} className="space-y-0.5">
                        <div className="flex justify-between text-[10px]">
                          <span style={{ color: ACTION_COLOR[act] }}>
                            {ACTION_LABEL_KO[act]}
                          </span>
                          <span className="font-mono-num text-[#E2E8F0]">
                            {val !== null ? `${(val * 100).toFixed(1)}%` : "—"}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#1B222C]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, (val ?? 0) * 100)}%`,
                              backgroundColor: ACTION_COLOR[act],
                              opacity: 0.78,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Actor probs mini row */}
            {scene.actor_probs && scene.actor_probs.length === 5 && (
              <div className="mt-2 rounded-lg border border-[#222A36] bg-[#0F141B] p-2">
                <div className="mb-1 flex items-center justify-between text-[9.5px] text-[#9AA5B4]">
                  <span>공격 주체 예측 확률 (actor_probs)</span>
                  {!hideOutcome && scene.actual_actor_slot != null && (
                    <span className="text-[#CBD5E1]">
                      실제: <strong className="text-white">#{scene.actual_actor_slot + 1}</strong>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {scene.actor_probs.map((p, idx) => {
                    const isMax = p === Math.max(...(scene.actor_probs ?? [0]));
                    return (
                      <div
                        key={idx}
                        className={`rounded border px-1 py-1 text-center font-mono-num ${
                          isMax
                            ? "border-[#FF9225]/60 bg-[#FF9225]/15 text-[#FFB366]"
                            : "border-[#222A36] bg-[#151A21] text-[#8A95A5]"
                        }`}
                      >
                        <div className="text-[9px]">#{idx + 1}</div>
                        <div className="text-[10.5px] font-semibold">
                          {(p * 100).toFixed(0)}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Non-causal Guardrail */}
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/8 px-2 py-1.5 text-[10px] leading-snug text-[#FCD34D]">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span>
                득점 확률·승률·최선의 선택이 아닌{" "}
                <strong>이벤트 0.2초 전 경로 탐색용</strong> 관측 기반 점수입니다.
              </span>
            </div>
          </section>
        )}

        {/* 3. Similar Past Real Cases */}
        <section className="rounded-xl border border-[#252D38] bg-[#151A21] p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 text-[#4CE0CE]" />
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                유사 과거 실사례
              </h3>
            </div>
            <span className="rounded border border-[#4CE0CE]/35 bg-[#4CE0CE]/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#4CE0CE]">
              별도 비교
            </span>
          </div>

          {similarLoading ? (
            <div className="py-4 text-center text-[11px] text-[#687385]">
              유사 장면을 검색 중...
            </div>
          ) : similarMatches.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#252D38] py-4 text-center text-[11px] text-[#687385]">
              유사 대조 장면이 없습니다.
            </div>
          ) : (
            <div className="space-y-2">
              {similarMatches.slice(0, 3).map((m) => (
                <div
                  key={m.id}
                  className="flex gap-2 rounded-lg border border-[#222A36] bg-[#0F141B] p-2 transition-colors hover:border-[#3A4658]"
                >
                  <MiniSetupSvg scene={m.scene} />
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="rounded px-1.5 py-0.2 text-[9.5px] font-semibold text-[#0D1014]"
                          style={{
                            backgroundColor: m.action ? ACTION_COLOR[m.action] : "#94A3B8",
                          }}
                        >
                          {m.action ? ACTION_LABEL_KO[m.action] : "미분류"}
                        </span>
                        <span className="font-mono-num text-[10px] font-semibold text-[#4CE0CE]">
                          유사도 {formatPct(m.similarity, 1)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-[#9AA5B4]">
                        {m.contrast_reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSimilarScene(m.id)}
                      className="mt-1 inline-flex w-fit items-center gap-1 text-[10px] font-semibold text-[#4CE0CE] hover:underline"
                    >
                      이 장면 열기
                      <ExternalLink className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 4. A/B Comparison Save & Coach Memo */}
        <section className="rounded-xl border border-[#252D38] bg-[#151A21] p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <BookmarkPlus className="h-3.5 w-3.5 text-[#FF9225]" />
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                A/B 저장 &amp; 코치 메모
              </h3>
            </div>
            <button
              type="button"
              onClick={onExportReviews}
              className="inline-flex items-center gap-1 rounded border border-[#2C3645] bg-[#0F141B] px-1.5 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#4CE0CE] hover:text-white"
              title="CONTRACT v1 review.json 다운로드"
            >
              <Download className="h-2.5 w-2.5 text-[#4CE0CE]" />
              review.json
            </button>
          </div>

          <div className="space-y-2">
            {/* Compare Mode selectors */}
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="mb-0.5 block text-[9.5px] text-[#687385]">기준 모드 A</label>
                <select
                  value={mode}
                  onChange={(e) => onChangeMode(e.target.value as ViewMode)}
                  className="w-full rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[11px] font-medium focus:border-[#FF9225] focus:outline-none"
                  style={{ color: MODE_COLOR[mode] }}
                >
                  {(["actual", "pass", "drive", "shot"] as ViewMode[]).map((m) => (
                    <option key={m} value={m} className="text-[#E2E8F0]">
                      {MODE_SHORT_KO[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-0.5 block text-[9.5px] text-[#687385]">비교 모드 B</label>
                <select
                  value={compareMode}
                  onChange={(e) => onChangeCompareMode(e.target.value as ViewMode)}
                  className="w-full rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[11px] font-medium focus:border-[#4CE0CE] focus:outline-none"
                  style={{ color: MODE_COLOR[compareMode] }}
                >
                  {(["actual", "pass", "drive", "shot"] as ViewMode[]).map((m) => (
                    <option key={m} value={m} className="text-[#E2E8F0]">
                      {MODE_SHORT_KO[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Prompt Question */}
            <div>
              <label className="mb-0.5 flex items-center gap-1 text-[9.5px] text-[#8A95A5]">
                <Info className="h-2.5 w-2.5" />
                분석 질문
              </label>
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full rounded-md border border-[#252D38] bg-[#0F141B] px-2.5 py-1.5 text-[11px] text-[#E2E8F0] focus:border-[#4CE0CE] focus:outline-none"
              />
            </div>

            {/* Coach Memo textarea */}
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="예: 돌파 선택 시 수비 폭 축소, 패스 전환 가정 시 반대편 윙 여유 4.1m 확보"
              className="w-full resize-none rounded-md border border-[#252D38] bg-[#0F141B] px-2.5 py-1.5 text-[11.5px] leading-snug text-[#F1F3F5] placeholder-[#525E70] focus:border-[#FF9225] focus:outline-none"
            />

            <button
              type="button"
              disabled={!scene || saving}
              onClick={() => void handleSave()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#FF9225] py-2 text-[12px] font-semibold text-[#0D1014] transition-colors hover:bg-[#FFA246] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "저장 중..." : "A/B 비교 근거 저장"}
            </button>

            {/* Recent memos mini link */}
            {recentReviews.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenReviewDrawer}
                  className="flex w-full items-center justify-between rounded-md border border-[#222A36] bg-[#0F141B] px-2 py-1 text-[10.5px] text-[#9AA5B4] hover:border-[#344052] hover:text-[#E2E8F0]"
                >
                  <span className="truncate">
                    최근 메모: {recentReviews[0].note || recentReviews[0].question}
                  </span>
                  <span className="ml-2 shrink-0 font-mono-num text-[#FF9225]">
                    전체 {recentReviews.length} →
                  </span>
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
};
