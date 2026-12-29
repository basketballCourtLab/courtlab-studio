import React from "react";
import type { HealthResponse, StatsSummaryResponse } from "../types/studio";
import type { LatencySnapshot } from "../api/client";
import { useI18n } from "../lib/i18n";
import { formatPct } from "../lib/spacing";

interface StatusBarProps {
  health: HealthResponse | null;
  stats: StatsSummaryResponse | null;
  latency: LatencySnapshot;
  activeJobTitle: string | null;
  errorMsg: string | null;
}

export const StatusBar: React.FC<StatusBarProps> = ({ health, stats, latency, activeJobTitle, errorMsg }) => {
  const { t } = useI18n();
  const missingRate = stats?.missing_history_rate ?? stats?.missing_future_rate ?? null;
  const source = activeJobTitle
    ? t("status.imported", { title: activeJobTitle })
    : health?.is_synthetic
      ? t("status.sample")
      : t("status.real");

  const shortcuts: [string, string][] = [
    ["Space", t("status.shortcut.space")],
    ["← →", t("status.shortcut.arrows")],
    ["1–4", t("status.shortcut.modes")],
    ["F", t("status.shortcut.hide")],
  ];

  return (
    <footer className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-x-5 border-t border-rule bg-surface px-5 py-1 text-[13px] text-muted tabular-nums max-lg:min-h-7 max-lg:px-4 max-lg:py-0.5 max-lg:text-xs short:hidden short:has-[[role=alert]]:flex">
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 max-lg:w-full max-lg:justify-between max-lg:gap-x-3">
        <span className="max-lg:min-w-0 max-lg:flex-1 max-lg:truncate">{source}</span>
        {health?.read_only && (
          <span className="font-semibold whitespace-nowrap text-ink" title={t("readOnly.notice")}>
            {t("readOnly.badge")}
          </span>
        )}
        <span>{t("status.playsCount", { count: stats?.total_scenes ?? health?.scene_count ?? "–" })}</span>
        <span className={missingRate !== null && missingRate > 0.08 ? "font-semibold text-warn" : ""}>
          {t("status.notSeen", { pct: formatPct(missingRate, 1) })}
        </span>
        {health?.model_checkpoint && <span className="hidden truncate xl:inline">{health.model_checkpoint}</span>}
        {errorMsg && (
          <span role="alert" className="font-semibold text-danger max-lg:w-full">
            {errorMsg}
          </span>
        )}
      </div>
      <div className="flex items-center gap-x-5 max-lg:hidden">
        <span title={t("status.apiTitle")}>
          {t("status.api", { ms: latency.p95Ms !== null ? `${latency.p95Ms.toFixed(0)} ms` : "–" })}
          {latency.lastServerMs !== null && `, ${t("status.server", { ms: latency.lastServerMs.toFixed(1) })}`}
        </span>
        <span className="hidden gap-x-4 xl:flex">
          {shortcuts.map(([key, what]) => (
            <span key={key}>
              <kbd className="font-sans font-semibold text-ink">{key}</kbd> {what}
            </span>
          ))}
        </span>
      </div>
    </footer>
  );
};
