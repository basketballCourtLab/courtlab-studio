import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { initTheme } from "./lib/theme";

// Two pages, so the path is enough: no router.
const isStudio = window.location.pathname.replace(/\/+$/, "") === "/studio";
const Page = isStudio
  ? lazy(() => import("./App"))
  : lazy(() => import("./PlayPage").then((m) => ({ default: m.PlayPage })));

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  </StrictMode>
);
