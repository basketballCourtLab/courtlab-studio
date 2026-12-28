import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { en, type TranslationDict, type TranslationKey } from "./locales/en";
import { ko } from "./locales/ko";
import { es } from "./locales/es";
import { ja } from "./locales/ja";
import { zh } from "./locales/zh";

export type Locale = "en" | "ko" | "es" | "ja" | "zh";
export type { TranslationKey };

export interface LocaleMeta {
  code: Locale;
  label: string;
  shortLabel: string;
}

export const LOCALES: readonly LocaleMeta[] = [
  { code: "en", label: "English", shortLabel: "EN" },
  { code: "ko", label: "한국어", shortLabel: "KO" },
  { code: "es", label: "Español", shortLabel: "ES" },
  { code: "ja", label: "日本語", shortLabel: "JA" },
  { code: "zh", label: "中文", shortLabel: "ZH" },
] as const;

const DICTIONARIES: Record<Locale, TranslationDict> = { en, ko, es, ja, zh };

export const ALL_DEFAULT_DEMO_QUESTIONS = new Set(
  LOCALES.map((l) => DICTIONARIES[l.code]["telemetry.defaultQuestion"])
);

const STORAGE_KEY = "courtlab.locale";

function isLocale(value: string | null): value is Locale {
  return value === "en" || value === "ko" || value === "es" || value === "ja" || value === "zh";
}

function readStoredLocale(): Locale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return isLocale(raw) ? raw : "en";
  } catch {
    return "en";
  }
}

export type TranslateVars = Record<string, string | number>;
export type TranslateFn = (key: TranslationKey, vars?: TranslateVars) => string;

function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  );
}

interface I18nContextValue {
  locale: Locale;
  localeMeta: LocaleMeta;
  setLocale: (next: Locale) => void;
  t: TranslateFn;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  localeMeta: LOCALES[0],
  setLocale: () => {},
  t: (key, vars) => interpolate(en[key], vars),
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Always default to English unless the user explicitly persisted a choice.
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage may be unavailable
    }
  }, []);

  const t = useCallback<TranslateFn>(
    (key, vars) => interpolate(DICTIONARIES[locale][key] ?? en[key], vars),
    [locale]
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", t("meta.description"));
  }, [locale, t]);

  const localeMeta = useMemo(
    () => LOCALES.find((l) => l.code === locale) ?? LOCALES[0],
    [locale]
  );

  const value = useMemo(
    () => ({ locale, localeMeta, setLocale, t }),
    [locale, localeMeta, setLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
