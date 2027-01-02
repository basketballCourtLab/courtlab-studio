import React, { useCallback, useEffect, useReducer, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "./api/client";
import { useT } from "./i18n";
import { gameReducer, initialGameState } from "./lib/gameMachine";
import { buildGameUrl, buildJobUrl, buildQuarterUrl, navigate, useRoute } from "./lib/router";
import { DemoAnalysisPage } from "./pages/DemoAnalysisPage";
import { GamePage } from "./pages/GamePage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { JobsPage } from "./pages/JobsPage";
import { QuarterJobDetailPage } from "./pages/QuarterJobDetailPage";
import type { User } from "./types/api";

export default function App(): React.ReactElement {
  const t = useT();
  const route = useRoute();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  /** Job or quarter URL a signed-out visitor asked for; kept while they play or look at demos. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  /** Held here so the game survives a visit to the detailed analysis. */
  const [gameState, dispatchGame] = useReducer(gameReducer, initialGameState);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const status = await api.session();
        if (!cancelled) {
          setUser(status.authenticated ? status.user : null);
        }
      } catch {
        if (!cancelled) {
          setUser(null);
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authLoading && user && route.name === "login") {
      navigate("/", { replace: true });
    }
  }, [authLoading, user, route.name]);

  useEffect(() => {
    if (authLoading || user) return;
    if (route.name === "job-detail") {
      setReturnTo(buildJobUrl(route.jobId, { sceneId: route.sceneId, tMs: route.tMs }));
    } else if (route.name === "quarter-detail") {
      setReturnTo(buildQuarterUrl(route.quarterJobId, route.tMs));
    }
  }, [authLoading, user, route]);

  const handleLoggedIn = useCallback(
    (loggedInUser: User) => {
      setUser(loggedInUser);
      if (route.name === "jobs" && route.explicit) {
        // They signed in from the workspace, so they stay there.
        setReturnTo(null);
      } else if (returnTo) {
        setReturnTo(null);
        navigate(returnTo, { replace: true });
      } else if (route.name === "login") {
        navigate("/", { replace: true });
      }
    },
    [returnTo, route]
  );

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout network error and clear local session state
    }
    setUser(null);
    setReturnTo(null);
    navigate("/", { replace: true });
  }, []);

  const handleUnauthenticated = useCallback(() => {
    setUser(null);
  }, []);

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ground text-sm text-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-action" aria-hidden="true" />
        <span>{t.app.checkingSession}</span>
      </div>
    );
  }

  if (route.name === "analysis") {
    return (
      <DemoAnalysisPage
        user={user}
        initialDemoId={route.demoId}
        initialSceneId={route.sceneId}
        initialTMs={route.tMs}
        onLoggedIn={handleLoggedIn}
        onLogout={handleLogout}
      />
    );
  }

  // One element for guests and coaches, so signing in during a game keeps the game.
  const isCoachWorkspace = route.name === "jobs" && route.explicit === true;
  if (route.name === "game" || (!user && !isCoachWorkspace)) {
    return (
      <GamePage
        user={user}
        gameState={gameState}
        dispatchGame={dispatchGame}
        initialDemoId={route.name === "game" ? route.demoId : null}
        // By address, not `returnTo`: that one outlives the redirect and would reopen the dialog.
        autoFocusLogin={
          route.name === "login" ||
          route.name === "job-detail" ||
          route.name === "quarter-detail"
        }
        returnToNotice={returnTo !== null}
        onLoggedIn={handleLoggedIn}
        onLogout={handleLogout}
      />
    );
  }

  const gameReturnHref = gameState.activeDemoId ? buildGameUrl(gameState.activeDemoId) : "/play";

  if (user && route.name === "job-detail") {
    return (
      <JobDetailPage
        jobId={route.jobId}
        initialSceneId={route.sceneId}
        initialTMs={route.tMs}
        gameReturnHref={gameReturnHref}
        user={user}
        onLogout={handleLogout}
        onUnauthenticated={handleUnauthenticated}
      />
    );
  }

  if (user && route.name === "quarter-detail") {
    return (
      <QuarterJobDetailPage
        // A fresh page per job: no chunk or position carries over.
        key={route.quarterJobId}
        quarterJobId={route.quarterJobId}
        initialTMs={route.tMs}
        user={user}
        gameReturnHref={gameReturnHref}
        onLogout={handleLogout}
        onUnauthenticated={handleUnauthenticated}
      />
    );
  }

  return (
    <JobsPage
      user={user}
      gameReturnHref={gameReturnHref}
      onLoggedIn={handleLoggedIn}
      onLogout={handleLogout}
      onUnauthenticated={handleUnauthenticated}
    />
  );
}
