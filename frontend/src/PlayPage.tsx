import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ImageDown, X } from "lucide-react";
import { api } from "./api/client";
import { passReceiver } from "./lib/court";
import { appPath } from "./lib/paths";
import { useI18n } from "./lib/i18n";
import { aftermath, didText, quarterShort, saidText, situation } from "./lib/playCopy";
import { useSessionScore, type SessionScore } from "./lib/session";
import { saveCard } from "./lib/shareCard";
import {
  ANCHOR_TIMELINE_IDX,
  TOTAL_TIMELINE_STEPS,
  callLabel,
  formatGameClock,
  modeLabel,
} from "./lib/spacing";
import {
  ACTION_ORDER,
  type ActionKey,
  type HealthResponse,
  type SceneDetail,
  type SceneSummary,
  type ViewMode,
} from "./types/studio";
import { ActionGlyph, Logo } from "./components/Court";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { PlayCourt } from "./components/PlayCourt";
import { ScoreBadge } from "./components/ScoreBadge";

const FRAME_MS = 200; // tracking runs at 5 frames a second
const LAST_IDX = TOTAL_TIMELINE_STEPS - 1;

const wrap = "mx-auto w-full max-w-[1240px] page-x";

// --- Plays --------------------------------------------------------------------

/** Fixed order that mixes passes, drives and shots, so the order gives nothing away. */
function orderKey(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return (hash ^ (hash >>> 13)) >>> 0;
}

const isCallable = (s: SceneSummary) => s.action !== null && s.actual_actor_slot != null && s.has_history;

const details = new Map<string, Promise<SceneDetail>>();

function loadDetail(id: string): Promise<SceneDetail> {
  let pending = details.get(id);
  if (!pending) {
    pending = api.getSceneDetail(id);
    pending.catch(() => details.delete(id)); // so a retry asks again
    details.set(id, pending);
  }
  return pending;
}

const playInUrl = () => new URLSearchParams(window.location.search).get("play");
const playUrl = (id: string) => appPath(`?play=${encodeURIComponent(id)}`);

// --- One play -----------------------------------------------------------------

const ViewRow: React.FC<{ view: ViewMode; score?: number; on: boolean; onPick: () => void }> = ({
  view,
  score,
  on,
  onPick,
}) => {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className="grid min-h-[52px] w-full grid-cols-[minmax(0,1fr)_96px_28px] items-center gap-4 px-5 text-left font-semibold compact:min-h-14 compact:grid-cols-[minmax(0,1fr)_auto] compact:content-center compact:gap-x-2 compact:gap-y-1.5 compact:px-3 compact:text-[15px]"
    >
      <span>{modeLabel(t, view)}</span>
      {score !== undefined && (
        <>
          <span className="block h-1.5 bg-rule compact:order-last compact:col-span-2">
            <span className="block h-1.5 bg-bar" style={{ width: `${score}%` }} />
          </span>
          <span className="text-right tabular-nums">{score}</span>
        </>
      )}
    </button>
  );
};

/** Label on wide screens, icon on phones, where three labels would need a second row. */
const ShareButton: React.FC<{
  label: string;
  icon: React.ReactNode;
  state: "idle" | "busy" | "done" | "failed";
  onClick: () => void;
}> = ({ label, icon, state, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={state === "busy"}
    title={label}
    className="btn min-h-12 flex-[1_1_140px] border-muted font-semibold compact:w-12 compact:flex-none compact:px-0"
  >
    <span className="hidden compact:block" aria-hidden="true">
      {state === "done" ? <Check size={20} /> : state === "failed" ? <X size={20} className="text-danger" /> : icon}
    </span>
    <span aria-live="polite" className="compact:sr-only">
      {label}
    </span>
  </button>
);

interface PlayProps {
  scene: SceneDetail;
  score: SessionScore;
  /** Where the data comes from, printed on the saved card. */
  source: string;
  onCall: (playId: string, right: boolean) => void;
  onNext: () => void;
}

const Play: React.FC<PlayProps> = ({ scene, score, source, onCall, onNext }) => {
  const { t } = useI18n();
  const action = scene.action as ActionKey;
  const [guess, setGuess] = useState<ActionKey | null>(null);
  const [view, setView] = useState<ViewMode>("actual");
  const [timelineIdx, setTimelineIdx] = useState(ANCHOR_TIMELINE_IDX);
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const [cardState, setCardState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const timer = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const court = useRef<HTMLDivElement>(null);
  const revealed = guess !== null;

  const run = (from: number, to: number) => {
    window.clearInterval(timer.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTimelineIdx(to);
      return;
    }
    let at = from;
    setTimelineIdx(at);
    timer.current = window.setInterval(() => {
      at += 1;
      setTimelineIdx(at);
      if (at >= to) window.clearInterval(timer.current);
    }, FRAME_MS);
  };
  useEffect(() => () => window.clearInterval(timer.current), []);

  const show = (next: ViewMode) => {
    setView(next);
    run(ANCHOR_TIMELINE_IDX, LAST_IDX);
    court.current?.scrollIntoView({ block: "nearest" });
  };

  const call = (picked: ActionKey) => {
    setGuess(picked);
    onCall(scene.id, picked === action);
    show("actual");
  };

  // The answer buttons are gone after a call, so move focus to the result.
  useEffect(() => {
    if (revealed) heading.current?.focus({ preventScroll: true });
  }, [revealed]);

  const copy = async () => {
    if (!guess) return;
    const text = [
      t("play.shareHeader", {
        quarter: quarterShort(t, scene.meta.period),
        clock: formatGameClock(scene.meta.game_clock),
      }),
      t("play.shareLine", { said: saidText(t, guess), did: didText(t, action) }),
      t("play.sharePrompt"),
      `${window.location.origin}${playUrl(scene.id)}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("done");
    } catch {
      setCopyState("failed");
    }
  };

  const copyLabel =
    copyState === "done"
      ? t("play.copied")
      : copyState === "failed"
        ? t("play.copyFailed")
        : t("play.copyMyCall");

  const save = async () => {
    if (!guess) return;
    setCardState("busy");
    try {
      setCardState((await saveCard(t, scene, guess, source)) ? "done" : "idle");
    } catch {
      setCardState("failed");
    }
  };

  const cardLabel = t(
    cardState === "busy"
      ? "play.savingCard"
      : cardState === "done"
        ? "play.cardSaved"
        : cardState === "failed"
          ? "play.cardFailed"
          : "play.saveCard"
  );

  const shotClock = scene.meta.shot_clock;
  const lineNote =
    view === "pass"
      ? t("play.passModelNote")
      : view === "actual" && action === "pass" && passReceiver(scene) === null
        ? t("play.passDataNote")
        : null;

  return (
    <main className="play-grid" data-scored={score.total > 0}>
      <div style={{ gridArea: "ask" }}>
        <ScoreBadge score={score} className="mb-1 hidden stack:flex" />
        <h1
          ref={heading}
          tabIndex={-1}
          className={`heading outline-none stack:text-[clamp(26px,7.4vw,33px)] short:text-[26px] ${
            revealed ? "text-[clamp(32px,3.3vw,46px)]" : "text-[clamp(33px,3.7vw,52px)]"
          }`}
        >
          {!guess
            ? t("play.question")
            : guess === action
              ? t("play.calledIt", { did: didText(t, action) })
              : t("play.youSaid", { said: saidText(t, guess), did: didText(t, action) })}
        </h1>
        <p className={`mt-3.5 max-w-[30em] text-[17px] text-pretty text-muted compact:mt-1.5 compact:text-[15px] ${revealed ? "" : "stack:hidden"}`}>
          {revealed ? aftermath(t, scene) : situation(t, scene.meta)}
        </p>
      </div>

      <div
        ref={court}
        style={{ gridArea: "court" }}
        className="min-w-0 self-start overflow-hidden rounded border border-rule bg-surface stack:-mx-5 stack:rounded-none stack:border-x-0"
      >
        <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-4 px-5 py-1 compact:min-h-12 compact:gap-x-2 compact:px-4 compact:py-0">
          <div className="flex flex-wrap gap-x-6 font-semibold tabular-nums compact:gap-x-2.5 compact:text-sm">
            <span>{quarterShort(t, scene.meta.period)}</span>
            <span>{t("play.clockLeft", { clock: formatGameClock(scene.meta.game_clock) })}</span>
            {shotClock ? <span>{t("play.shotClock", { sec: Math.round(shotClock) })}</span> : null}
          </div>
          <button
            type="button"
            onClick={() => (revealed ? show(view) : run(0, ANCHOR_TIMELINE_IDX))}
            className="flex min-h-11 items-center gap-2 font-semibold hover:text-muted compact:gap-1.5 compact:text-sm"
            aria-label={revealed ? t("play.playAgain") : t("play.watchLast2s")}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M3 1.5 14 8 3 14.5Z" fill="currentColor" />
            </svg>
            <span className="max-sm:hidden short:hidden">
              {revealed ? t("play.playAgain") : t("play.watchLast2s")}
            </span>
            <span className="hidden max-sm:inline short:inline">
              {revealed ? t("play.againShort") : t("play.watchShort")}
            </span>
          </button>
        </div>
        <PlayCourt scene={scene} view={view} timelineIdx={timelineIdx} revealed={revealed} />
      </div>

      <div style={{ gridArea: "call" }} className="min-w-0 compact:flex compact:flex-col">
        {!revealed ? (
          <div className="group-box compact:grid compact:grid-cols-3">
            {ACTION_ORDER.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => call(a)}
                className="flex min-h-16 w-full items-center justify-between gap-4 px-5 text-left text-[19px] font-[650] compact:min-h-[68px] compact:flex-col compact:justify-center compact:gap-1 compact:px-2 compact:text-[16px]"
              >
                <span className="whitespace-nowrap">{callLabel(t, a)}</span>
                <ActionGlyph action={a} />
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="flex justify-between gap-4 px-5 pb-2 text-sm text-muted compact:px-3 compact:pb-1.5">
              <span>{t("play.compare")}</span>
              <span>{t("play.modelScore")}</span>
            </div>
            <div className="group-box compact:grid compact:grid-cols-2">
              <ViewRow view="actual" on={view === "actual"} onPick={() => show("actual")} />
              {ACTION_ORDER.map((a, i) => (
                <ViewRow
                  key={a}
                  view={a}
                  score={scene.scores ? Math.round(scene.scores[i] * 100) : undefined}
                  on={view === a}
                  onPick={() => show(a)}
                />
              ))}
            </div>
            <p className="mx-5 mt-3 text-sm text-pretty text-muted compact:order-last compact:mx-3">
              {t("play.scoreNote")}
              {lineNote && ` ${lineNote}`}
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5 compact:mt-3">
              <button type="button" onClick={onNext} className="btn btn-primary min-h-12 flex-[1_1_100%] compact:flex-[1_1_140px]">
                {t("play.nextPlay")}
              </button>
              <ShareButton label={cardLabel} icon={<ImageDown size={20} />} state={cardState} onClick={() => void save()} />
              <ShareButton label={copyLabel} icon={<Copy size={20} />} state={copyState} onClick={() => void copy()} />
            </div>
          </>
        )}
      </div>
    </main>
  );
};

// --- Page ---------------------------------------------------------------------

export const PlayPage: React.FC = () => {
  const { t } = useI18n();
  const [plays, setPlays] = useState<SceneSummary[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [playId, setPlayId] = useState<string | null>(null);
  const [scene, setScene] = useState<SceneDetail | null>(null);
  const [others, setOthers] = useState<SceneDetail[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { score, record } = useSessionScore();

  useEffect(() => {
    document.title = t("title.play");
  }, [t]);

  useEffect(() => {
    let live = true;
    setFailed(false);
    api.getHealth().then((h) => live && setHealth(h)).catch(() => {});
    api
      .getScenes()
      .then((res) => {
        if (!live) return;
        const list = res.items.filter(isCallable).sort((a, b) => orderKey(a.id) - orderKey(b.id));
        if (!list.length) throw new Error("no plays");
        const asked = playInUrl();
        const start = list.find((s) => s.id === asked) ?? list[Math.floor(Math.random() * list.length)];
        window.history.replaceState(null, "", playUrl(start.id) + window.location.hash);
        setPlays(list);
        setPlayId(start.id);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [attempt]);

  useEffect(() => {
    const onPop = () => {
      const id = playInUrl();
      if (id) setPlayId(id);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const nextIds = useMemo(() => {
    const at = plays.findIndex((s) => s.id === playId);
    if (at < 0) return [];
    const count = Math.min(3, plays.length - 1);
    return Array.from({ length: count }, (_, i) => plays[(at + 1 + i) % plays.length].id);
  }, [plays, playId]);

  useEffect(() => {
    if (!playId) return;
    let live = true;
    loadDetail(playId)
      .then((detail) => live && setScene(detail))
      .catch(() => live && setFailed(true));
    Promise.all(nextIds.map(loadDetail))
      .then((list) => live && setOthers(list))
      .catch(() => {}); // the list below the play is optional
    return () => {
      live = false;
    };
  }, [playId, nextIds]);

  const open = useCallback((id: string) => {
    window.history.pushState(null, "", playUrl(id));
    setPlayId(id);
    window.scrollTo(0, 0);
  }, []);

  const synthetic = health?.is_synthetic ?? false;
  const dataSource = synthetic ? t("play.footerSample") : t("play.footerReal");
  const games = new Set(plays.map((s) => s.meta.game_id).filter(Boolean)).size;
  const error = health?.benchmark?.top_ade_m;
  const navLink = "whitespace-nowrap leading-[44px] hover:text-muted";

  const methodOrigin = synthetic
    ? t("play.methodSample")
    : games === 1
      ? t("play.methodRealOne", { games })
      : games > 1
        ? t("play.methodRealMany", { games })
        : t("play.methodRealFew");

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="border-b border-rule bg-surface">
        <header className={`${wrap} flex min-h-14 flex-wrap items-center justify-between gap-x-2 sm:min-h-16 sm:gap-x-6 short:min-h-12 short:gap-x-4`}>
          <a href={appPath("")} className="flex min-h-11 items-center" aria-label={t("nav.logoAria")}>
            <Logo />
          </a>
          <ScoreBadge score={score} className="mr-auto hidden short:flex min-[861px]:flex" />
          <nav aria-label={t("nav.main")} className="flex items-center gap-6 font-[550] max-sm:gap-2.5 max-sm:text-[13px] short:gap-4">
            <a href="#more" className={`${navLink} max-sm:hidden short:hidden`}>
              {t("nav.plays")}
            </a>
            <a href="#method" className={navLink}>
              {t("nav.howItWorks")}
            </a>
            <a href={appPath("studio")} className={navLink}>
              {t("nav.studio")}
            </a>
            <LanguageSwitcher variant="header" />
          </nav>
        </header>
      </div>

      <div className={`${wrap} flex-1 pb-[72px] compact:pb-8`}>
        {failed ? (
          <main className="py-24">
            <h1 className="heading text-[clamp(32px,3.3vw,46px)]">{t("play.loadErrorTitle")}</h1>
            <p className="mt-3.5 mb-6 text-[17px] text-muted">{t("play.loadErrorBody")}</p>
            <button type="button" className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>
              {t("play.tryAgain")}
            </button>
          </main>
        ) : scene ? (
          <Play
            key={scene.id}
            scene={scene}
            score={score}
            source={dataSource}
            onCall={record}
            onNext={() => nextIds[0] && open(nextIds[0])}
          />
        ) : (
          <main className="play-grid" aria-busy="true">
            <div style={{ gridArea: "ask" }}>
              <h1 className="heading text-[clamp(33px,3.7vw,52px)] stack:text-[clamp(26px,7.4vw,33px)] short:text-[26px]">
                {t("play.question")}
              </h1>
              <p className="mt-3.5 text-[17px] text-muted compact:mt-1.5 compact:text-[15px]">
                {t("play.loading")}
              </p>
            </div>
            <div style={{ gridArea: "court" }} className="self-start overflow-hidden rounded border border-rule stack:-mx-5 stack:rounded-none stack:border-x-0">
              <PlayCourt scene={null} />
            </div>
          </main>
        )}
      </div>

      <section id="more" className="border-t border-rule bg-surface">
        {others.length > 0 && (
          <div className={`${wrap} pt-16 pb-[72px] compact:pt-10 compact:pb-12`}>
            <h2 className="subheading mb-7 compact:mb-5 text-[clamp(26px,2.5vw,34px)]">
              {t("play.morePlays")}
            </h2>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-6 gap-y-8">
              {others.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => open(o.id)}
                  className="block w-full overflow-hidden rounded border border-rule text-left hover:border-muted"
                >
                  <PlayCourt scene={o} mini />
                  <span className="flex flex-wrap justify-between gap-x-4 px-[18px] py-3.5 tabular-nums">
                    <span className="font-[650]">
                      {t("play.moreMetaClock", {
                        quarter: quarterShort(t, o.meta.period),
                        clock: formatGameClock(o.meta.game_clock),
                      })}
                    </span>
                    {o.meta.shot_clock ? (
                      <span className="text-muted">
                        {t("play.shotClock", { sec: Math.round(o.meta.shot_clock) })}
                      </span>
                    ) : null}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section id="method" className="border-t border-rule">
        <div
          className={`${wrap} grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-x-[72px] gap-y-10 pt-16 pb-[72px] compact:pt-10 compact:pb-12`}
        >
          <div className="max-w-[36em] text-pretty">
            <h2 className="subheading mb-7 compact:mb-5 text-[clamp(26px,2.5vw,34px)]">
              {synthetic ? t("play.methodTitleSample") : t("play.methodTitleReal")}
            </h2>
            <p className="mb-3.5">
              {methodOrigin}
              {plays.length > 0 && ` ${t("play.methodCount", { count: plays.length })}`}
            </p>
            <p>
              {t("play.methodModel")}
              {!synthetic &&
                typeof error === "number" &&
                ` ${t("play.methodError", {
                  meters: error.toFixed(2),
                  feet: (error * 3.281).toFixed(1),
                })}`}
            </p>
          </div>
          <dl className="grid grid-cols-[56px_minmax(0,1fr)_56px_minmax(0,1fr)] content-start items-center gap-x-4 gap-y-6 font-[550] max-sm:gap-x-3 max-sm:text-[15px]">
            <dt aria-label={t("play.legend.oAria")}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2.4" />
              </svg>
            </dt>
            <dd>{t("play.legend.attacker")}</dd>
            <dt aria-label={t("play.legend.dashedAria")}>
              <ActionGlyph action="pass" width={52} />
            </dt>
            <dd>{t("play.legend.pass")}</dd>
            <dt aria-label={t("play.legend.ballAria")}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <circle cx="12" cy="12" r="11" fill="var(--color-ball)" />
              </svg>
            </dt>
            <dd>{t("play.legend.hasBall")}</dd>
            <dt aria-label={t("play.legend.zigzagAria")}>
              <ActionGlyph action="drive" width={52} />
            </dt>
            <dd>{t("play.legend.drive")}</dd>
            <dt aria-label={t("play.legend.xAria")}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d="M4 4 20 20M20 4 4 20" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
              </svg>
            </dt>
            <dd>{t("play.legend.defender")}</dd>
            <dt aria-label={t("play.legend.doubleAria")}>
              <ActionGlyph action="shot" width={52} />
            </dt>
            <dd>{t("play.legend.shot")}</dd>
          </dl>
        </div>
      </section>

      <footer className="bg-court-run pb-[env(safe-area-inset-bottom)] text-chalk">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6 text-sm`}>
          <Logo size={20} onCourt />
          <span>{dataSource}</span>
        </div>
      </footer>
    </div>
  );
};
