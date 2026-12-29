import React from "react";
import { useI18n } from "../lib/i18n";
import type { SessionScore } from "../lib/session";

/** Correct calls, streak and best streak on one line. Nothing until the first call. */
export const ScoreBadge: React.FC<{ score: SessionScore; className?: string }> = ({ score, className = "" }) => {
  const { t } = useI18n();
  if (score.total === 0) return null;
  const items = [
    { label: t("play.sessionCorrect"), value: `${score.correct}/${score.total}` },
    { label: t("play.sessionStreak"), value: score.streak },
    { label: t("play.sessionBest"), value: score.best, extra: true },
  ];
  return (
    <ul
      aria-label={t("play.sessionAria")}
      className={`items-center gap-x-3 text-[13px] leading-5 whitespace-nowrap text-muted tabular-nums ${className}`}
    >
      {items.map(({ label, value, extra }) => (
        <li key={label} className={extra ? "short:hidden" : ""}>
          {label} <span className="font-[650] text-ink">{value}</span>
        </li>
      ))}
    </ul>
  );
};
