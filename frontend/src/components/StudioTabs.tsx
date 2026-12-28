import React from "react";
import { ChartNoAxesColumn, List } from "lucide-react";
import { useI18n, type TranslationKey } from "../lib/i18n";

export type StudioPanel = "plays" | "court" | "numbers";

const CourtIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="2" y="5" width="20" height="14" rx="1.5" />
    <path d="M12 5v14M2 9.5h4v5H2M22 9.5h-4v5h4" />
  </svg>
);

const TABS: { panel: StudioPanel; labelKey: TranslationKey; icon: React.ReactNode }[] = [
  { panel: "plays", labelKey: "tabs.plays", icon: <List size={20} aria-hidden="true" /> },
  { panel: "court", labelKey: "tabs.court", icon: <CourtIcon /> },
  { panel: "numbers", labelKey: "tabs.numbers", icon: <ChartNoAxesColumn size={20} aria-hidden="true" /> },
];

/** Switches between the three studio panels where they do not fit side by side. Hidden from 1024px up. */
export const StudioTabs: React.FC<{ panel: StudioPanel; onPick: (panel: StudioPanel) => void }> = ({ panel, onPick }) => {
  const { t } = useI18n();
  return (
    <nav className="studio-tabs" aria-label={t("tabs.aria")}>
      {TABS.map((tab) => (
        <button
          key={tab.panel}
          type="button"
          aria-pressed={panel === tab.panel}
          onClick={() => onPick(tab.panel)}
          className="pick px-1!"
        >
          {tab.icon}
          <span className="truncate max-w-full">{t(tab.labelKey)}</span>
        </button>
      ))}
    </nav>
  );
};
