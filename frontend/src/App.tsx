import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, subscribeLatency, type LatencySnapshot } from "./api/client";
import { useI18n } from "./lib/i18n";
import { errorText } from "./lib/serverCopy";
import {
  ANCHOR_TIMELINE_IDX,
  TOTAL_TIMELINE_STEPS,
  computeSpacingMetrics,
  formatTimeOffset,
  getFrameForMode,
  modeLabel,
  timelineIdxToFutureStep,
} from "./lib/spacing";
import type {
  ActionKey,
  FiltersResponse,
  HealthResponse,
  JobRecord,
  LayerToggles,
  ReviewRecord,
  SceneDetail,
  SceneFilterParams,
  SceneSummary,
  SimilarMatch,
  SpatialEventPoint,
  StatsSummaryResponse,
  ViewMode,
} from "./types/studio";
import { TopBar } from "./components/TopBar";
import { SceneExplorer } from "./components/SceneExplorer";
import { CourtStage } from "./components/CourtStage";
import { TelemetryPanel } from "./components/TelemetryPanel";
import { StatusBar } from "./components/StatusBar";
import { JobImportModal } from "./components/JobImportModal";
import { ReviewDrawer } from "./components/ReviewDrawer";
import { StudioTabs, type StudioPanel } from "./components/StudioTabs";

const DEMO_DURATION_SEC = 180;

const DEFAULT_FILTERS: SceneFilterParams = {
  game_id: "",
  action: "",
  period: "",
  has_screen: null,
  sort_by: "default",
  job_id: "",
  limit: 250,
};

export const App: React.FC = () => {
  const { t } = useI18n();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [filtersMeta, setFiltersMeta] = useState<FiltersResponse | null>(null);
  const [filters, setFilters] = useState<SceneFilterParams>(DEFAULT_FILTERS);
  const [activeJobTitle, setActiveJobTitle] = useState<string | null>(null);

  const [scenes, setScenes] = useState<SceneSummary[]>([]);
  const [totalScenes, setTotalScenes] = useState(0);
  const [stats, setStats] = useState<StatsSummaryResponse | null>(null);
  const [eventPoints, setEventPoints] = useState<SpatialEventPoint[]>([]);
  const [listLoading, setListLoading] = useState(true);

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [sceneDetail, setSceneDetail] = useState<SceneDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [similarMatches, setSimilarMatches] = useState<SimilarMatch[]>([]);
  const [similarLoading, setSimilarLoading] = useState(false);

  // Below 1024px only one panel shows at a time
  const [panel, setPanel] = useState<StudioPanel>("court");

  // Studio playback & visual layers
  const [mode, setMode] = useState<ViewMode>("drive");
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<ViewMode>("pass");
  const [timelineIdx, setTimelineIdx] = useState(ANCHOR_TIMELINE_IDX);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1>(1);
  const [layers, setLayers] = useState<LayerToggles>({
    history: true,
    multiMode: false,
    actorProbs: true,
    nearestDefender: true,
    mostOpen: true,
  });

  // Fan mode ("Hide the result")
  const [fanMode, setFanMode] = useState(false);
  const [fanGuess, setFanGuess] = useState<ActionKey | null>(null);
  const [fanRevealed, setFanRevealed] = useState(false);

  // 3-Minute Demo Timer
  const [demoRemainingSec, setDemoRemainingSec] = useState(DEMO_DURATION_SEC);
  const [demoRunning, setDemoRunning] = useState(false);

  // Modals / Reviews / Latency / Errors
  const [importOpen, setImportOpen] = useState(false);
  const [reviewDrawerOpen, setReviewDrawerOpen] = useState(false);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [latency, setLatency] = useState<LatencySnapshot>({
    p95Ms: null,
    lastMs: null,
    lastServerMs: null,
    sampleCount: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const listReqSeq = useRef(0);
  const detailReqSeq = useRef(0);
  const similarReqSeq = useRef(0);

  const showToast = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    setToast({ text, kind });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 2800);
  }, []);

  useEffect(() => {
    document.title = t("title.studio");
  }, [t]);

  // Latency subscription
  useEffect(() => subscribeLatency(setLatency), []);

  // Initial bootstrap: health, filters, reviews
  useEffect(() => {
    Promise.all([
      api.getHealth().then(setHealth),
      api.getFilters().then(setFiltersMeta),
      api.listReviews().then((list) => setReviews(Array.isArray(list) ? list : [])),
    ]).catch((err) => {
      setErrorMsg(t("error.studioLoad", { msg: errorText(t, err, "error.noAnswer") }));
    });
  }, [t]);

  // Refresh filter options when switching between default dataset and an uploaded job
  useEffect(() => {
    api
      .getFilters(filters.job_id || undefined)
      .then(setFiltersMeta)
      .catch(() => {});
  }, [filters.job_id]);

  // Load filtered scenes, stats, and spatial events
  useEffect(() => {
    const seq = ++listReqSeq.current;
    setListLoading(true);
    setErrorMsg(null);

    Promise.all([
      api.getScenes(filters),
      api.getStatsSummary(filters),
      api.getSpatialEvents(filters),
    ])
      .then(([sceneRes, statsRes, evRes]) => {
        if (seq !== listReqSeq.current) return;
        setScenes(sceneRes.items ?? []);
        setTotalScenes(sceneRes.total ?? 0);
        setStats(statsRes);
        setEventPoints(evRes.points ?? []);
        setSelectedSceneId((prev) => {
          if (prev && sceneRes.items.some((s) => s.id === prev)) return prev;
          return sceneRes.items[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (seq !== listReqSeq.current) return;
        setErrorMsg(errorText(t, err, "error.listLoad"));
      })
      .finally(() => {
        if (seq === listReqSeq.current) setListLoading(false);
      });
  }, [filters]);

  // Load selected scene detail + similar real cases
  useEffect(() => {
    if (!selectedSceneId) {
      setSceneDetail(null);
      setSimilarMatches([]);
      return;
    }

    const dSeq = ++detailReqSeq.current;
    setDetailLoading(true);
    setPlaying(false);
    setTimelineIdx(ANCHOR_TIMELINE_IDX);
    setFanGuess(null);
    setFanRevealed(false);

    api
      .getSceneDetail(selectedSceneId, filters.job_id || undefined)
      .then((detail) => {
        if (dSeq !== detailReqSeq.current) return;
        setSceneDetail(detail);
        setErrorMsg(null);
      })
      .catch((err) => {
        if (dSeq !== detailReqSeq.current) return;
        setErrorMsg(errorText(t, err, "error.playLoad"));
      })
      .finally(() => {
        if (dSeq === detailReqSeq.current) setDetailLoading(false);
      });

    // Skip similar search if viewing uploaded job scenes (may not exist in main index)
    if (filters.job_id) {
      setSimilarMatches([]);
      setSimilarLoading(false);
      return;
    }

    const sSeq = ++similarReqSeq.current;
    setSimilarLoading(true);
    api
      .getSimilarScenes(selectedSceneId, 3, true)
      .then((res) => {
        if (sSeq !== similarReqSeq.current) return;
        setSimilarMatches(res.matches ?? []);
      })
      .catch(() => {
        if (sSeq !== similarReqSeq.current) return;
        setSimilarMatches([]);
      })
      .finally(() => {
        if (sSeq === similarReqSeq.current) setSimilarLoading(false);
      });
  }, [selectedSceneId, filters.job_id]);

  // Playback loop (5Hz -> 200ms per frame at 1x)
  useEffect(() => {
    if (!playing) return;
    const intervalMs = speed === 1 ? 200 : 400;
    const id = window.setInterval(() => {
      setTimelineIdx((prev) => {
        if (prev >= TOTAL_TIMELINE_STEPS - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, speed]);

  // 3-minute demo timer loop
  useEffect(() => {
    if (!demoRunning) return;
    const id = window.setInterval(() => {
      setDemoRemainingSec((prev) => {
        if (prev <= 1) {
          setDemoRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [demoRunning]);

  // Toggle Fan Mode
  const handleToggleFanMode = useCallback(() => {
    setFanMode((prev) => {
      const next = !prev;
      if (next) {
        setFanGuess(null);
        setFanRevealed(false);
        setPlaying(false);
        setTimelineIdx(ANCHOR_TIMELINE_IDX);
        if (mode === "actual") setMode("drive");
      }
      return next;
    });
  }, [mode]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (importOpen || reviewDrawerOpen) return;

      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => {
          if (!p && timelineIdx >= TOTAL_TIMELINE_STEPS - 1) {
            setTimelineIdx(0);
          }
          return !p;
        });
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPlaying(false);
        setTimelineIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPlaying(false);
        setTimelineIdx((prev) => Math.min(TOTAL_TIMELINE_STEPS - 1, prev + 1));
      } else if (e.key === "1") {
        setMode("actual");
      } else if (e.key === "2") {
        setMode("pass");
      } else if (e.key === "3") {
        setMode("drive");
      } else if (e.key === "4") {
        setMode("shot");
      } else if (e.key.toLowerCase() === "f") {
        handleToggleFanMode();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importOpen, reviewDrawerOpen, timelineIdx, handleToggleFanMode]);

  // Real-time spacing metrics computation for current frame
  const currentMetrics = useMemo(() => {
    if (!sceneDetail) return computeSpacingMetrics(undefined);
    const effectiveMode = fanMode && !fanRevealed && mode === "actual" ? "actual" : mode;
    const effectiveIdx =
      fanMode && !fanRevealed && mode === "actual" && timelineIdx > ANCHOR_TIMELINE_IDX
        ? ANCHOR_TIMELINE_IDX
        : timelineIdx;
    return computeSpacingMetrics(getFrameForMode(sceneDetail, effectiveMode, effectiveIdx));
  }, [sceneDetail, mode, timelineIdx, fanMode, fanRevealed]);

  const actualMetrics = useMemo(() => {
    if (!sceneDetail) return null;
    return computeSpacingMetrics(getFrameForMode(sceneDetail, "actual", timelineIdx));
  }, [sceneDetail, timelineIdx]);

  const compareMetrics = useMemo(() => {
    if (!sceneDetail) return null;
    return computeSpacingMetrics(
      getFrameForMode(sceneDetail, compareMode, Math.max(ANCHOR_TIMELINE_IDX, timelineIdx))
    );
  }, [sceneDetail, compareMode, timelineIdx]);

  const readOnly = health?.read_only ?? false;
  const currentFutureStep = timelineIdxToFutureStep(timelineIdx);

  const handleToggleLayer = (key: keyof LayerToggles) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleChangeMode = (nextMode: ViewMode) => {
    setMode(nextMode);
    if (nextMode === compareMode) {
      setCompareMode(nextMode === "pass" ? "drive" : "pass");
    }
  };

  const handleTogglePlay = () => {
    setPlaying((prev) => {
      if (!prev && timelineIdx >= TOTAL_TIMELINE_STEPS - 1) {
        setTimelineIdx(ANCHOR_TIMELINE_IDX);
      }
      return !prev;
    });
  };

  /** Opening a play always leads to the court, also when only one panel shows. */
  const openScene = (id: string) => {
    setSelectedSceneId(id);
    setPanel("court");
  };

  const handleJobLoaded = (job: JobRecord) => {
    setPanel("plays");
    setActiveJobTitle(job.title || job.job_id);
    setFilters({ ...DEFAULT_FILTERS, job_id: job.job_id });
    showToast(
      t(job.scene_count === 1 ? "toast.openedJobOne" : "toast.openedJobMany", {
        title: job.title || job.job_id,
        count: job.scene_count,
      })
    );
  };

  const handleClearJob = () => {
    setActiveJobTitle(null);
    setFilters(DEFAULT_FILTERS);
    showToast(t("toast.backToAcb"));
  };

  const handleSaveReview = async ({
    mode: modeA,
    compare_mode: modeB,
    question,
    note,
  }: {
    mode: ViewMode;
    compare_mode: ViewMode;
    question: string;
    note: string;
  }) => {
    if (!sceneDetail) return;
    try {
      const mA = computeSpacingMetrics(
        getFrameForMode(sceneDetail, modeA, Math.max(ANCHOR_TIMELINE_IDX, timelineIdx))
      );
      const mB = computeSpacingMetrics(
        getFrameForMode(sceneDetail, modeB, Math.max(ANCHOR_TIMELINE_IDX, timelineIdx))
      );
      const saved = await api.createReview({
        scene_id: sceneDetail.id,
        job_id: filters.job_id || null,
        mode: modeA,
        compare_mode: modeB,
        step: currentFutureStep,
        question,
        note:
          note ||
          t("review.autoNote", {
            modeA: modeLabel(t, modeA),
            modeB: modeLabel(t, modeB).toLowerCase(),
          }),
        metrics_snapshot: {
          attack_width_a: mA.attack_width_m,
          attack_width_b: mB.attack_width_m,
          defense_width_a: mA.defense_width_m,
          defense_width_b: mB.defense_width_m,
          max_openness_a: mA.max_openness_m,
          max_openness_b: mB.max_openness_m,
          most_open_slot_a: mA.most_open_slot,
          most_open_slot_b: mB.most_open_slot,
        },
        elapsed_sec: DEMO_DURATION_SEC - demoRemainingSec,
      });
      setReviews((prev) => [saved, ...prev]);
      showToast(t("toast.noteSaved"));
    } catch (err) {
      showToast(errorText(t, err, "toast.noteSaveFailed"), "err");
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    try {
      await api.deleteReview(reviewId);
      setReviews((prev) => prev.filter((r) => r.id !== reviewId));
      showToast(t("toast.noteDeleted"));
    } catch (err) {
      showToast(errorText(t, err, "toast.noteDeleteFailed"), "err");
    }
  };

  const handleExportReviews = () => {
    api
      .downloadReviewsExport()
      .then(() => showToast(t("toast.exporting")))
      .catch((err) => showToast(errorText(t, err, "toast.exportFailed"), "err"));
  };

  return (
    <div className="studio-shell lg:flex lg:h-screen lg:flex-col lg:overflow-hidden">
      <TopBar
        health={health}
        activeJobTitle={activeJobTitle}
        demoRemainingSec={demoRemainingSec}
        demoRunning={demoRunning}
        onToggleDemoTimer={() => setDemoRunning((r) => !r)}
        onResetDemoTimer={() => {
          setDemoRunning(false);
          setDemoRemainingSec(DEMO_DURATION_SEC);
        }}
        fanMode={fanMode}
        onToggleFanMode={handleToggleFanMode}
        readOnly={readOnly}
        onOpenImport={() => setImportOpen(true)}
        reviewCount={reviews.length}
        onOpenReviews={() => setReviewDrawerOpen(true)}
      />

      <div className="studio-body grid min-h-0 flex-1 lg:grid-cols-[288px_minmax(0,1fr)_300px] xl:grid-cols-[304px_minmax(0,1fr)_340px]">
        <SceneExplorer
          active={panel === "plays"}
          filtersMeta={filtersMeta}
          filters={filters}
          onChangeFilters={(next) => setFilters({ ...next, limit: 250 })}
          onResetFilters={() =>
            setFilters({ ...DEFAULT_FILTERS, job_id: filters.job_id })
          }
          scenes={scenes}
          totalScenes={totalScenes}
          selectedSceneId={selectedSceneId}
          onSelectScene={openScene}
          stats={stats}
          eventPoints={eventPoints}
          loading={listLoading}
          fanMode={fanMode}
          activeJobTitle={activeJobTitle}
          onClearJob={handleClearJob}
        />

        <CourtStage
          active={panel === "court"}
          scene={sceneDetail}
          loading={detailLoading}
          mode={mode}
          onChangeMode={handleChangeMode}
          compareEnabled={compareEnabled}
          onToggleCompare={() => setCompareEnabled((v) => !v)}
          compareMode={compareMode}
          onChangeCompareMode={setCompareMode}
          timelineIdx={timelineIdx}
          onChangeTimelineIdx={(idx) => {
            setPlaying(false);
            setTimelineIdx(idx);
          }}
          playing={playing}
          onTogglePlay={handleTogglePlay}
          speed={speed}
          onToggleSpeed={() => setSpeed((s) => (s === 1 ? 0.5 : 1))}
          layers={layers}
          onToggleLayer={handleToggleLayer}
          currentMetrics={currentMetrics}
          fanMode={fanMode}
          fanGuess={fanGuess}
          onFanGuess={setFanGuess}
          fanRevealed={fanRevealed}
          onFanReveal={() => {
            setFanRevealed(true);
            setMode("actual");
          }}
          onFanReset={() => {
            setFanRevealed(false);
            setFanGuess(null);
            setTimelineIdx(ANCHOR_TIMELINE_IDX);
            if (mode === "actual") setMode("drive");
          }}
        />

        <TelemetryPanel
          active={panel === "numbers"}
          scene={sceneDetail}
          mode={mode}
          compareMode={compareMode}
          onChangeMode={handleChangeMode}
          onChangeCompareMode={setCompareMode}
          compareEnabled={compareEnabled}
          timeLabel={formatTimeOffset(timelineIdx, t)}
          currentMetrics={currentMetrics}
          actualMetrics={actualMetrics}
          compareMetrics={compareMetrics}
          similarMatches={similarMatches}
          similarLoading={similarLoading}
          onOpenSimilarScene={(id) => {
            if (filters.job_id) {
              setActiveJobTitle(null);
              setFilters(DEFAULT_FILTERS);
            }
            openScene(id);
          }}
          fanMode={fanMode}
          fanRevealed={fanRevealed}
          onSaveReview={handleSaveReview}
          onExportReviews={handleExportReviews}
          recentReviews={reviews}
          onOpenReviewDrawer={() => setReviewDrawerOpen(true)}
          stats={stats}
          health={health}
          imported={Boolean(filters.job_id)}
        />
      </div>

      <StatusBar
        health={health}
        stats={stats}
        latency={latency}
        activeJobTitle={activeJobTitle}
        errorMsg={errorMsg}
      />

      <StudioTabs panel={panel} onPick={setPanel} />

      {/* Modals */}
      <JobImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onJobLoaded={handleJobLoaded}
      />

      <ReviewDrawer
        open={reviewDrawerOpen}
        reviews={reviews}
        readOnly={readOnly}
        onClose={() => setReviewDrawerOpen(false)}
        onJumpToScene={openScene}
        onDeleteReview={handleDeleteReview}
        onExport={handleExportReviews}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role={toast.kind === "err" ? "alert" : "status"}
          className={`fixed bottom-12 left-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 max-lg:bottom-[calc(6.5rem+env(safe-area-inset-bottom))] short:bottom-4 rounded border px-4 py-2.5 text-[15px] font-semibold ${
            toast.kind === "err" ? "border-danger bg-surface text-danger" : "border-transparent bg-action text-on-action"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};

export default App;
