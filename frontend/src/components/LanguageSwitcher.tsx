import React from "react";
import { ChevronDown, Globe } from "lucide-react";
import { LOCALES, useI18n, type Locale } from "../lib/i18n";

interface LanguageSwitcherProps {
  /** Compact inline pill for desktop headers; full labeled row inside mobile menus. */
  variant?: "header" | "studio";
  onChange?: () => void;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  variant = "header",
  onChange,
}) => {
  const { locale, localeMeta, setLocale, t } = useI18n();

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setLocale(e.target.value as Locale);
    onChange?.();
  };

  if (variant === "studio") {
    return (
      <label className="relative flex min-h-11 items-center gap-2 rounded border border-rule bg-surface px-2.5 text-ink hover:bg-selected focus-within:outline-3 focus-within:outline-[#f58233] focus-within:outline-offset-2 max-lg:w-full max-lg:justify-between max-lg:px-3">
        <span className="inline-flex items-center gap-1.5 text-muted">
          <Globe size={16} aria-hidden="true" />
          <span className="text-[15px] text-ink lg:sr-only">{t("lang.label")}</span>
        </span>
        <span className="inline-flex items-center gap-1 font-[550] text-sm">
          <span className="lg:inline max-lg:hidden">{localeMeta.shortLabel}</span>
          <span className="max-lg:inline lg:hidden text-[15px]">{localeMeta.label}</span>
          <ChevronDown size={14} className="text-muted" aria-hidden="true" />
        </span>
        <select
          value={locale}
          onChange={handleChange}
          aria-label={t("lang.label")}
          title={t("lang.label")}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {LOCALES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <label className="relative inline-flex min-h-11 items-center gap-1.5 rounded px-1.5 font-[550] text-ink hover:text-muted focus-within:outline-3 focus-within:outline-[#f58233] focus-within:outline-offset-2">
      <Globe size={16} className="text-muted" aria-hidden="true" />
      <span className="text-sm max-sm:text-[13px]">{localeMeta.shortLabel}</span>
      <ChevronDown size={14} className="text-muted max-sm:hidden" aria-hidden="true" />
      <select
        value={locale}
        onChange={handleChange}
        aria-label={t("lang.label")}
        title={t("lang.label")}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {LOCALES.map((item) => (
          <option key={item.code} value={item.code}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
};
