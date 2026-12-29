import React, { useEffect, useState } from "react";
import {
  ACTION_ORDER,
  type HealthResponse,
  type ReviewRecord,
  type SceneDetail,
  type SimilarMatch,
  type SpacingMetrics,
  type StatsSummaryResponse,
  type ViewMode,
} from "../types/studio";
import { ALL_DEFAULT_DEMO_QUESTIONS, useI18n } from "../lib/i18n";
import {
  MODE_ORDER,
  actionLabel,
  deltaValue,
  formatDelta,
  formatGameClock,
  isValidPoint,
  modeLabel,
} from "../lib/spacing";
import { landscape } from "../lib/court";
import { didText, quarterShort } from "../lib/playCopy";
import { caveatText, contrastText, denominatorText, methodologyText } from "../lib/serverCopy";
import { Attacker, CourtFloor, Defender } from "./Court";

interface TelemetryPanelProps {
  /** Below 1024px only the active panel shows. */
  active: boolean;
  scene: SceneDetail | null;
  mode: ViewMode;
  compareMode: ViewMode;
  onChangeMode: (m: ViewMode) => void;
  onChangeCompareMode: (m: ViewMode) => void;
  compareEnabled: boolean;
  timeLabel: string;
  currentMetrics: SpacingMetrics;
  actualMetrics: SpacingMetrics | null;
  compareMetrics: SpacingMetrics | null;
  similarMatches: SimilarMatch[];
  similarLoading: boolean;
  onOpenSimilarScene: (sceneId: string) => void;
  fanMode: boolean;
  fanRevealed: boolean;
  onSaveReview: (payload: {
    mode: ViewMode;
    compare_mode: ViewMode;
    question: string;
    note: string;
  }) => Promise<void>;
  onExportReviews: () => void;
  recentReviews: ReviewRecord[];
  onOpenReviewDrawer: () => void;
  stats: StatsSummaryResponse | null;
  health: HealthResponse | null;
  /** The plays come from an imported file, not from the server's own data. */
  imported: boolean;
}

/** Closer than this, a defender can touch the ball. */
const TIGHT_M = 1.5;

const SetupThumb: React.FC<{ scene: SceneDetail }> = ({ scene }) => (
  <svg viewBox="0 0 1500 1500" className="block size-16 flex-none rounded" aria-hidden="true">
    <CourtFloor stroke={12} />
    {[5, 6, 7, 8, 9, 0, 1, 2, 3, 4].map((slot) => {
      const point = scene.actual?.[0]?.[slot];
      if (!isValidPoint(point)) return null;
      const [x, y] = landscape(point);
      return (
        <g key={slot} transform={`translate(${x} ${y})`}>
          {slot < 5 ? <Attacker r={62} ball={slot === scene.actual_actor_slot} /> : <Defender r={44} width={22} />}
        </g>
      );
    })}
  </svg>
);

const Bar: React.FC<{ share: number; className?: string }> = ({ share, className = "bg-bar" }) => (
  <span className="block h-1.5 bg-rule">
    <span className={`block h-1.5 ${className}`} style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} />
  </span>
);

export const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  active,
  scene,
  mode,
  compareMode,
  onChangeMode,
  onChangeCompareMode,
  compareEnabled,
  timeLabel,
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
  stats,
  health,
  imported,
}) => {
  const { t } = useI18n();
  const defaultQuestion = t("telemetry.defaultQuestion");
  const [question, setQuestion] = useState(defaultQuestion);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  // Keep the untouched demo prompt aligned with the selected language.
  useEffect(() => {
    setQuestion((prev) => (ALL_DEFAULT_DEMO_QUESTIONS.has(prev) ? defaultQuestion : prev));
  }, [defaultQuestion]);

  const readOnly = health?.read_only ?? false;
  // The server's caveat is about its own data.
  const caveat = imported ? null : caveatText(t, health);
  const hideOutcome = fanMode && !fanRevealed;
  const canCompare = compareEnabled && compareMetrics !== null && !(hideOutcome && compareMode === "actual");
  const reference = canCompare ? compareMetrics : mode !== "actual" && !hideOutcome ? actualMetrics : null;
  const referenceLabel = canCompare
    ? modeLabel(t, compareMode).toLowerCase()
    : modeLabel(t, "actual").toLowerCase();

  const handleSave = async () => {
    if (!scene) return;
    setSaving(true);
    try {
      await onSaveReview({
        mode,
        compare_mode: compareMode,
        question: question.trim() || defaultQuestion,
        note: note.trim(),
      });
      setNote("");
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    { label: t("telemetry.attackWidth"), value: currentMetrics.attack_width_m, ref: reference?.attack_width_m, max: 15, room: false, top: false },
    { label: t("telemetry.defenseWidth"), value: currentMetrics.defense_width_m, ref: reference?.defense_width_m, max: 15, room: false, top: false },
    ...currentMetrics.nearest_defender_m.map((value, i) => ({
      label: t("telemetry.roomFor", { num: i + 1 }),
      value,
      ref: reference?.nearest_defender_m[i],
      max: 8,
      room: true,
      top: i === currentMetrics.most_open_slot,
    })),
  ];

  return (
    <aside
      aria-label={t("telemetry.aria")}
      className={`min-h-0 min-w-0 space-y-7 overflow-y-auto border-l border-rule bg-surface px-5 py-4 text-[15px] max-lg:border-l-0 max-lg:px-4 ${
        active ? "" : "max-lg:hidden!"
      }`}
    >
      <section>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-[650]">{t("telemetry.space")}</h2>
          <span className="text-sm text-muted tabular-nums">{timeLabel}</span>
        </div>
        <table className="mt-1 w-full table-fixed tabular-nums">
          <thead>
            <tr className="text-[13px] text-muted">
              <th scope="col" className="w-[42%] py-1.5 text-left font-medium">
                {t("telemetry.meters")}
              </th>
              <th className="w-[20%]" aria-hidden="true" />
              <th scope="col" className="py-1.5 text-right font-medium">
                {t("telemetry.now")}
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                {reference ? t("telemetry.change") : ""}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, value, ref, max, room, top }) => (
              <tr key={label} className={`border-t border-rule ${top ? "font-[650]" : ""}`}>
                <th scope="row" className="py-1.5 pr-2 text-left whitespace-nowrap" style={{ fontWeight: "inherit" }}>
                  {label}
                </th>
                <td>
                  <Bar
                    share={(value ?? 0) / max}
                    className={room && value !== null && value < TIGHT_M ? "bg-danger" : "bg-bar"}
                  />
                </td>
                <td className="py-1.5 text-right">{value !== null ? value.toFixed(1) : t("telemetry.notSeen")}</td>
                <td className="py-1.5 text-right text-muted">
                  {reference ? formatDelta(deltaValue(value, ref ?? null), 1) : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-sm text-pretty text-muted">
          {t("telemetry.spaceNote", { tight: TIGHT_M })}
          {reference && ` ${t("telemetry.changeAgainst", { ref: referenceLabel })}`}
        </p>
      </section>

      {scene && (
        <section>
          <h2 className="font-[650]">{t("telemetry.modelScore")}</h2>
          <div className="mt-1 grid grid-cols-[minmax(48px,auto)_1fr_44px_minmax(48px,auto)] items-center gap-x-3 gap-y-2 tabular-nums">
            <span className="col-start-3 text-right text-[13px] text-muted">{t("telemetry.scoreCol")}</span>
            <span className="text-right text-[13px] text-muted" title={t("telemetry.adjustedTitle")}>
              {t("telemetry.adjustedCol")}
            </span>
            {ACTION_ORDER.map((a, i) => {
              const score = scene.scores?.[i] ?? null;
              const adjusted = scene.policy_scores?.[i] ?? null;
              return (
                <React.Fragment key={a}>
                  <span className="whitespace-nowrap">{actionLabel(t, a)}</span>
                  <Bar share={score ?? 0} />
                  <span className="text-right font-[650]">{score !== null ? Math.round(score * 100) : "–"}</span>
                  <span className="text-right text-muted">{adjusted !== null ? Math.round(adjusted * 100) : "–"}</span>
                </React.Fragment>
              );
            })}
          </div>
          <p className="mt-2.5 text-sm text-pretty text-muted">{t("telemetry.scoreNote")}</p>

          {scene.actor_probs?.length === 5 && (
            <>
              <h3 className="mt-4 font-semibold">{t("telemetry.whoMoves")}</h3>
              <div className="mt-2 grid grid-cols-5 gap-px overflow-hidden rounded border border-rule bg-rule text-center tabular-nums">
                {scene.actor_probs.map((p, i) => (
                  <div key={i} className={`py-1.5 ${p === Math.max(...scene.actor_probs!) ? "bg-selected font-[650]" : "bg-surface"}`}>
                    <div className="text-[13px] text-muted">{i + 1}</div>
                    {Math.round(p * 100)}%
                  </div>
                ))}
              </div>
              {!hideOutcome && scene.actual_actor_slot != null && (
                <p className="mt-2 text-sm text-muted">
                  {t("telemetry.wasPlayer", { num: scene.actual_actor_slot + 1 })}
                </p>
              )}
            </>
          )}

          {!hideOutcome && scene.meta.observed_ade_m != null && (
            <p className="mt-3 text-sm text-pretty text-muted">
              {t("telemetry.adeNote", { ade: scene.meta.observed_ade_m.toFixed(2) })}
              {scene.meta.cv_ade_m != null &&
                ` ${t("telemetry.cvAdeNote", { cv: scene.meta.cv_ade_m.toFixed(2) })}`}
            </p>
          )}
        </section>
      )}

      <section>
        <h2 className="font-[650]">{t("telemetry.similar")}</h2>
        {similarLoading ? (
          <p className="mt-2 text-muted">{t("telemetry.similarLoading")}</p>
        ) : similarMatches.length === 0 ? (
          <p className="mt-2 text-muted">{t("telemetry.similarEmpty")}</p>
        ) : (
          <div className="group-box mt-2">
            {similarMatches.slice(0, 3).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onOpenSimilarScene(m.id)}
                className="flex w-full items-center gap-3 p-2 text-left"
              >
                <SetupThumb scene={m.scene} />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block text-[15px] font-[650] tabular-nums">
                    {quarterShort(t, m.scene.meta.period)} {formatGameClock(m.scene.meta.game_clock)}
                  </span>
                  <span className="block">
                    {/* The reason names this play's own move, so it stays out while the result is hidden. */}
                    {(!hideOutcome && contrastText(t, m)) ||
                      (m.action ? didText(t, m.action) : t("telemetry.moveNotRecorded"))}
                  </span>
                  <span className="block text-muted tabular-nums">
                    {t("telemetry.alike", { pct: Math.round(m.similarity * 100) })}
                    {m.scene.meta.game_id ? `, ${t("telemetry.alikeGame", { id: m.scene.meta.game_id })}` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-[650]">{t("telemetry.yourNote")}</h2>
          <button type="button" onClick={onExportReviews} className="pick -mr-3 text-sm" title={t("telemetry.downloadTitle")}>
            {t("telemetry.exportNotes")}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm text-muted">
            {t("telemetry.view")}
            <select value={mode} onChange={(e) => onChangeMode(e.target.value as ViewMode)} className="field mt-1">
              {MODE_ORDER.map((m) => (
                <option key={m} value={m}>
                  {modeLabel(t, m)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm text-muted">
            {t("telemetry.comparedWith")}
            <select
              value={compareMode}
              onChange={(e) => onChangeCompareMode(e.target.value as ViewMode)}
              className="field mt-1"
            >
              {MODE_ORDER.map((m) => (
                <option key={m} value={m}>
                  {modeLabel(t, m)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm text-muted">
          {t("telemetry.question")}
          <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} disabled={readOnly} className="field mt-1 block resize-y disabled:opacity-60" />
        </label>
        <label className="block text-sm text-muted">
          {t("telemetry.note")}
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("telemetry.notePlaceholder")}
            disabled={readOnly}
            className="field mt-1 block resize-y disabled:opacity-60"
          />
        </label>
        {readOnly && <p className="text-sm font-semibold text-pretty">{t("readOnly.notice")}</p>}
        <button
          type="button"
          disabled={!scene || saving || readOnly}
          onClick={() => void handleSave()}
          className="btn btn-primary min-h-12 w-full"
        >
          {saving ? t("telemetry.saving") : t("telemetry.saveNote")}
        </button>
        {recentReviews.length > 0 && (
          <button
            type="button"
            onClick={onOpenReviewDrawer}
            className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm text-muted hover:text-ink"
          >
            <span className="truncate">
              {t("telemetry.lastNote", { text: recentReviews[0].note || recentReviews[0].question || "" })}
            </span>
            <span className="flex-none font-semibold">{t("telemetry.seeAll", { count: recentReviews.length })}</span>
          </button>
        )}
      </section>

      {stats && (
        <details className="border-t border-rule pt-2 text-sm text-pretty text-muted">
          <summary className="min-h-11 cursor-pointer leading-[44px] font-semibold text-ink">
            {t("telemetry.about")}
          </summary>
          <div className="space-y-2.5 pb-2 break-words">
            <p>{denominatorText(t, stats)}</p>
            {stats.methodology_note && <p>{methodologyText(t, stats.methodology_note)}</p>}
            {caveat && <p>{caveat}</p>}
          </div>
        </details>
      )}
    </aside>
  );
};
