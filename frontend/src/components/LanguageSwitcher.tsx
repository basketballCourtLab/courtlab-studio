import { ChevronDown, Globe } from "lucide-react";
import { LOCALE_ORDER, LOCALES, setLocale, useLocale, useT, type Locale } from "../i18n";

/** A visible pill under a transparent native select, which supplies the menu and keyboard support. */
export function LanguageSwitcher() {
  const locale = useLocale();
  const t = useT();
  return (
    <span className="relative inline-flex h-9 flex-none items-center gap-1 rounded border border-rule px-2 text-sm font-semibold text-ink hover:bg-selected has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#f58233]">
      <Globe className="h-4 w-4 max-sm:hidden" aria-hidden="true" />
      <span aria-hidden="true">{LOCALES[locale].short}</span>
      <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
      <select
        aria-label={t.header.language}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        className="absolute inset-x-0 -inset-y-[5px] min-h-[44px] w-full cursor-pointer appearance-none text-base opacity-0"
      >
        {LOCALE_ORDER.map((code) => (
          <option key={code} value={code} lang={code}>
            {LOCALES[code].nativeName}
          </option>
        ))}
      </select>
    </span>
  );
}
