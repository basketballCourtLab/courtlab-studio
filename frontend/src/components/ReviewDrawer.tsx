import React from "react";
import { Bookmark, Download, ExternalLink, Trash2, X } from "lucide-react";
import type { ReviewRecord } from "../types/studio";
import { MODE_COLOR, MODE_SHORT_KO, formatMeters } from "../lib/spacing";

interface ReviewDrawerProps {
  open: boolean;
  reviews: ReviewRecord[];
  onClose: () => void;
  onJumpToScene: (sceneId: string) => void;
  onDeleteReview: (reviewId: string) => void;
  onExport: () => void;
}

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
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-[#252D38] bg-[#151A21] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#252D38] px-4 py-3">
          <div className="flex items-center gap-2">
            <Bookmark className="h-4 w-4 text-[#FF9225]" />
            <h2 className="text-[13.5px] font-semibold text-[#F1F3F5]">
              저장된 A/B 비교 &amp; 코치 메모
            </h2>
            <span className="font-mono-num rounded bg-[#252D38] px-1.5 py-0.5 text-[10.5px] text-[#CBD5E1]">
              {reviews.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onExport}
              className="inline-flex items-center gap-1 rounded-md border border-[#334052] bg-[#1B222C] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#4CE0CE] hover:text-white"
            >
              <Download className="h-3 w-3 text-[#4CE0CE]" />
              review.json
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-[#8A95A5] hover:bg-white/10 hover:text-white"
              aria-label="닫기"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {reviews.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2C3645] py-12 text-center">
              <Bookmark className="mb-2 h-6 w-6 text-[#4B5668]" />
              <div className="text-[12.5px] font-medium text-[#9AA5B4]">
                아직 저장된 A/B 메모가 없습니다.
              </div>
              <div className="mt-1 text-[11px] text-[#687385]">
                우측 패널에서 두 모드의 공간 근거를 비교하고 저장하세요.
              </div>
            </div>
          ) : (
            reviews.map((rev) => {
              const snap = rev.metrics_snapshot;
              return (
                <div
                  key={rev.id}
                  className="rounded-lg border border-[#252D38] bg-[#0F141B] p-3 transition-colors hover:border-[#334052]"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0D1014]"
                        style={{ backgroundColor: MODE_COLOR[rev.mode] }}
                      >
                        A: {MODE_SHORT_KO[rev.mode]}
                      </span>
                      {rev.compare_mode && (
                        <>
                          <span className="text-[10px] text-[#687385]">vs</span>
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              borderColor: MODE_COLOR[rev.compare_mode],
                              color: MODE_COLOR[rev.compare_mode],
                            }}
                          >
                            B: {MODE_SHORT_KO[rev.compare_mode]}
                          </span>
                        </>
                      )}
                      <span className="font-mono-num text-[10px] text-[#687385]">
                        +{((rev.step ?? 0) * 0.2).toFixed(1)}s
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {typeof rev.elapsed_sec === "number" && (
                        <span className="font-mono-num rounded bg-[#1B222C] px-1.5 py-0.5 text-[9.5px] text-[#9AA5B4]">
                          {rev.elapsed_sec.toFixed(0)}s
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteReview(rev.id)}
                        className="rounded p-1 text-[#687385] hover:bg-[#EF4444]/15 hover:text-[#F87171]"
                        title="삭제"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {rev.question && (
                    <div className="mb-1 text-[10.5px] text-[#8A95A5]">Q. {rev.question}</div>
                  )}

                  <div className="mb-2 whitespace-pre-wrap text-[12px] leading-relaxed text-[#E2E8F0]">
                    {rev.note || "(메모 내용 없음)"}
                  </div>

                  {snap && (snap.attack_width_a != null || snap.max_openness_a != null) && (
                    <div className="mb-2 grid grid-cols-2 gap-1.5 rounded border border-[#222A36] bg-[#151A21] p-1.5 text-[10px]">
                      <div>
                        <span className="text-[#687385]">공격 폭 </span>
                        <span className="font-mono-num text-[#E2E8F0]">
                          {formatMeters(snap.attack_width_a ?? null, 1)}
                          {snap.attack_width_b != null && ` → ${formatMeters(snap.attack_width_b, 1)}`}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#687385]">최대 여유 </span>
                        <span className="font-mono-num text-[#4CE0CE]">
                          {formatMeters(snap.max_openness_a ?? null, 1)}
                          {snap.max_openness_b != null && ` → ${formatMeters(snap.max_openness_b, 1)}`}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-[#687385]">
                    <span className="max-w-[230px] truncate font-mono-num">{rev.scene_id}</span>
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToScene(rev.scene_id);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 font-medium text-[#4CE0CE] hover:underline"
                    >
                      열기
                      <ExternalLink className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
