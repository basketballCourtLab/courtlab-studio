import React from "react";
import { ChartNoAxesColumn, List } from "lucide-react";

export type StudioPanel = "plays" | "court" | "numbers";

const CourtIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="2" y="5" width="20" height="14" rx="1.5" />
    <path d="M12 5v14M2 9.5h4v5H2M22 9.5h-4v5h4" />
  </svg>
);

const TABS: { panel: StudioPanel; label: string; icon: React.ReactNode }[] = [
  { panel: "plays", label: "Plays", icon: <List size={20} aria-hidden="true" /> },
  { panel: "court", label: "Court", icon: <CourtIcon /> },
  { panel: "numbers", label: "Numbers", icon: <ChartNoAxesColumn size={20} aria-hidden="true" /> },
];

/** Switches between the three studio panels where they do not fit side by side. Hidden from 1024px up. */
export const StudioTabs: React.FC<{ panel: StudioPanel; onPick: (panel: StudioPanel) => void }> = ({ panel, onPick }) => (
  <nav className="studio-tabs" aria-label="Studio panels">
    {TABS.map((tab) => (
      <button
        key={tab.panel}
        type="button"
        aria-pressed={panel === tab.panel}
        onClick={() => onPick(tab.panel)}
        className="pick px-1!"
      >
        {tab.icon}
        {tab.label}
      </button>
    ))}
  </nav>
);
