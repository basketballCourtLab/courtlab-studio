import type { JobReviewStatus, QuarterJobState } from "../types/api";

export const REVIEW_STATUS_CLASS: Record<JobReviewStatus, string> = {
  unreviewed: "bg-ground text-muted border-rule",
  in_review: "bg-selected text-action border-action/30",
  confirmed: "bg-selected text-ink border-rule",
  rejected: "bg-danger/10 text-danger border-danger/40",
};

export const BADGE =
  "inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium";
export const WARN_BADGE = `${BADGE} border-warn/40 bg-warn/15 text-warn`;

export const formatPct = (pct: number): string => String(Math.round(pct * 10) / 10);


/** The same states for a whole quarter and for one of its chunks. */
export const QUARTER_STATE_CLASS: Record<QuarterJobState, string> = {
  uploading: "bg-ground text-muted border-rule",
  queued: "bg-ground text-muted border-rule",
  processing: "bg-selected text-action border-action/30",
  partial_ready: "bg-selected text-action border-action/30",
  ready: "bg-selected text-ink border-rule",
  review_required: "bg-warn/15 text-warn border-warn/40",
  failed: "bg-danger/10 text-danger border-danger/40",
};
