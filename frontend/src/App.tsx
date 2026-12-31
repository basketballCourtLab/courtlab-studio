import React, { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "./api/client";
import { useT } from "./i18n";
import { buildJobUrl, navigate, useRoute } from "./lib/router";
import { JobDetailPage } from "./pages/JobDetailPage";
import { JobsPage } from "./pages/JobsPage";
import { PublicLandingPage } from "./pages/PublicLandingPage";
import type { User } from "./types/api";

export default function App(): React.ReactElement {
  const t = useT();
  const route = useRoute();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  /** Job URL a signed-out visitor asked for; kept while they switch demos. */
  const [returnTo, setReturnTo] = useState<string | null>(null);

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
    if (!authLoading && !user && route.name === "job-detail") {
      setReturnTo(buildJobUrl(route.jobId, { sceneId: route.sceneId, tMs: route.tMs }));
    }
  }, [authLoading, user, route]);

  const handleLoggedIn = useCallback(
    (loggedInUser: User) => {
      setUser(loggedInUser);
      if (returnTo) {
        setReturnTo(null);
        navigate(returnTo, { replace: true });
      } else if (route.name === "login") {
        navigate("/", { replace: true });
      }
    },
    [returnTo, route.name]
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

  if (!user || route.name === "demo") {
    const demoRoute = route.name === "demo" ? route : null;
    return (
      <PublicLandingPage
        user={user}
        initialDemoId={demoRoute?.demoId ?? null}
        initialSceneId={demoRoute?.sceneId ?? null}
        initialTMs={demoRoute?.tMs ?? null}
        autoFocusLogin={!user && route.name === "login"}
        returnToNotice={!user && returnTo !== null}
        onLoggedIn={handleLoggedIn}
        onLogout={handleLogout}
      />
    );
  }

  if (route.name === "job-detail") {
    return (
      <JobDetailPage
        jobId={route.jobId}
        initialSceneId={route.sceneId}
        initialTMs={route.tMs}
        user={user}
        onLogout={handleLogout}
        onUnauthenticated={handleUnauthenticated}
      />
    );
  }

  return (
    <JobsPage
      user={user}
      onLogout={handleLogout}
      onUnauthenticated={handleUnauthenticated}
    />
  );
}
