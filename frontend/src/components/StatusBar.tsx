import React from "react";
import { Activity, Database, Keyboard, ShieldAlert } from "lucide-react";
import type { HealthResponse, StatsSummaryResponse } from "../types/studio";
import type { LatencySnapshot } from "../api/client";
import { formatPct } from "../lib/spacing";

interface StatusBarProps {
  health: HealthResponse | null;
  stats: StatsSummaryResponse | null;
  latency: LatencySnapshot;
  activeJobTitle: string | null;
  errorMsg: string | null;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  health,
  stats,
  latency,
  activeJobTitle,
  errorMsg,
}) => {
  const isSynth = health?.is_synthetic ?? false;
  const missingRate = stats?.missing_history_rate ?? stats?.missing_future_rate ?? null;

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-[#252D38] bg-[#0F1318] px-3 text-[10.5px] text-[#8A95A5]">
      <div className="flex min-w-0 items-center gap-3 overflow-hidden">
        {/* Source badge */}
        <span
          className={`inline-flex shrink-0 items-center gap-1 font-medium ${
            isSynth ? "text-[#F59E0B]" : "text-emerald-400"
          }`}
        >
          <Database className="h-3 w-3" />
          {activeJobTitle
            ? `업로드 Job: ${activeJobTitle}`
            : isSynth
              ? "합성 예시 (Synthetic Fixture)"
              : "실측 ACB (SkillCorner Open Data)"}
        </span>

        <span className="text-[#2E3847]">|</span>

        {/* Denominator */}
        <span className="font-mono-num shrink-0">
          표본 분모 <strong className="text-[#CBD5E1]">N={stats?.total_scenes ?? health?.scene_count ?? "—"}</strong>
        </span>

        {/* Missingness */}
        <span className="font-mono-num hidden shrink-0 sm:inline">
          미관측률{" "}
          <strong
            className={
              missingRate !== null && missingRate > 0.08
                ? "text-[#F59E0B]"
                : "text-[#CBD5E1]"
            }
          >
            {formatPct(missingRate, 1)}
          </strong>
        </span>

        {health?.model_checkpoint && (
          <>
            <span className="hidden text-[#2E3847] lg:inline">|</span>
            <span className="hidden truncate font-mono-num text-[#687385] lg:inline">
              {health.model_checkpoint}
            </span>
          </>
        )}

        {errorMsg && (
          <span className="inline-flex items-center gap-1 truncate text-[#F87171]">
            <ShieldAlert className="h-3 w-3 shrink-0" />
            {errorMsg}
          </span>
        )}
      </div>

      {/* Right: Latency & Keyboard shortcuts */}
      <div className="flex shrink-0 items-center gap-3">
        <div
          className="flex items-center gap-1.5 font-mono-num"
          title="클라이언트에서 측정한 최근 API 요청 p95 지연 시간 및 서버 처리 시간"
        >
          <Activity className="h-3 w-3 text-[#4CE0CE]" />
          <span className="text-[#687385]">API p95</span>
          <span
            className={
              latency.p95Ms !== null && latency.p95Ms > 500
                ? "font-semibold text-[#F59E0B]"
                : "font-semibold text-[#4CE0CE]"
            }
          >
            {latency.p95Ms !== null ? `${latency.p95Ms.toFixed(0)}ms` : "—"}
          </span>
          {latency.lastServerMs !== null && (
            <span className="hidden text-[#687385] md:inline">
              (srv {latency.lastServerMs.toFixed(1)}ms)
            </span>
          )}
        </div>

        <span className="hidden text-[#2E3847] xl:inline">|</span>

        <div className="hidden items-center gap-1.5 text-[#687385] xl:flex">
          <Keyboard className="h-3 w-3" />
          <span>
            <kbd className="rounded border border-[#2B3442] bg-[#151A21] px-1 text-[9.5px] text-[#CBD5E1]">
              Space
            </kbd>{" "}
            재생
          </span>
          <span>
            <kbd className="rounded border border-[#2B3442] bg-[#151A21] px-1 text-[9.5px] text-[#CBD5E1]">
              ←/→
            </kbd>{" "}
            0.2s
          </span>
          <span>
            <kbd className="rounded border border-[#2B3442] bg-[#151A21] px-1 text-[9.5px] text-[#CBD5E1]">
              1-4
            </kbd>{" "}
            모드
          </span>
          <span>
            <kbd className="rounded border border-[#2B3442] bg-[#151A21] px-1 text-[9.5px] text-[#CBD5E1]">
              F
            </kbd>{" "}
            팬 모드
          </span>
        </div>
      </div>
    </footer>
  );
};
