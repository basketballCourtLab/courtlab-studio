import React from "react";
import {
  Bookmark,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Upload,
} from "lucide-react";
import type { HealthResponse } from "../types/studio";

interface TopBarProps {
  health: HealthResponse | null;
  activeJobTitle: string | null;
  demoRemainingSec: number;
  demoRunning: boolean;
  onToggleDemoTimer: () => void;
  onResetDemoTimer: () => void;
  fanMode: boolean;
  onToggleFanMode: () => void;
  onOpenImport: () => void;
  reviewCount: number;
  onOpenReviews: () => void;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export const TopBar: React.FC<TopBarProps> = ({
  health,
  activeJobTitle,
  demoRemainingSec,
  demoRunning,
  onToggleDemoTimer,
  onResetDemoTimer,
  fanMode,
  onToggleFanMode,
  onOpenImport,
  reviewCount,
  onOpenReviews,
}) => {
  const ade = health?.benchmark?.top_ade_m;
  const adeLabel = typeof ade === "number" ? `${ade.toFixed(2)}m ADE` : "0.33m ADE";
  const modelLabel = health?.model_name || "WM-03 B_rel512";

  const timerUrgent = demoRemainingSec <= 30;
  const timerWarn = demoRemainingSec <= 60 && demoRemainingSec > 30;
  const timerDone = demoRemainingSec <= 0;

  return (
    <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[#252D38] bg-[#11161C] px-3.5">
      {/* Left: Brand + Model Badge */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2.5">
          <img
            src="/logo.svg"
            alt="CourtLab"
            className="h-7 w-7 rounded-md border border-[#252D38] object-cover shadow-sm"
          />
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 text-[13.5px] font-semibold tracking-tight text-[#F1F3F5]">
              <span>CourtLab</span>
              <span className="text-[#FF9225]">•</span>
              <span className="text-[#CBD5E1]">Possession Studio</span>
            </div>
            <div className="text-[10px] tracking-wide text-[#687385]">
              FIBA 28×15m · 5Hz Tactical Counterfactual Replay
            </div>
          </div>
        </div>

        <div className="hidden h-5 w-px bg-[#252D38] md:block" />

        {/* Model badge */}
        <div className="hidden items-center gap-2 md:flex">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2E3847] bg-[#151A21] px-2.5 py-0.5 text-[11px] font-medium text-[#E2E8F0]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4CE0CE]" />
            <span className="font-mono-num">{modelLabel}</span>
            <span className="text-[#687385]">·</span>
            <span className="font-mono-num text-[#4CE0CE]">{adeLabel}</span>
          </span>

          {health?.is_synthetic ? (
            <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#F59E0B]">
              합성 예시
            </span>
          ) : health ? (
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
              실측 ACB
            </span>
          ) : null}

          {activeJobTitle && (
            <span className="max-w-[160px] truncate rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[10.5px] font-medium text-sky-300">
              업로드: {activeJobTitle}
            </span>
          )}
        </div>
      </div>

      {/* Right: Demo Timer + Fan Mode + Import + Reviews */}
      <div className="flex shrink-0 items-center gap-2">
        {/* 3-Minute Demo Timer */}
        <div
          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 transition-colors ${
            timerDone
              ? "border-[#EF4444]/70 bg-[#EF4444]/15 text-[#FCA5A5]"
              : timerUrgent
                ? "border-[#EF4444]/50 bg-[#EF4444]/10 text-[#F87171]"
                : timerWarn
                  ? "border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FBBF24]"
                  : "border-[#252D38] bg-[#151A21] text-[#E2E8F0]"
          }`}
          title="12월 29일 데모 합격 기준: 3분 안에 공격권 1개 탐색 → 공간 근거 A/B 비교 및 저장"
        >
          <Timer className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="hidden text-[10px] font-medium uppercase tracking-wider text-[#8A95A5] xl:inline">
            데모
          </span>
          <span className="font-mono-num text-[12px] font-semibold">
            {formatTimer(demoRemainingSec)}
          </span>
          <button
            type="button"
            onClick={onToggleDemoTimer}
            className="ml-0.5 rounded p-0.5 text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            aria-label={demoRunning ? "타이머 일시정지" : "타이머 시작"}
            title={demoRunning ? "일시정지" : "시작"}
          >
            {demoRunning ? (
              <Pause className="h-3 w-3" />
            ) : (
              <Play className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onResetDemoTimer}
            className="rounded p-0.5 text-[#9AA5B4] hover:bg-white/10 hover:text-white"
            aria-label="타이머 리셋"
            title="3분 리셋"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>

        {/* Fan Mode ("결과 가리기") */}
        <button
          type="button"
          onClick={onToggleFanMode}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-all ${
            fanMode
              ? "border-[#FF9225] bg-[#FF9225]/20 text-[#FFB366] shadow-[0_0_12px_rgba(255,146,37,0.2)]"
              : "border-[#252D38] bg-[#151A21] text-[#CBD5E1] hover:border-[#3A4658] hover:text-white"
          }`}
          title="팬 모드: 실제 행동과 결과를 가리고 직접 예측한 뒤 실제 경로와 대조 (단축키 F)"
        >
          {fanMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">결과 가리기</span>
        </button>

        {/* JSON Upload */}
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#252D38] bg-[#151A21] px-2.5 py-1.5 text-[11.5px] font-medium text-[#CBD5E1] transition-colors hover:border-[#3A4658] hover:bg-[#1B222C] hover:text-white"
          title="CONTRACT v1 scenes.json / video.json 업로드"
        >
          <Upload className="h-3.5 w-3.5 text-[#4CE0CE]" />
          <span className="hidden lg:inline">JSON 업로드</span>
        </button>

        {/* Saved A/B Notes */}
        <button
          type="button"
          onClick={onOpenReviews}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#252D38] bg-[#151A21] px-2.5 py-1.5 text-[11.5px] font-medium text-[#CBD5E1] transition-colors hover:border-[#FF9225]/50 hover:bg-[#1B222C] hover:text-white"
          title="저장된 A/B 비교 및 코치 메모 열기"
        >
          <Bookmark className="h-3.5 w-3.5 text-[#FF9225]" />
          <span className="hidden sm:inline">메모함</span>
          <span className="font-mono-num rounded bg-[#252D38] px-1.5 py-0.2 text-[10.5px] font-semibold text-[#F1F3F5]">
            {reviewCount}
          </span>
        </button>
      </div>
    </header>
  );
};
