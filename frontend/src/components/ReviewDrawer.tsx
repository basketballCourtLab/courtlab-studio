import React from "react";
import { Trash2, X } from "lucide-react";
import type { ReviewRecord } from "../types/studio";
import { useI18n, type TranslateFn } from "../lib/i18n";
import { modeLabel } from "../lib/spacing";

interface ReviewDrawerProps {
  open: boolean;
  reviews: ReviewRecord[];
  readOnly: boolean;
  onClose: () => void;
  onJumpToScene: (sceneId: string) => void;
  onDeleteReview: (reviewId: string) => void;
  onExport: () => void;
}

const meters = (t: TranslateFn, a: number | null | undefined, b: number | null | undefined) =>
  a == null
    ? "–"
    : b == null
      ? `${a.toFixed(1)} m`
      : t("review.metersCompare", { a: a.toFixed(1), b: b.toFixed(1) });

export const ReviewDrawer: React.FC<ReviewDrawerProps> = ({
  open,
  reviews,
  readOnly,
  onClose,
  onJumpToScene,
  onDeleteReview,
  onExport,
}) => {
  const { t } = useI18n();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45" onClick={onClose}>
      <div
        role="dialog"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        aria-modal="true"
        aria-labelledby="notes-title"
        className="flex h-full w-full max-w-md flex-col border-l border-rule bg-surface pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] text-[15px] max-sm:max-w-none max-sm:border-l-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-rule py-2 pr-2 pl-5">
          <h2 id="notes-title" className="text-lg font-[650]">
            {t("review.title")} <span className="font-normal text-muted tabular-nums">{reviews.length}</span>
          </h2>
          <div className="flex items-center gap-1">
            <button type="button" onClick={onExport} className="btn" title={t("telemetry.downloadTitle")}>
              {t("review.export")}
            </button>
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="flex size-11 items-center justify-center text-muted hover:text-ink"
              aria-label={t("common.close")}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[env(safe-area-inset-bottom)]">
          {reviews.length === 0 ? (
            <p className="py-16 text-center text-pretty text-muted">{t(readOnly ? "readOnly.notice" : "review.empty")}</p>
          ) : (
            reviews.map((rev) => {
              const snap = rev.metrics_snapshot;
              return (
                <article key={rev.id} className="border-b border-rule py-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-[650]">
                      {modeLabel(t, rev.mode)}
                      {rev.compare_mode && (
                        <span className="font-normal text-muted">
                          {" "}
                          {t("review.comparedWith", { mode: modeLabel(t, rev.compare_mode).toLowerCase() })}
                        </span>
                      )}
                    </h3>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => onDeleteReview(rev.id)}
                        className="-mt-2.5 -mr-3 flex size-11 flex-none items-center justify-center text-muted hover:text-danger"
                        aria-label={t("review.deleteAria")}
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                  </div>
                  {rev.question && <p className="text-sm text-muted">{rev.question}</p>}
                  <p className="mt-1.5 break-words whitespace-pre-wrap">{rev.note || t("review.noText")}</p>
                  {snap && (snap.attack_width_a != null || snap.max_openness_a != null) && (
                    <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-4 text-sm tabular-nums">
                      <dt className="text-muted">{t("review.attackWidth")}</dt>
                      <dd>{meters(t, snap.attack_width_a, snap.attack_width_b)}</dd>
                      <dt className="text-muted">{t("review.mostRoom")}</dt>
                      <dd>{meters(t, snap.max_openness_a, snap.max_openness_b)}</dd>
                    </dl>
                  )}
                  <div className="mt-1 flex items-center justify-between gap-3 text-[13px] text-muted tabular-nums">
                    <span className="min-w-0 truncate">
                      {t("review.afterCall", { sec: ((rev.step ?? 0) * 0.2).toFixed(1) })}
                      {typeof rev.elapsed_sec === "number" &&
                        `, ${t("review.savedAt", { sec: rev.elapsed_sec.toFixed(0) })}`}
                      , {rev.scene_id}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToScene(rev.scene_id);
                        onClose();
                      }}
                      className="pick -mr-3 flex-none text-ink!"
                    >
                      {t("review.openPlay")}
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
