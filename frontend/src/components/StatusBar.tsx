import React from "react";
import type { HealthResponse, StatsSummaryResponse } from "../types/studio";
import type { LatencySnapshot } from "../api/client";
import { formatPct } from "../lib/spacing";

interface StatusBarProps {
  health: HealthResponse | null;
  stats: StatsSummaryResponse | null;
  latency: LatencySnapshot;
  activeJobTitle: string | null;
  errorMsg: string | null;
}

const SHORTCUTS = [
  ["Space", "play"],
  ["← →", "0.2 s"],
  ["1–4", "view"],
  ["F", "hide result"],
];

export const StatusBar: React.FC<StatusBarProps> = ({ health, stats, latency, activeJobTitle, errorMsg }) => {
  const missingRate = stats?.missing_history_rate ?? stats?.missing_future_rate ?? null;
  const source = activeJobTitle
    ? `Imported: ${activeJobTitle}`
    : health?.is_synthetic
      ? "Made-up sample data"
      : "SkillCorner Open Data, ACB 2025–26";

  return (
    <footer className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-x-5 border-t border-rule bg-surface px-5 py-1 text-[13px] text-muted tabular-nums">
      <div className="flex min-w-0 flex-wrap items-center gap-x-5">
        <span>{source}</span>
        <span>{stats?.total_scenes ?? health?.scene_count ?? "–"} plays</span>
        <span className={missingRate !== null && missingRate > 0.08 ? "font-semibold text-warn" : ""}>
          {formatPct(missingRate, 1)} not seen
        </span>
        {health?.model_checkpoint && <span className="hidden truncate xl:inline">{health.model_checkpoint}</span>}
        {errorMsg && (
          <span role="alert" className="font-semibold text-danger">
            {errorMsg}
          </span>
        )}
      </div>
      <div className="flex items-center gap-x-5">
        <span title="95% of recent requests were faster than this">
          API {latency.p95Ms !== null ? `${latency.p95Ms.toFixed(0)} ms` : "–"}
          {latency.lastServerMs !== null && `, server ${latency.lastServerMs.toFixed(1)} ms`}
        </span>
        <span className="hidden gap-x-4 xl:flex">
          {SHORTCUTS.map(([key, what]) => (
            <span key={key}>
              <kbd className="font-sans font-semibold text-ink">{key}</kbd> {what}
            </span>
          ))}
        </span>
      </div>
    </footer>
  );
};
