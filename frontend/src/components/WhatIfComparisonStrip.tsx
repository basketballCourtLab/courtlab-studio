import type { ReactNode } from "react";
import { Check, Eye } from "lucide-react";
import { useLocale, useT, type Locale, type TranslationDict } from "../i18n";
import type { PredictionAction, PredictionSource } from "../types/api";
import { playerLabel } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import {
  formatComparisonHeadline,
  formatDeltaText,
  formatM,
  playerName,
  teamStatus,
  toCm,
  type Comparison,
  type Outcome,
  type SpaceStatus,
  type WhatIfMode,
} from "../lib/whatif";

export interface WhatIfComparisonStripProps {
  comparison: Comparison;
  mode: WhatIfMode;
  /** What really happened, if known for this anchor. */
  observedAction?: PredictionAction;
  onSelect: (mode: WhatIfMode) => void;
  /** Extra buttons on the right of the heading. */
  actions?: ReactNode;
}

const GLYPHS: Record<PredictionAction, string> = {
  pass: "M2 12H18M13 7l5 5-5 5",
  drive: "M3 19C5 9 11 15 13 9S17 5 20 4M14 4h6v6",
  shot: "M3 19C6 5 15 3 19 13M15 14h8",
};

function ActionGlyph({ action }: { action: PredictionAction }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4 flex-none"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={GLYPHS[action]} />
    </svg>
  );
}

const BADGE: Record<SpaceStatus, string> = {
  open: "border-action bg-action text-on-action",
  moderate: "border-rule bg-surface text-ink",
  tight: "border-dashed border-ink bg-ground text-ink",
};

export function SpaceBadge({ status }: { status: SpaceStatus }) {
  const t = useT();
  return (
    <span
      className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${BADGE[status]}`}
    >
      {t.space[status]}
    </span>
  );
}

/** Whether a What-if path is a validated model's output or a rule-based rollout. */
export function SourceBadge({
  source,
  modelVersion,
}: {
  source: PredictionSource;
  modelVersion?: string | null;
}) {
  const t = useT();
  return (
    <span
      title={modelVersion ?? undefined}
      className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold text-ink ${
        source === "validated_model" ? "border-action bg-selected" : "border-dashed border-rule bg-surface"
      }`}
    >
      {t.compare.sourceBadge[source]}
    </span>
  );
}

function outcomeNote(
  o: Outcome,
  observedAction: PredictionAction | undefined,
  t: TranslationDict,
  locale: Locale
): string {
  const parts: string[] = [];
  if (o.receiver) {
    const receiver = { ...o.receiver, label: playerLabel(o.receiver.label, locale) };
    parts.push(t.compare.receiver(playerName(receiver)));
  }
  if (o.mode !== "actual" && o.mode === observedAction) {
    parts.push(t.compare.realAlso(t.action[o.mode]));
  }
  return parts.join(" · ");
}

function OutcomeDetails({ o, observedAction }: { o: Outcome; observedAction?: PredictionAction }) {
  const t = useT();
  const locale = useLocale();
  if (!o.spacing) return <span className="text-lg font-semibold tabular-nums text-ink">–</span>;
  const mean = o.spacing.meanNearest;
  const note = outcomeNote(o, observedAction, t, locale);
  return (
    <>
      <span className="text-lg font-semibold tabular-nums text-ink">{formatM(mean)}</span>
      <span className="flex min-h-6 flex-wrap items-center gap-1">
        <SpaceBadge status={teamStatus(mean)} />
        {o.widest && (
          <span className="whitespace-nowrap text-xs font-semibold text-ink underline underline-offset-2">
            {t.compare.widest}
          </span>
        )}
      </span>
      {/* 0 to COMPARE_MAX_M (4.5 m) in centimetres, with ticks at 2.0 and 2.7 m. */}
      <svg viewBox="0 0 450 24" preserveAspectRatio="none" className="h-2.5 w-full" aria-hidden="true">
        <rect width="450" height="24" fill="var(--rule)" />
        <rect width={Math.min(450, toCm(mean))} height="24" fill="var(--bar)" />
        <path d="M200 0V24M270 0V24" stroke="var(--surface)" strokeWidth="4" />
      </svg>
      <span className="text-sm font-medium tabular-nums text-ink">{formatDeltaText(o, t)}</span>
      <span className="text-xs tabular-nums text-muted">
        {t.compare.mostOpen(
          playerLabel(o.spacing.mostOpen.player.label, locale),
          formatM(o.spacing.mostOpen.distance)
        )}
      </span>
      {note && <span className="text-xs text-muted">{note}</span>}
    </>
  );
}

export function WhatIfComparisonStrip({
  comparison,
  mode,
  observedAction,
  onSelect,
  actions,
}: WhatIfComparisonStripProps) {
  const t = useT();
  return (
    <section aria-labelledby="compare-title" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="compare-title" className="subheading min-w-0 text-base text-ink">
          {t.compare.title}{" "}
          <span className="text-sm font-normal tabular-nums text-muted">{t.compare.from(formatMs(comparison.anchorMs))}</span>{" "}
          {comparison.source && (
            <SourceBadge source={comparison.source} modelVersion={comparison.modelVersion} />
          )}
        </h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <p className="mt-1 text-sm tabular-nums text-ink">{formatComparisonHeadline(comparison, t)}</p>
      <div role="group" aria-label={t.compare.groupAria} className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {comparison.outcomes.map((o) => {
          const selected = mode === o.mode;
          return (
            <button
              key={o.mode}
              type="button"
              aria-pressed={selected}
              disabled={!o.spacing}
              onClick={() => onSelect(o.mode)}
              className={`flex min-w-0 flex-col gap-1.5 rounded border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${
                selected ? "border-action bg-selected ring-1 ring-action" : "border-rule bg-surface"
              }`}
            >
              <span className="flex w-full items-center gap-1.5 text-sm font-semibold text-ink">
                {o.mode === "actual" ? (
                  <Eye className="h-4 w-4 flex-none" aria-hidden="true" />
                ) : (
                  <ActionGlyph action={o.mode} />
                )}
                <span className="min-w-0 flex-1">
                  {t.mode[o.mode]}{" "}
                  <span className="whitespace-nowrap text-xs font-normal text-muted">{t.compare.plusOneSec}</span>
                </span>
                {selected && <Check className="h-4 w-4 flex-none" aria-hidden="true" />}
              </span>
              {!comparison.source && o.source && (
                <span>
                  <SourceBadge source={o.source} modelVersion={o.modelVersion} />
                </span>
              )}
              <OutcomeDetails o={o} observedAction={observedAction} />
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">
        {t.compare.disclaimer}
      </p>
    </section>
  );
}
