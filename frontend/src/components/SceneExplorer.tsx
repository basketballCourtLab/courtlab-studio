import React, { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type {
  ActionKey,
  FiltersResponse,
  SceneFilterParams,
  SceneSummary,
  SortBy,
  SpatialEventPoint,
  StatsSummaryResponse,
} from "../types/studio";
import { ACTION_LABEL, formatGameClock, formatMeters, formatPct } from "../lib/spacing";
import { ActionGlyph } from "./Court";
import { MiniCourtMap } from "./MiniCourtMap";

interface SceneExplorerProps {
  /** Below 1024px only the active panel shows. */
  active: boolean;
  filtersMeta: FiltersResponse | null;
  filters: SceneFilterParams;
  onChangeFilters: (next: SceneFilterParams) => void;
  onResetFilters: () => void;
  scenes: SceneSummary[];
  totalScenes: number;
  selectedSceneId: string | null;
  onSelectScene: (sceneId: string) => void;
  stats: StatsSummaryResponse | null;
  eventPoints: SpatialEventPoint[];
  loading: boolean;
  fanMode: boolean;
  activeJobTitle: string | null;
  onClearJob: () => void;
}

const ACTION_TABS: { value: ActionKey | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "pass", label: "Pass" },
  { value: "drive", label: "Drive" },
  { value: "shot", label: "Shot" },
];

const select = "field py-1.5! lg:min-h-10! lg:text-sm!";

/** "left wing three" -> "Left wing three". The data also uses short codes. */
function regionLabel(region: string | null | undefined): string | null {
  if (!region) return null;
  if (region === "ra") return "At the rim";
  if (region === "far") return "Far from the hoop";
  return region[0].toUpperCase() + region.slice(1);
}

export const SceneExplorer: React.FC<SceneExplorerProps> = ({
  active,
  filtersMeta,
  filters,
  onChangeFilters,
  onResetFilters,
  scenes,
  totalScenes,
  selectedSceneId,
  onSelectScene,
  stats,
  eventPoints,
  loading,
  fanMode,
  activeJobTitle,
  onClearJob,
}) => {
  const [filtersOpen, setFiltersOpen] = useState(false); // below 1024px only
  const hasActiveFilter = Boolean(
    filters.game_id ||
      filters.action ||
      filters.period !== "" ||
      filters.has_screen !== null ||
      (filters.sort_by && filters.sort_by !== "default")
  );
  const missingRate = stats?.missing_history_rate ?? null;

  return (
    <aside
      aria-label="Plays"
      className={`flex min-h-0 min-w-0 flex-col border-r border-rule text-[15px] max-lg:overflow-y-auto max-lg:border-r-0 ${
        active ? "" : "max-lg:hidden!"
      }`}
    >
      <div className="shrink-0 space-y-2.5 border-b border-rule px-4 pt-3 pb-3">
        <div className="flex min-h-9 items-center justify-between">
          <h2 className="font-[650]">
            Plays <span className="ml-1 font-normal text-muted tabular-nums">{totalScenes}</span>
          </h2>
          <div className="flex items-center gap-1">
            {hasActiveFilter && (
              <button type="button" onClick={onResetFilters} className="pick text-sm lg:-mr-3 lg:min-h-9!">
                Clear filters
              </button>
            )}
            <button
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              className="btn lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="play-filters"
            >
              Filters
              <ChevronDown size={16} className={filtersOpen ? "rotate-180" : ""} aria-hidden="true" />
            </button>
          </div>
        </div>

        {activeJobTitle && (
          <div className="flex items-center justify-between gap-2 rounded bg-selected pl-3">
            <span className="truncate font-semibold">{activeJobTitle}</span>
            <button
              type="button"
              onClick={onClearJob}
              className="flex size-11 flex-none items-center justify-center"
              title="Back to the ACB plays"
              aria-label="Close the imported file"
            >
              <X size={18} />
            </button>
          </div>
        )}

        <div className="flex gap-1">
          {ACTION_TABS.map((tab) => (
            <button
              key={tab.label}
              type="button"
              aria-pressed={(filters.action ?? "") === tab.value}
              onClick={() => onChangeFilters({ ...filters, action: tab.value })}
              className="pick flex-1 px-0! lg:min-h-10!"
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div id="play-filters" className={`space-y-2.5 ${filtersOpen ? "" : "max-lg:hidden"}`}>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={filters.game_id ?? ""}
              onChange={(e) => onChangeFilters({ ...filters, game_id: e.target.value })}
              className={select}
              aria-label="Game"
            >
              <option value="">All games</option>
              {(filtersMeta?.games ?? []).map((g) => (
                <option key={g} value={g}>
                  Game {g}
                </option>
              ))}
            </select>
            <select
              value={filters.period === undefined || filters.period === "" ? "" : String(filters.period)}
              onChange={(e) =>
                onChangeFilters({ ...filters, period: e.target.value === "" ? "" : Number(e.target.value) })
              }
              className={select}
              aria-label="Quarter"
            >
              <option value="">All quarters</option>
              {(filtersMeta?.periods ?? [1, 2, 3, 4]).map((p) => (
                <option key={p} value={String(p)}>
                  Q{p}
                </option>
              ))}
            </select>
            <select
              value={filters.has_screen == null ? "" : String(filters.has_screen)}
              onChange={(e) =>
                onChangeFilters({ ...filters, has_screen: e.target.value === "" ? null : e.target.value === "true" })
              }
              className={select}
              aria-label="Screen"
            >
              <option value="">Any screen</option>
              <option value="true">With a screen</option>
              <option value="false">No screen</option>
            </select>
            <select
              value={filters.sort_by ?? "default"}
              onChange={(e) => onChangeFilters({ ...filters, sort_by: e.target.value as SortBy })}
              className={select}
              aria-label="Sort by"
            >
              <option value="default">Default order</option>
              <option value="drive_score">Drive score</option>
              <option value="openness">Most open</option>
              <option value="ade">Model error</option>
            </select>
          </div>

          <MiniCourtMap
            points={eventPoints}
            selectedSceneId={selectedSceneId}
            fanMode={fanMode}
            onSelectScene={onSelectScene}
          />
        </div>

        <p className="text-[13px] text-muted tabular-nums" title={stats?.denominator_label}>
          {stats?.avg_max_openness_m != null && `${formatMeters(stats.avg_max_openness_m, 1)} open on average, `}
          {formatPct(missingRate, 1)} not seen
        </p>
        {stats?.low_sample_warning && (
          <p className="text-[13px] font-semibold text-warn">
            Only {stats.total_scenes} play{stats.total_scenes === 1 ? "" : "s"}. Too few to draw conclusions.
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 max-lg:flex-none max-lg:overflow-visible">
        {scenes.length === 0 ? (
          <p className="px-4 py-10 text-center text-muted">
            {loading ? "Loading plays" : "No plays match these filters."}
          </p>
        ) : (
          scenes.map((scene) => {
            const m = scene.meta;
            const drive = scene.policy_scores?.[1] ?? scene.scores?.[1] ?? null;
            const where = regionLabel(m.region) ?? (m.game_id ? `Game ${m.game_id}` : scene.id);
            return (
              <button
                key={scene.id}
                type="button"
                aria-pressed={scene.id === selectedSceneId}
                onClick={() => onSelectScene(scene.id)}
                className="grid w-full grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-x-3 rounded px-2 py-2 max-lg:min-h-14 text-left tabular-nums hover:bg-selected/50 aria-pressed:bg-selected"
              >
                <span className="text-muted">
                  {fanMode ? (
                    <span className="block text-center font-[650]" aria-label="Move hidden">
                      ?
                    </span>
                  ) : scene.action ? (
                    <ActionGlyph action={scene.action} width={38} title={ACTION_LABEL[scene.action]} />
                  ) : (
                    <span className="block text-center" aria-label="Move not recorded">
                      –
                    </span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">
                    Q{m.period ?? "?"} {formatGameClock(m.game_clock)}
                    {m.has_screen && <span className="ml-2 text-[13px] font-normal text-muted">Screen</span>}
                  </span>
                  <span className="block truncate text-[13px] text-muted">
                    {where}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block" title="Room for the most open attacker">
                    {formatMeters(scene.anchor_metrics.max_openness_m, 1)} open
                  </span>
                  <span className="block text-[13px] text-muted">
                    {fanMode && drive !== null ? (
                      <span title="Adjusted drive score">Drive {Math.round(drive * 100)}</span>
                    ) : (
                      <>
                        {m.home_score != null && m.away_score != null && `${m.home_score}–${m.away_score}`}
                        {!fanMode && m.observed_ade_m != null && (
                          <span title="How far off the model was"> ±{m.observed_ade_m.toFixed(2)}</span>
                        )}
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
