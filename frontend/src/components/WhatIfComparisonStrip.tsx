import type { ReactNode } from "react";
import { Check, Eye } from "lucide-react";
import type { PredictionAction } from "../types/api";
import { formatMs } from "../lib/sync";
import {
  ACTION_LABELS,
  comparisonHeadline,
  deltaText,
  formatM,
  MODE_TITLES,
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
  "여유 있음": "border-action bg-action text-on-action",
  "보통": "border-rule bg-surface text-ink",
  "막힘": "border-dashed border-ink bg-ground text-ink",
};

export function SpaceBadge({ status }: { status: SpaceStatus }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${BADGE[status]}`}
    >
      {status}
    </span>
  );
}

function outcomeNote(o: Outcome, observedAction?: PredictionAction): string {
  const parts: string[] = [];
  if (o.receiver) parts.push(`받는 선수: ${playerName(o.receiver)}`);
  if (o.mode !== "actual" && o.mode === observedAction) {
    parts.push(`실제 선택도 ${ACTION_LABELS[o.mode]} · 규칙으로 계산한 경로`);
  }
  return parts.join(" · ");
}

function OutcomeDetails({ o, observedAction }: { o: Outcome; observedAction?: PredictionAction }) {
  if (!o.spacing) return <span className="text-lg font-semibold tabular-nums text-ink">–</span>;
  const mean = o.spacing.meanNearest;
  const note = outcomeNote(o, observedAction);
  return (
    <>
      <span className="text-lg font-semibold tabular-nums text-ink">{formatM(mean)}</span>
      <span className="flex min-h-6 flex-wrap items-center gap-1">
        <SpaceBadge status={teamStatus(mean)} />
        {o.widest && (
          <span className="whitespace-nowrap text-xs font-semibold text-ink underline underline-offset-2">
            가장 여유
          </span>
        )}
      </span>
      {/* 0 to COMPARE_MAX_M (4.5 m) in centimetres, with ticks at 2.0 and 2.7 m. */}
      <svg viewBox="0 0 450 24" preserveAspectRatio="none" className="h-2.5 w-full" aria-hidden="true">
        <rect width="450" height="24" fill="var(--rule)" />
        <rect width={Math.min(450, toCm(mean))} height="24" fill="var(--bar)" />
        <path d="M200 0V24M270 0V24" stroke="var(--surface)" strokeWidth="4" />
      </svg>
      <span className="text-sm font-medium tabular-nums text-ink">{deltaText(o)}</span>
      <span className="text-xs tabular-nums text-muted">
        최대 여유: {o.spacing.mostOpen.player.label} · {formatM(o.spacing.mostOpen.distance)}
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
  return (
    <section aria-labelledby="compare-title" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="compare-title" className="subheading text-base text-ink">
          1초 뒤, 수비와 얼마나 떨어질까?{" "}
          <span className="text-sm font-normal tabular-nums text-muted">기준 {formatMs(comparison.anchorMs)}</span>
        </h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <p className="mt-1 text-sm tabular-nums text-ink">{comparisonHeadline(comparison)}</p>
      <div role="group" aria-label="1초 뒤 결과 비교" className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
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
                  {MODE_TITLES[o.mode]}{" "}
                  <span className="whitespace-nowrap text-xs font-normal text-muted">(+1.0초)</span>
                </span>
                {selected && <Check className="h-4 w-4 flex-none" aria-hidden="true" />}
              </span>
              <OutcomeDetails o={o} observedAction={observedAction} />
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">
        득점 확률이나 ‘정답’이 아닌 수비 거리 기준 공간 비교입니다. 공격수 5명의 최근접 수비 거리 평균 기준: 여유 있음 ≥ 2.7 m · 보통 2.0–2.7 m · 막힘 &lt; 2.0 m (가정 경로는 규칙 기반 실험 시나리오)
      </p>
    </section>
  );
}
