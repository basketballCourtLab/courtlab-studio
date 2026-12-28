import type { ActionKey, SceneDetail, SceneMeta } from "../types/studio";
import { formatGameClock } from "./spacing";

export const DID: Record<ActionKey, string> = {
  pass: "They passed.",
  drive: "They drove.",
  shot: "They shot.",
};

export const SAID: Record<ActionKey, string> = { pass: "pass", drive: "drive", shot: "shoot" };

const QUARTERS = ["First", "Second", "Third", "Fourth"];

/** "Fourth quarter, 46 seconds left. You have the ball." */
export function situation(meta: SceneMeta): string {
  const parts: string[] = [];
  if (meta.period) parts.push(QUARTERS[meta.period - 1] ? `${QUARTERS[meta.period - 1]} quarter` : "Overtime");
  if (typeof meta.game_clock === "number") {
    const seconds = Math.floor(meta.game_clock);
    const left = seconds >= 60 ? formatGameClock(seconds) : `${seconds} second${seconds === 1 ? "" : "s"}`;
    parts.push(`${left} left`);
  }
  return `${parts.length ? `${parts.join(", ")}. ` : ""}You have the ball.`;
}

/** Outcome of the whole possession, as a noun: "a missed three". */
export function outcomeText(meta: SceneMeta): string | null {
  switch (meta.outcome) {
    case "FGM":
      return "a made two";
    case "FGM3":
      return "a made three";
    case "FGX":
      return "a missed two";
    case "FGX3":
      return "a missed three";
    case "TO":
      return "a turnover";
    case "FOU":
      return meta.pts_scored ? `a foul and ${meta.pts_scored} point${meta.pts_scored === 1 ? "" : "s"}` : "a foul";
    default:
      return null;
  }
}

const DRIVE_END: Record<string, string> = {
  shotNearBasket: "They shot near the basket",
  kickout: "They kicked it out",
  pullup: "They pulled up",
  interiorPass: "They found a teammate inside",
  pullout: "They backed it out",
};

/** What came of it, using only what the event data records. */
export function aftermath(scene: SceneDetail): string {
  const detail = scene.meta.event_detail ?? {};
  const outcome = outcomeText(scene.meta);

  if (scene.action === "shot" && typeof detail.shot_outcome === "boolean" && scene.meta.outcome !== "FOU") {
    return `The ${detail.three ? "three" : "shot"} ${detail.shot_outcome ? "went in" : "missed"}.`;
  }
  if (scene.action === "drive") {
    if (detail.end_type === "turnover") return "They lost the ball on the drive.";
    const end = DRIVE_END[String(detail.end_type)];
    if (end) return outcome ? `${end}, and the possession ended in ${outcome}.` : `${end}.`;
  }
  return outcome ? `The possession ended in ${outcome}.` : "";
}
