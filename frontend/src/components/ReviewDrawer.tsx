import React from "react";
import { Trash2, X } from "lucide-react";
import type { ReviewRecord } from "../types/studio";
import { MODE_LABEL } from "../lib/spacing";

interface ReviewDrawerProps {
  open: boolean;
  reviews: ReviewRecord[];
  onClose: () => void;
  onJumpToScene: (sceneId: string) => void;
  onDeleteReview: (reviewId: string) => void;
  onExport: () => void;
}

const meters = (a: number | null | undefined, b: number | null | undefined) =>
  a == null ? "–" : b == null ? `${a.toFixed(1)} m` : `${a.toFixed(1)} m, compared with ${b.toFixed(1)} m`;

export const ReviewDrawer: React.FC<ReviewDrawerProps> = ({
  open,
  reviews,
  onClose,
  onJumpToScene,
  onDeleteReview,
  onExport,
}) => {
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
            Saved notes <span className="font-normal text-muted tabular-nums">{reviews.length}</span>
          </h2>
          <div className="flex items-center gap-1">
            <button type="button" onClick={onExport} className="btn" title="Download review.json">
              Export
            </button>
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="flex size-11 items-center justify-center text-muted hover:text-ink"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[env(safe-area-inset-bottom)]">
          {reviews.length === 0 ? (
            <p className="py-16 text-center text-pretty text-muted">
              No notes yet. Compare two views of a play, then save what you see.
            </p>
          ) : (
            reviews.map((rev) => {
              const snap = rev.metrics_snapshot;
              return (
                <article key={rev.id} className="border-b border-rule py-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-[650]">
                      {MODE_LABEL[rev.mode]}
                      {rev.compare_mode && (
                        <span className="font-normal text-muted">
                          {" "}
                          compared with {MODE_LABEL[rev.compare_mode].toLowerCase()}
                        </span>
                      )}
                    </h3>
                    <button
                      type="button"
                      onClick={() => onDeleteReview(rev.id)}
                      className="-mt-2.5 -mr-3 flex size-11 flex-none items-center justify-center text-muted hover:text-danger"
                      aria-label="Delete this note"
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                  {rev.question && <p className="text-sm text-muted">{rev.question}</p>}
                  <p className="mt-1.5 break-words whitespace-pre-wrap">{rev.note || "No text"}</p>
                  {snap && (snap.attack_width_a != null || snap.max_openness_a != null) && (
                    <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-4 text-sm tabular-nums">
                      <dt className="text-muted">Attack width</dt>
                      <dd>{meters(snap.attack_width_a, snap.attack_width_b)}</dd>
                      <dt className="text-muted">Most room</dt>
                      <dd>{meters(snap.max_openness_a, snap.max_openness_b)}</dd>
                    </dl>
                  )}
                  <div className="mt-1 flex items-center justify-between gap-3 text-[13px] text-muted tabular-nums">
                    <span className="min-w-0 truncate">
                      {((rev.step ?? 0) * 0.2).toFixed(1)} s after the call
                      {typeof rev.elapsed_sec === "number" && `, saved at ${rev.elapsed_sec.toFixed(0)} s`}, {rev.scene_id}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToScene(rev.scene_id);
                        onClose();
                      }}
                      className="pick -mr-3 flex-none text-ink!"
                    >
                      Open play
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
