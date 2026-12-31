import { useSyncExternalStore } from "react";
import { en } from "./en";
import { es } from "./es";
import { ja } from "./ja";
import { ko, type TranslationDict } from "./ko";
import { currentLocale, subscribeLocale, type Locale } from "./locale";
import { zh } from "./zh";

export {
  currentLocale,
  initLocale,
  LOCALE_ORDER,
  LOCALES,
  setLocale,
  subscribeLocale,
} from "./locale";
export type { Locale, LocaleMeta } from "./locale";
export type { TranslationDict } from "./ko";

export const DICTS: Record<Locale, TranslationDict> = { ko, en, es, ja, zh };

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, currentLocale);
}

export function useT(): TranslationDict {
  return DICTS[useLocale()];
}

/** Puts the page language, title and descriptions in the given locale. */
export function syncDocumentMeta(locale: Locale): void {
  const m = DICTS[locale].meta;
  const setContent = (selector: string, content: string) =>
    document.querySelector(selector)?.setAttribute("content", content);
  document.documentElement.lang = locale;
  document.title = m.title;
  setContent('meta[name="description"]', m.description);
  setContent('meta[property="og:title"]', m.ogTitle);
  setContent('meta[property="og:description"]', m.ogDescription);
}
