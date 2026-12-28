import React, { useState } from "react";
import { Moon, Pause, Play, RotateCcw, Sun } from "lucide-react";
import type { HealthResponse } from "../types/studio";
import { currentTheme, setTheme } from "../lib/theme";
import { Logo } from "./Court";

interface TopBarProps {
  health: HealthResponse | null;
  activeJobTitle: string | null;
  demoRemainingSec: number;
  demoRunning: boolean;
  onToggleDemoTimer: () => void;
  onResetDemoTimer: () => void;
  fanMode: boolean;
  onToggleFanMode: () => void;
  onOpenImport: () => void;
  reviewCount: number;
  onOpenReviews: () => void;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const iconButton = "flex h-10 w-8 items-center justify-center text-muted hover:text-ink";

export const TopBar: React.FC<TopBarProps> = ({
  health,
  activeJobTitle,
  demoRemainingSec,
  demoRunning,
  onToggleDemoTimer,
  onResetDemoTimer,
  fanMode,
  onToggleFanMode,
  onOpenImport,
  reviewCount,
  onOpenReviews,
}) => {
  const [theme, pickTheme] = useState(currentTheme);
  const nextTheme = theme === "dark" ? "light" : "dark";
  const error = health?.benchmark?.top_ade_m;
  const timerTone = demoRemainingSec <= 30 ? "text-danger" : demoRemainingSec <= 60 ? "text-warn" : "";
  const source = activeJobTitle ? "Imported file" : health?.is_synthetic ? "Made-up sample plays" : "Real ACB plays";

  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-rule bg-surface px-5 py-2 text-[15px]">
      <div className="flex min-w-0 items-center gap-5">
        <a href="/" className="flex min-h-11 items-center" aria-label="CourtLab, play page">
          <Logo size={22} />
        </a>
        <span className="font-medium text-muted">Studio</span>
        {health && (
          <span className="hidden truncate text-sm text-muted xl:inline">
            {source}, model {health.model_name}
            {typeof error === "number" && `, ${error.toFixed(2)} m average error`}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-1 flex items-center" title="Demo timer: find a play, compare two moves and save a note in 3 minutes">
          <span className="mr-1.5 text-sm text-muted max-xl:sr-only">Demo</span>
          <span className={`w-9 font-semibold tabular-nums ${timerTone}`} role="timer">
            {formatTimer(demoRemainingSec)}
          </span>
          <button
            type="button"
            onClick={onToggleDemoTimer}
            className={iconButton}
            aria-label={demoRunning ? "Pause the demo timer" : "Start the demo timer"}
          >
            {demoRunning ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button type="button" onClick={onResetDemoTimer} className={iconButton} aria-label="Reset the demo timer">
            <RotateCcw size={16} />
          </button>
        </div>
        <button
          type="button"
          aria-pressed={fanMode}
          onClick={onToggleFanMode}
          className="btn aria-pressed:bg-selected"
          title="Shortcut: F"
        >
          {fanMode ? "Result hidden" : "Hide the result"}
        </button>
        <button type="button" onClick={onOpenImport} className="btn">
          Import JSON
        </button>
        <button type="button" onClick={onOpenReviews} className="btn">
          Saved notes <span className="text-muted tabular-nums">{reviewCount}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTheme(nextTheme);
            pickTheme(nextTheme);
          }}
          className="btn w-11 px-0!"
          title={`Use the ${nextTheme} theme`}
          aria-label={`Use the ${nextTheme} theme`}
        >
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </header>
  );
};
