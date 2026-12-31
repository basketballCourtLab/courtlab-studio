import { StrictMode, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import koKR from "@astryxdesign/core/locales/ko-KR.generated.js";
import esES from "@astryxdesign/core/locales/es-ES.generated.js";
import jaJP from "@astryxdesign/core/locales/ja-JP.generated.js";
import zhCN from "@astryxdesign/core/locales/zh-CN.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { initLocale, LOCALES, syncDocumentMeta, useLocale } from "./i18n";
import { currentTheme, initTheme, subscribeTheme } from "./lib/theme";
import App from "./App";

const initialLocale = initLocale();
syncDocumentMeta(initialLocale);
initTheme();

/** English is bundled with Astryx. */
const ASTRYX_MESSAGES = { "ko-KR": koKR, "es-ES": esES, "ja-JP": jaJP, "zh-CN": zhCN };

/** Keeps Astryx components in the language and the light or dark mode the reader picked. */
function AstryxProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeTheme, currentTheme);
  const locale = useLocale();
  useEffect(() => syncDocumentMeta(locale), [locale]);
  return (
    <InternationalizationProvider locale={LOCALES[locale].bcp47} messages={ASTRYX_MESSAGES}>
      <Theme theme={neutralTheme} mode={mode}>
        {children}
      </Theme>
    </InternationalizationProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AstryxProvider>
      <App />
    </AstryxProvider>
  </StrictMode>
);
