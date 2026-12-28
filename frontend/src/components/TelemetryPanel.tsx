import React, { useState } from "react";
import {
  ACTION_ORDER,
  type ReviewRecord,
  type SceneDetail,
  type SimilarMatch,
  type SpacingMetrics,
  type ViewMode,
} from "../types/studio";
import {
  ACTION_LABEL,
  DEFAULT_DEMO_QUESTION,
  MODE_LABEL,
  MODE_ORDER,
  deltaValue,
  formatDelta,
  formatGameClock,
  isValidPoint,
} from "../lib/spacing";
import { landscape } from "../lib/court";
import { DID } from "../lib/playCopy";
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
}) => {
  const [question, setQuestion] = useState(DEFAULT_DEMO_QUESTION);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const hideOutcome = fanMode && !fanRevealed;
  const canCompare = compareEnabled && compareMetrics !== null && !(hideOutcome && compareMode === "actual");
  const reference = canCompare ? compareMetrics : mode !== "actual" && !hideOutcome ? actualMetrics : null;
  const referenceLabel = canCompare ? MODE_LABEL[compareMode].toLowerCase() : "what happened";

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

  const rows = [
    { label: "Attack width", value: currentMetrics.attack_width_m, ref: reference?.attack_width_m, max: 15, room: false, top: false },
    { label: "Defense width", value: currentMetrics.defense_width_m, ref: reference?.defense_width_m, max: 15, room: false, top: false },
    ...currentMetrics.nearest_defender_m.map((value, i) => ({
      label: `Room for ${i + 1}`,
      value,
      ref: reference?.nearest_defender_m[i],
      max: 8,
      room: true,
      top: i === currentMetrics.most_open_slot,
    })),
  ];

  return (
    <aside
      aria-label="Numbers"
      className={`min-h-0 min-w-0 space-y-7 overflow-y-auto border-l border-rule bg-surface px-5 py-4 text-[15px] max-lg:border-l-0 max-lg:px-4 ${
        active ? "" : "max-lg:hidden!"
      }`}
    >
      <section>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-[650]">Space</h2>
          <span className="text-sm text-muted tabular-nums">{timeLabel}</span>
        </div>
        <table className="mt-1 w-full table-fixed tabular-nums">
          <thead>
            <tr className="text-[13px] text-muted">
              <th scope="col" className="w-[40%] py-1.5 text-left font-medium">
                Meters
              </th>
              <th className="w-[22%]" aria-hidden="true" />
              <th scope="col" className="py-1.5 text-right font-medium">
                Now
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                {reference ? "Change" : ""}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, value, ref, max, room, top }) => (
              <tr key={label} className={`border-t border-rule ${top ? "font-[650]" : ""}`}>
                <th scope="row" className="py-1.5 text-left whitespace-nowrap" style={{ fontWeight: "inherit" }}>
                  {label}
                </th>
                <td>
                  <Bar
                    share={(value ?? 0) / max}
                    className={room && value !== null && value < TIGHT_M ? "bg-danger" : "bg-bar"}
                  />
                </td>
                <td className="py-1.5 text-right">{value !== null ? value.toFixed(1) : "Not seen"}</td>
                <td className="py-1.5 text-right text-muted">
                  {reference ? formatDelta(deltaValue(value, ref ?? null), 1) : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-sm text-pretty text-muted">
          Room is the distance to the closest defender. Red is under {TIGHT_M} m.
          {reference && ` Change is against ${referenceLabel}.`}
        </p>
      </section>

      {scene && (
        <section>
          <h2 className="font-[650]">Model score</h2>
          <div className="mt-1 grid grid-cols-[48px_1fr_44px_64px] items-center gap-x-3 gap-y-2 tabular-nums">
            <span className="col-start-3 text-right text-[13px] text-muted">Score</span>
            <span className="text-right text-[13px] text-muted" title="Corrected for how often each move happens">
              Adjusted
            </span>
            {ACTION_ORDER.map((a, i) => {
              const score = scene.scores?.[i] ?? null;
              const adjusted = scene.policy_scores?.[i] ?? null;
              return (
                <React.Fragment key={a}>
                  <span>{ACTION_LABEL[a]}</span>
                  <Bar share={score ?? 0} />
                  <span className="text-right font-[650]">{score !== null ? Math.round(score * 100) : "–"}</span>
                  <span className="text-right text-muted">{adjusted !== null ? Math.round(adjusted * 100) : "–"}</span>
                </React.Fragment>
              );
            })}
          </div>
          <p className="mt-2.5 text-sm text-pretty text-muted">
            How likely each move looked 0.2 seconds earlier. Not the odds of scoring, and not advice. Adjusted scores
            correct for how often each move happens.
          </p>

          {scene.actor_probs?.length === 5 && (
            <>
              <h3 className="mt-4 font-semibold">Who makes the move</h3>
              <div className="mt-2 grid grid-cols-5 gap-px overflow-hidden rounded border border-rule bg-rule text-center tabular-nums">
                {scene.actor_probs.map((p, i) => (
                  <div key={i} className={`py-1.5 ${p === Math.max(...scene.actor_probs!) ? "bg-selected font-[650]" : "bg-surface"}`}>
                    <div className="text-[13px] text-muted">{i + 1}</div>
                    {Math.round(p * 100)}%
                  </div>
                ))}
              </div>
              {!hideOutcome && scene.actual_actor_slot != null && (
                <p className="mt-2 text-sm text-muted">It was player {scene.actual_actor_slot + 1}.</p>
              )}
            </>
          )}

          {!hideOutcome && scene.meta.observed_ade_m != null && (
            <p className="mt-3 text-sm text-pretty text-muted">
              On this play the model’s players were {scene.meta.observed_ade_m.toFixed(2)} m off on average.
              {scene.meta.cv_ade_m != null &&
                ` Drawing everyone at a steady speed would be ${scene.meta.cv_ade_m.toFixed(2)} m off.`}
            </p>
          )}
        </section>
      )}

      <section>
        <h2 className="font-[650]">Similar plays</h2>
        {similarLoading ? (
          <p className="mt-2 text-muted">Looking for similar plays</p>
        ) : similarMatches.length === 0 ? (
          <p className="mt-2 text-muted">No similar plays for this one.</p>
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
                    Q{m.scene.meta.period ?? "?"} {formatGameClock(m.scene.meta.game_clock)}
                  </span>
                  <span className="block">{m.action ? DID[m.action] : "Move not recorded."}</span>
                  <span className="block text-muted tabular-nums">
                    {Math.round(m.similarity * 100)}% alike
                    {m.scene.meta.game_id ? `, game ${m.scene.meta.game_id}` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-[650]">Your note</h2>
          <button type="button" onClick={onExportReviews} className="pick -mr-3 text-sm" title="Download review.json">
            Export notes
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm text-muted">
            View
            <select value={mode} onChange={(e) => onChangeMode(e.target.value as ViewMode)} className="field mt-1">
              {MODE_ORDER.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm text-muted">
            Compared with
            <select
              value={compareMode}
              onChange={(e) => onChangeCompareMode(e.target.value as ViewMode)}
              className="field mt-1"
            >
              {MODE_ORDER.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm text-muted">
          Question
          <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} className="field mt-1 block resize-y" />
        </label>
        <label className="block text-sm text-muted">
          Note
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Player 2 had 5.3 m in the corner"
            className="field mt-1 block resize-y"
          />
        </label>
        <button
          type="button"
          disabled={!scene || saving}
          onClick={() => void handleSave()}
          className="btn btn-primary min-h-12 w-full"
        >
          {saving ? "Saving" : "Save note"}
        </button>
        {recentReviews.length > 0 && (
          <button
            type="button"
            onClick={onOpenReviewDrawer}
            className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm text-muted hover:text-ink"
          >
            <span className="truncate">Last note: {recentReviews[0].note || recentReviews[0].question}</span>
            <span className="flex-none font-semibold">See all {recentReviews.length}</span>
          </button>
        )}
      </section>
    </aside>
  );
};
