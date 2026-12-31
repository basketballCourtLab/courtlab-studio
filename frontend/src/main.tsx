import { StrictMode, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import koKR from "@astryxdesign/core/locales/ko-KR.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { currentTheme, initTheme, subscribeTheme } from "./lib/theme";
import App from "./App";

document.documentElement.lang = "ko";
initTheme();

const MESSAGES = { "ko-KR": koKR };

/** Keeps Astryx components in Korean and in the light or dark mode the reader picked. */
function AstryxProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeTheme, currentTheme);
  return (
    <InternationalizationProvider locale="ko-KR" messages={MESSAGES}>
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
