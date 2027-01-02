import React, { useMemo, useState } from "react";
import { ListFilter } from "lucide-react";
import { useLocale, useT, type TranslationDict } from "../i18n";
import {
  buildTimelineEvents,
  filterTimelineEvents,
  isTacticalKind,
  type TimelineEventFilterKind,
  type TimelineEventItem,
  type TimelineReviewFilter,
} from "../lib/coachMetrics";
import { serverText } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import type { Result, SceneReviewRecord } from "../types/api";

export interface TimelineEventBrowserProps {
  result: Result;
  reviews: SceneReviewRecord[];
  activeSceneId: string | null;
  currentMs: number;
  noteTimestampsMs?: number[];
  onSeekMoment: (sceneId: string, tMs: number) => void;
}

const KIND_FILTERS: TimelineEventFilterKind[] = [
  "all",
  "scene",
  "on_ball_screen",
  "off_ball_screen",
  "drive",
  "review_interval",
];
const REVIEW_FILTERS: TimelineReviewFilter[] = ["all", "ready", "review_required", "candidate"];

const STATUS_TONE: Record<TimelineEventItem["reviewStatus"], string> = {
  ready: "border-rule text-muted",
  review_required: "border-warn/50 text-warn",
  candidate: "border-dashed border-warn text-warn",
  confirmed: "border-action text-ink",
  rejected: "border-danger/50 text-danger",
};

export const ReviewStatusBadge: React.FC<{ status: TimelineEventItem["reviewStatus"] }> = ({
  status,
}) => {
  const t = useT();
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_TONE[status]}`}
    >
      {t.coachWorkspace.timeline.status[status]}
    </span>
  );
};

/** Names the sources this app knows, and shows any other as it is. */
export const eventSourceLabel = (source: string, t: TranslationDict): string =>
  (t.coachWorkspace.timeline.source as Record<string, string>)[source] ?? source;

const PICK = "pick border border-rule !min-h-[36px] max-w-full !px-2.5 text-xs";
const BAR_FOCUS = "focus-visible:z-10 focus-visible:!outline-offset-0";

export const TimelineEventBrowser: React.FC<TimelineEventBrowserProps> = ({
  result,
  reviews,
  activeSceneId,
  currentMs,
  noteTimestampsMs = [],
  onSeekMoment,
}) => {
  const t = useT();
  const copy = t.coachWorkspace.timeline;
  const locale = useLocale();
  const [kindFilter, setKindFilter] = useState<TimelineEventFilterKind>("all");
  const [reviewFilter, setReviewFilter] = useState<TimelineReviewFilter>("all");

  const items = useMemo(() => buildTimelineEvents(result, reviews), [result, reviews]);
  const visible = useMemo(
    () => filterTimelineEvents(items, kindFilter, reviewFilter),
    [items, kindFilter, reviewFilter]
  );
  const spans = items.filter((item) => !isTacticalKind(item.kind));
  const suggestions = items.filter((item) => isTacticalKind(item.kind));
  const tacticsEnabled = result.pipeline_meta?.wm18_tactics_enabled === true;

  const durationMs = Math.max(1, result.clip.duration_ms);
  const pct = (ms: number) => Math.max(0, Math.min(100, (ms / durationMs) * 100));
  const describe = (item: TimelineEventItem) =>
    `${copy.kind[item.kind]} · ${serverText(item.title, locale)} · ${copy.status[item.reviewStatus]}`;

  /** A click goes to the point clicked; the keyboard, which has none, goes to the start. */
  const seekInSpan = (item: TimelineEventItem, e: React.MouseEvent<HTMLButtonElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const ratio = e.detail > 0 && width > 0 ? (e.clientX - left) / width : 0;
    const tMs = Math.round(item.startMs + ratio * (item.endMs - item.startMs));
    onSeekMoment(item.sceneId, Math.max(item.startMs, Math.min(item.endMs - 1, tMs)));
  };

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded border border-rule bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="subheading flex items-center gap-1.5 text-sm text-ink">
          <ListFilter className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
          <span>{copy.title}</span>
        </h2>
        <span className="text-xs tabular-nums text-muted" role="status">
          {copy.count(visible.length, items.length)}
        </span>
      </div>

      <div className="min-w-0">
        <div
          role="group"
          aria-label={copy.barAria}
          className="relative h-11 w-full overflow-hidden rounded border border-rule bg-ground"
        >
          {spans.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={(e) => seekInSpan(item, e)}
              aria-label={copy.jumpAria(describe(item), formatMs(item.startMs))}
              title={describe(item)}
              className={`absolute inset-y-0 border-r border-surface ${BAR_FOCUS} ${
                item.reviewStatus === "review_required" ? "bg-amber-500/70" : "bg-action/25"
              }`}
              style={{
                left: `${pct(item.startMs)}%`,
                width: `${pct(item.endMs) - pct(item.startMs)}%`,
              }}
            />
          ))}
          {suggestions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSeekMoment(item.sceneId, item.tMs)}
              aria-label={copy.jumpAria(describe(item), formatMs(item.tMs))}
              title={describe(item)}
              className={`absolute top-0 flex h-7 w-6 -translate-x-1/2 items-center justify-center ${BAR_FOCUS}`}
              style={{ left: `clamp(12px, ${pct(item.tMs)}%, calc(100% - 12px))` }}
            >
              <span
                className={`h-3 w-3 rotate-45 border-2 border-ink ${
                  item.reviewStatus === "confirmed" ? "bg-ink" : "bg-surface"
                } ${item.reviewStatus === "rejected" ? "opacity-50" : ""}`}
                aria-hidden="true"
              />
            </button>
          ))}
          {noteTimestampsMs.map((ms, i) => (
            <span
              key={`${ms}-${i}`}
              className="pointer-events-none absolute bottom-0 h-2.5 w-1 -translate-x-1/2 bg-ink"
              style={{ left: `${pct(ms)}%` }}
              aria-hidden="true"
            />
          ))}
          <span
            className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#f58233]"
            style={{ left: `${pct(currentMs)}%` }}
            aria-hidden="true"
          />
        </div>
        <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          {[
            { label: copy.status.ready, mark: "h-2.5 w-2.5 bg-action/25" },
            { label: copy.status.review_required, mark: "h-2.5 w-2.5 bg-amber-500/70" },
            { label: copy.legendTactic, mark: "h-2 w-2 rotate-45 border border-ink bg-surface" },
            { label: copy.legendNote, mark: "h-2.5 w-1 bg-ink" },
            { label: copy.legendPlayhead, mark: "h-2.5 w-0.5 bg-[#f58233]" },
          ].map(({ label, mark }) => (
            <li key={label} className="flex items-center gap-1.5">
              <span className={`flex-none ${mark}`} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      </div>

      <div role="group" aria-label={copy.kindFilterAria} className="flex min-w-0 flex-wrap gap-1.5">
        {KIND_FILTERS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={PICK}
            aria-pressed={kindFilter === kind}
            onClick={() => setKindFilter(kind)}
          >
            {kind === "all" ? copy.allKinds : copy.kind[kind]}
          </button>
        ))}
      </div>
      <div role="group" aria-label={copy.statusFilterAria} className="flex min-w-0 flex-wrap gap-1.5">
        {REVIEW_FILTERS.map((status) => (
          <button
            key={status}
            type="button"
            className={PICK}
            aria-pressed={reviewFilter === status}
            onClick={() => setReviewFilter(status)}
          >
            {status === "all"
              ? copy.allStatuses
              : status === "candidate"
                ? copy.candidateFilter
                : copy.status[status]}
          </button>
        ))}
      </div>

      {(!tacticsEnabled || suggestions.length === 0) && (
        <p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
          {tacticsEnabled ? copy.tacticsNone : copy.tacticsDisabled}
        </p>
      )}
      {suggestions.length > 0 && <p className="text-xs text-muted">{copy.candidateNotice}</p>}

      {visible.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted">{copy.empty}</p>
      ) : (
        <ul className="max-h-80 min-w-0 divide-y divide-rule overflow-y-auto rounded border border-rule">
          {visible.map((item) => {
            const isCurrent =
              item.sceneId === activeSceneId && item.startMs <= currentMs && currentMs < item.endMs;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSeekMoment(item.sceneId, item.tMs)}
                  aria-current={isCurrent || undefined}
                  className={`flex min-h-[44px] w-full min-w-0 flex-col gap-1 px-3 py-2.5 text-left focus-visible:!outline-offset-[-3px] ${
                    isCurrent ? "bg-selected" : ""
                  }`}
                >
                  <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold text-ink">{copy.kind[item.kind]}</span>
                    <ReviewStatusBadge status={item.reviewStatus} />
                    <span className="ml-auto text-xs tabular-nums text-muted">
                      {formatMs(item.tMs)}
                    </span>
                  </span>
                  <span className="max-w-full break-words text-xs text-muted">
                    {serverText(item.title, locale)} ·{" "}
                    <span className="tabular-nums">
                      {formatMs(item.startMs)} – {formatMs(item.endMs)}
                    </span>
                  </span>
                  {item.issues.length > 0 && (
                    <span className="text-xs text-warn">
                      {item.issues.map((issue) => t.issue[issue]?.label ?? issue).join(" · ")}
                    </span>
                  )}
                  {item.source && (
                    <span className="max-w-full break-words text-xs text-muted">
                      {eventSourceLabel(item.source, t)}
                      {typeof item.confidence === "number" &&
                        ` · ${copy.confidence(String(Math.round(item.confidence * 100)))}`}
                    </span>
                  )}
                  {item.caveat && (
                    <span className="max-w-full break-words text-xs text-muted">
                      {serverText(item.caveat, locale)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
