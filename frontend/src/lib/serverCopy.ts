import type { ActionKey, HealthResponse, SimilarMatch, StatsSummaryResponse } from "../types/studio";
import { ApiError } from "../api/client";
import type { TranslateFn, TranslationKey } from "./i18n";
import { saidText } from "./playCopy";

/**
 * The API and the scene files carry some fixed Korean or English sentences. The ones
 * we know are translated here. Anything else, such as text in an imported file, is
 * shown as it came.
 */

// --- Regions ------------------------------------------------------------------

const REGION_KEYS: Record<string, TranslationKey> = {
  ra: "explorer.region.ra",
  far: "explorer.region.far",
  backcourt: "explorer.region.backcourt",
  paint: "explorer.region.paint",
  midrange: "explorer.region.midrange",
  perimeter: "explorer.region.perimeter",
  key: "explorer.region.key",
  top: "explorer.region.top",
  "top of key": "explorer.region.top",
  "left corner three": "explorer.region.leftCornerThree",
  "right corner three": "explorer.region.rightCornerThree",
  "left wing three": "explorer.region.leftWingThree",
  "right wing three": "explorer.region.rightWingThree",
  "top three": "explorer.region.topThree",
  "middle three": "explorer.region.topThree",
  "left corner two": "explorer.region.leftCornerTwo",
  "right corner two": "explorer.region.rightCornerTwo",
  "left wing two": "explorer.region.leftWingTwo",
  "right wing two": "explorer.region.rightWingTwo",
  "middle two": "explorer.region.middleTwo",
  "left corner": "explorer.region.leftCorner",
  "right corner": "explorer.region.rightCorner",
  "left wing": "explorer.region.leftWing",
  "right wing": "explorer.region.rightWing",
  "left elbow": "explorer.region.leftElbow",
  "right elbow": "explorer.region.rightElbow",
  "left slot": "explorer.region.leftSlot",
  "right slot": "explorer.region.rightSlot",
  "low post": "explorer.region.lowPost",
  "high post": "explorer.region.highPost",
};

/** "left wing three" -> localized label, falling back to the capitalized raw value. */
export function regionLabel(t: TranslateFn, region: string | null | undefined): string | null {
  if (!region) return null;
  const key = REGION_KEYS[region.toLowerCase()];
  return key ? t(key) : region[0].toUpperCase() + region.slice(1);
}

// --- Why a similar play is shown ------------------------------------------------

const MOVE = "(pass|drive|shot|미상 행동)";
// The game number at the end is left out: the card shows it anyway.
const GAME = String.raw`(?: \(경기 .+\))?$`;
const INSTEAD_KO = new RegExp(`^(?:합성 예시: )?유사(?:한)? (?:10명 )?배치에서 ${MOVE} 대신 ${MOVE} 선택${GAME}`);
const INSTEAD_EN = /^Similar spacing at anchor; offense chose (pass|drive|shot) instead of (pass|drive|shot)$/;
const SAME_KO = new RegExp(`^유사한 배치에서 동일하게 ${MOVE} 선택${GAME}`);
const CASE_KO = new RegExp(`^유사한 배치의 사례: ${MOVE} 선택${GAME}`);

/** Null when the match gives no reason. */
export function contrastText(t: TranslateFn, match: SimilarMatch): string | null {
  const raw = match.contrast_reason?.trim();
  if (!raw) return null;
  const move = (name: string) =>
    name === "미상 행동" ? t("telemetry.unknownMove") : saidText(t, name as ActionKey);

  let found = INSTEAD_KO.exec(raw);
  if (found) return t("telemetry.contrastInstead", { other: move(found[1]), chosen: move(found[2]) });
  found = INSTEAD_EN.exec(raw);
  if (found) return t("telemetry.contrastInstead", { chosen: move(found[1]), other: move(found[2]) });
  found = SAME_KO.exec(raw);
  if (found) return t("telemetry.contrastSame", { chosen: move(found[1]) });
  found = CASE_KO.exec(raw);
  if (found) return t("telemetry.contrastCase", { chosen: move(found[1]) });
  return raw;
}

// --- Notes about the data -------------------------------------------------------

const DENOMINATORS: Record<string, TranslationKey> = {
  "Eligible 5Hz pre-event windows (t = -2.0s..+1.0s, 10 players visible at anchor)": "telemetry.denominatorDataset",
  "Scenes in the uploaded CONTRACT v1 file (anchor may contain unobserved players)": "telemetry.denominatorUpload",
};

export function denominatorText(t: TranslateFn, stats: StatsSummaryResponse): string {
  const key = DENOMINATORS[stats.denominator_label];
  return key ? t(key) : stats.denominator_label;
}

/** Sentences that `Store._methodology_note` in backend/app/store.py joins into one note. */
const METHOD_PARTS: [RegExp, TranslationKey][] = [
  [/^공간 지표는 기준 시점.*? N<(\d+)이면 표본 부족으로 표시합니다\. 관찰 통계이며 인과 효과나 득점 확률이 아닙니다\.\s*/, "telemetry.methodBase"],
  [/^이 데이터는 행동별 동일 개수로 추출되어 .*?선택 빈도가 아닙니다\.\s*/, "telemetry.methodBalanced"],
  [/^장면은 스크린 포함·관측 완전성·모델 점수 순으로 .*?대표하지 않습니다\.\s*/, "telemetry.methodSelected"],
];

export function methodologyText(t: TranslateFn, note: string | null | undefined): string {
  let rest = note?.trim() ?? "";
  const out: string[] = [];
  for (const [pattern, key] of METHOD_PARTS) {
    const found = pattern.exec(rest);
    if (!found) continue;
    out.push(t(key, { min: found[1] ?? "" }));
    rest = rest.slice(found[0].length);
  }
  if (rest) out.push(rest);
  return out.join(" ");
}

const CAVEATS: Record<string, TranslationKey> = {
  "행동 분류 점수는 이벤트 0.2초 전 관측 기반 점수이며 득점 확률·승률·최선의 선택 추천으로 해석하지 않습니다.":
    "telemetry.caveatScores",
  "Action scores represent observational classification from 0.2s pre-event tracking only; not shot-success, win probability, or causal recommendation.":
    "telemetry.caveatScores",
  "합성 예시 데이터입니다. 실측 데이터(acb_b_rel512_scenes.json)를 data/ 폴더에 배치하면 자동 전환됩니다.":
    "telemetry.caveatSample",
};

export function caveatText(t: TranslateFn, health: HealthResponse | null): string | null {
  const raw = health?.caveat?.trim();
  if (!raw) return null;
  const key = CAVEATS[raw];
  return key ? t(key) : raw;
}

// --- Errors ---------------------------------------------------------------------

/** `fallback` says what failed. It is used when the server's own words would not help. */
export function errorText(t: TranslateFn, err: unknown, fallback: TranslationKey): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return t("error.readOnly");
    if (err.status === 413) return t("error.tooLarge");
    if (err.status === 429 && fallback === "toast.noteSaveFailed") return t("error.notesFull");
    // Validation details name the part of an imported file that is wrong.
    return err.status === 422 ? `${t(fallback)} ${err.message}` : t(fallback);
  }
  // fetch() rejects with a TypeError, worded by the browser, when nothing answers.
  return err instanceof TypeError ? t("error.noAnswer") : t(fallback);
}
