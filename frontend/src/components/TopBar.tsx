import React, { useState } from "react";
import { Ellipsis, Moon, NotebookPen, Pause, Play, RotateCcw, Sun } from "lucide-react";
import type { HealthResponse } from "../types/studio";
import { useI18n } from "../lib/i18n";
import { appPath } from "../lib/paths";
import { currentTheme, setTheme } from "../lib/theme";
import { Logo } from "./Court";
import { LanguageSwitcher } from "./LanguageSwitcher";

interface TopBarProps {
  health: HealthResponse | null;
  activeJobTitle: string | null;
  demoRemainingSec: number;
  demoRunning: boolean;
  onToggleDemoTimer: () => void;
  onResetDemoTimer: () => void;
  fanMode: boolean;
  onToggleFanMode: () => void;
  readOnly: boolean;
  onOpenImport: () => void;
  reviewCount: number;
  onOpenReviews: () => void;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const iconButton = "flex h-10 w-8 max-lg:size-11 items-center justify-center text-muted hover:text-ink";

export const TopBar: React.FC<TopBarProps> = ({
  health,
  activeJobTitle,
  demoRemainingSec,
  demoRunning,
  onToggleDemoTimer,
  onResetDemoTimer,
  fanMode,
  onToggleFanMode,
  readOnly,
  onOpenImport,
  reviewCount,
  onOpenReviews,
}) => {
  const { t } = useI18n();
  const [theme, pickTheme] = useState(currentTheme);
  const [menuOpen, setMenuOpen] = useState(false); // below 1024px only
  const nextTheme = theme === "dark" ? "light" : "dark";
  const themeLabel = nextTheme === "dark" ? t("studio.themeToDark") : t("studio.themeToLight");
  const error = health?.benchmark?.top_ade_m;
  const timerTone = demoRemainingSec <= 30 ? "text-danger" : demoRemainingSec <= 60 ? "text-warn" : "";
  const source = activeJobTitle
    ? t("studio.sourceImported")
    : health?.is_synthetic
      ? t("studio.sourceSample")
      : t("studio.sourceReal");

  return (
    <header
      onKeyDown={(e) => e.key === "Escape" && setMenuOpen(false)}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-rule bg-surface px-5 py-2 text-[15px] max-lg:relative max-lg:z-40 max-lg:flex-nowrap max-lg:gap-x-3 max-lg:py-1"
    >
      {menuOpen && (
        <div className="fixed inset-0 -z-10 lg:hidden" onClick={() => setMenuOpen(false)} aria-hidden="true" />
      )}
      <div className="flex min-w-0 items-center gap-5 max-lg:gap-3">
        <a href={appPath("")} className="flex min-h-11 items-center" aria-label={t("studio.logoAria")}>
          <Logo size={22} />
        </a>
        <span className={`font-medium text-muted whitespace-nowrap ${demoRunning ? "max-lg:hidden" : ""}`}>
          {t("studio.name")}
        </span>
        {demoRunning && (
          <span className={`font-semibold tabular-nums lg:hidden ${timerTone}`} aria-hidden="true">
            {formatTimer(demoRemainingSec)}
          </span>
        )}
        {health && (
          <span className="hidden truncate text-sm text-muted xl:inline">
            {t("studio.modelInfo", { source, model: health.model_name })}
            {typeof error === "number" && `, ${t("studio.modelError", { meters: error.toFixed(2) })}`}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 max-lg:flex-none max-lg:flex-nowrap">
        {/* In the bar on wide screens, in a menu under it on small ones */}
        <div
          id="studio-menu"
          className={`flex flex-wrap items-center gap-2 max-lg:absolute max-lg:top-full max-lg:right-0 max-lg:w-full max-lg:max-w-sm max-lg:flex-col max-lg:flex-nowrap max-lg:items-stretch max-lg:border-b max-lg:border-l max-lg:border-rule max-lg:bg-surface max-lg:p-4 ${
            menuOpen ? "" : "max-lg:hidden"
          }`}
        >
          <div className="mr-1 flex items-center max-lg:mr-0" title={t("studio.demoTitle")}>
            <span className="mr-1.5 text-sm text-muted max-lg:mr-auto max-lg:text-[15px] lg:max-xl:sr-only">
              {t("studio.demo")}
            </span>
            <span className={`w-9 font-semibold tabular-nums ${timerTone}`} role="timer">
              {formatTimer(demoRemainingSec)}
            </span>
            <button
              type="button"
              onClick={onToggleDemoTimer}
              className={iconButton}
              aria-label={demoRunning ? t("studio.demoPause") : t("studio.demoStart")}
            >
              {demoRunning ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button
              type="button"
              onClick={onResetDemoTimer}
              className={iconButton}
              aria-label={t("studio.demoReset")}
            >
              <RotateCcw size={16} />
            </button>
          </div>
          <button
            type="button"
            aria-pressed={fanMode}
            onClick={() => {
              onToggleFanMode();
              setMenuOpen(false);
            }}
            className="btn aria-pressed:bg-selected"
            title={t("studio.shortcutF")}
          >
            {fanMode ? t("studio.resultHidden") : t("studio.hideResult")}
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenImport();
              setMenuOpen(false);
            }}
            disabled={readOnly}
            title={readOnly ? t("readOnly.notice") : undefined}
            className="btn"
          >
            {t("studio.importJson")}
          </button>
          <LanguageSwitcher variant="studio" onChange={() => setMenuOpen(false)} />
        </div>
        <button type="button" onClick={onOpenReviews} className="btn max-lg:gap-1.5 max-lg:px-2.5">
          <NotebookPen size={18} className="lg:hidden" aria-hidden="true" />
          <span className="max-lg:sr-only">{t("studio.savedNotes")}</span>{" "}
          <span className="text-muted tabular-nums">{reviewCount}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTheme(nextTheme);
            pickTheme(nextTheme);
          }}
          className="btn w-11 px-0!"
          title={themeLabel}
          aria-label={themeLabel}
        >
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          className="btn w-11 px-0! aria-expanded:bg-selected lg:hidden"
          aria-expanded={menuOpen}
          aria-controls="studio-menu"
          aria-label={t("studio.more")}
        >
          <Ellipsis size={20} />
        </button>
      </div>
    </header>
  );
};
