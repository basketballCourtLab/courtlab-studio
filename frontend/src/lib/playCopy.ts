import type { ActionKey, SceneDetail, SceneMeta } from "../types/studio";
import type { TranslateFn, TranslationKey } from "./i18n";
import { formatGameClock } from "./spacing";

export function didText(t: TranslateFn, action: ActionKey): string {
  return t(`did.${action}` as TranslationKey);
}

export function saidText(t: TranslateFn, action: ActionKey): string {
  return t(`said.${action}` as TranslationKey);
}

export function quarterShort(t: TranslateFn, period: number | null | undefined): string {
  if (!period) return t("common.unknownQuarter");
  return t("common.quarterShort", { period });
}

/** "Fourth quarter, 46 seconds left. You have the ball." */
export function situation(t: TranslateFn, meta: SceneMeta): string {
  const parts: string[] = [];
  if (meta.period) {
    const qKey = meta.period >= 1 && meta.period <= 4 ? (`quarter.${meta.period}` as TranslationKey) : "quarter.ot";
    parts.push(t(qKey));
  }
  if (typeof meta.game_clock === "number") {
    const seconds = Math.floor(meta.game_clock);
    const left =
      seconds >= 60
        ? formatGameClock(seconds)
        : t(seconds === 1 ? "situation.secondsOne" : "situation.secondsMany", { count: seconds });
    parts.push(t("situation.left", { left }));
  }
  return parts.length
    ? t("situation.withContext", { context: parts.join(", ") })
    : t("situation.base");
}

/** Outcome of the whole possession, as a noun: "a missed three". */
export function outcomeText(t: TranslateFn, meta: SceneMeta): string | null {
  switch (meta.outcome) {
    case "FGM":
    case "MADE_2PT":
      return t("outcome.FGM");
    case "FGM3":
    case "MADE_3PT":
      return t("outcome.FGM3");
    case "FGX":
      return t("outcome.FGX");
    case "FGX3":
      return t("outcome.FGX3");
    case "MISSED_SHOT":
      return t("outcome.missed");
    case "TO":
    case "TURNOVER":
      return t("outcome.TO");
    case "FOU":
      return meta.pts_scored
        ? t(meta.pts_scored === 1 ? "outcome.FOU_pts_one" : "outcome.FOU_pts_many", {
            count: meta.pts_scored,
          })
        : t("outcome.FOU");
    default:
      return meta.outcome || null; // a label we do not know, as it came
  }
}

const DRIVE_END_KEYS: Record<string, TranslationKey> = {
  shotNearBasket: "aftermath.driveEnd.shotNearBasket",
  kickout: "aftermath.driveEnd.kickout",
  pullup: "aftermath.driveEnd.pullup",
  interiorPass: "aftermath.driveEnd.interiorPass",
  pullout: "aftermath.driveEnd.pullout",
  stoppage: "aftermath.driveEnd.stoppage",
};

/** What came of it, using only what the event data records. */
export function aftermath(t: TranslateFn, scene: SceneDetail): string {
  const detail = scene.meta.event_detail ?? {};
  const outcome = outcomeText(t, scene.meta);

  if (scene.action === "shot" && typeof detail.shot_outcome === "boolean" && scene.meta.outcome !== "FOU") {
    if (detail.three) {
      return t(detail.shot_outcome ? "aftermath.threeMade" : "aftermath.threeMissed");
    }
    return t(detail.shot_outcome ? "aftermath.shotMade" : "aftermath.shotMissed");
  }
  if (scene.action === "drive") {
    if (detail.end_type === "turnover") return t("aftermath.driveTurnover");
    const endKey = DRIVE_END_KEYS[String(detail.end_type)];
    if (endKey) {
      const end = t(endKey);
      return outcome
        ? t("aftermath.driveEndWithOutcome", { end, outcome })
        : t("aftermath.driveEndOnly", { end });
    }
  }
  return outcome ? t("aftermath.endedIn", { outcome }) : "";
}
