export type Locale = "ko" | "en" | "es" | "ja" | "zh";

export interface LocaleMeta {
  code: Locale;
  nativeName: string;
  /** Shown in the header pill. */
  short: string;
  /** For Astryx and Intl. */
  bcp47: string;
}

export const LOCALE_ORDER: readonly Locale[] = ["ko", "en", "es", "ja", "zh"] as const;

export const LOCALES: Record<Locale, LocaleMeta> = {
  ko: { code: "ko", nativeName: "한국어", short: "KO", bcp47: "ko-KR" },
  en: { code: "en", nativeName: "English", short: "EN", bcp47: "en" },
  es: { code: "es", nativeName: "Español", short: "ES", bcp47: "es-ES" },
  ja: { code: "ja", nativeName: "日本語", short: "JA", bcp47: "ja-JP" },
  zh: { code: "zh", nativeName: "中文", short: "ZH", bcp47: "zh-CN" },
};

const KEY = "courtlab.locale";
const DEFAULT_LOCALE: Locale = "ko";

function savedLocale(): Locale {
  try {
    const value = localStorage.getItem(KEY);
    return LOCALE_ORDER.find((code) => code === value) ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE; // storage can be blocked
  }
}

/** Held here as well as in storage, so switching works when storage is blocked. */
let activeLocale: Locale = DEFAULT_LOCALE;

const listeners = new Set<() => void>();

export function currentLocale(): Locale {
  return activeLocale;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLocale(next: Locale): void {
  activeLocale = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // the choice then lasts until the page is reloaded
  }
  listeners.forEach((listener) => listener());
}

/** Restores the saved choice. The browser language is deliberately not consulted. */
export function initLocale(): Locale {
  activeLocale = savedLocale();
  listeners.forEach((listener) => listener());
  return activeLocale;
}
