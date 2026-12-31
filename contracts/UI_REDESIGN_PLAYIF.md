# UI Redesign: PlayIf What-if

> **PlayIf: "이 순간 패스 · 돌파 · 슛 중 다른 선택을 했다면, 10명의 움직임과 공간이 어떻게 달라졌을까?"**

Use class strings, SVG values and Korean copy verbatim. This file overrides `UI_DESIGN_SPEC.md` where they differ; everything else there still applies (theme rules, token sizes, ball rules, notes, page states). `index.css` does not change.

## 0. Rules and data

**Blocking dependency.** When this spec was written, every `data/demos/*/result.json` still had `prediction: null`, and `scripts/build_nba_demos.py:288` still wrote `None`. Without that data the UI correctly shows no What-if controls. Before release, each of the 4 demos needs one scene where:

- `anchor_ms` equals the `t_ms` of a frame in that scene, with 10 non-null positions and non-null `metrics`.
- `paths` has `pass`, `drive` and `shot`, each `positions_m[step 0..4][player 0..9] = [x, y]`.
- The player index follows `result.players` order. Step `k` is at `anchor_ms + (k + 1) * 200`.

**Honesty rules**

1. What-if UI depends only on valid `prediction` data, never on `data_source`. Uploads have `null`, so they get no mode bar, decision button, What-if card or guardrail.
2. `frame.metrics === null` means `–` for the metrics, no openness values and no gap lines. Never recompute around it.
3. Never hardcode the anchor time. Use `formatMs(prediction.anchor_ms)`; GSW @ CLE splits at 9.2s, not 8.0s.
4. Lines show **player movement, not the ball**. Do not draw a predicted ball.
5. No "better/worse" colors, recommendations, probabilities or rankings of the three choices.

## 1. Shared logic: new `frontend/src/lib/whatif.ts`

```ts
import type { FramePosition, Player, PredictionAction, Result, Scene } from "../types/api";

export type XY = [number, number];
export type WhatIfMode = "actual" | PredictionAction;
export const ACTIONS: PredictionAction[] = ["pass", "drive", "shot"];
export const ACTION_LABELS: Record<PredictionAction, string> = { pass: "패스", drive: "돌파", shot: "슛" };
export const WHAT_IF_MS = 1000;
/** Absorbs rounding of video.currentTime. */
export const ANCHOR_TOLERANCE_MS = 40;

const isXY = (p: unknown): p is XY =>
  Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n));

export interface Openness { player: Player; defender: Player; from: XY; to: XY; distance: number }
export interface Spacing { attackWidth: number; defenseWidth: number; meanNearest: number; openness: Openness[]; mostOpen: Openness }

/** Same formulas as backend _compute_metrics. points follows players order. Null unless all are known. */
export function computeSpacing(players: Player[], points: (XY | null | undefined)[]): Spacing | null {
  if (players.length !== 10 || points.length !== 10 || !points.every(isXY)) return null;
  const all = players.map((player, i) => ({ player, xy: points[i] as XY }));
  const attack = all.filter((p) => p.player.role === "attack");
  const defense = all.filter((p) => p.player.role === "defense");
  if (attack.length !== 5 || defense.length !== 5) return null;
  const width = (list: typeof all) => {
    const ys = list.map((p) => p.xy[1]);
    return Math.max(...ys) - Math.min(...ys);
  };
  const openness = attack.map((a) => {
    const near = defense
      .map((d) => ({ d, distance: Math.hypot(a.xy[0] - d.xy[0], a.xy[1] - d.xy[1]) }))
      .reduce((best, c) => (c.distance < best.distance ? c : best));
    return { player: a.player, defender: near.d.player, from: a.xy, to: near.d.xy, distance: near.distance };
  });
  return {
    attackWidth: width(attack),
    defenseWidth: width(defense),
    meanNearest: openness.reduce((sum, o) => sum + o.distance, 0) / 5,
    openness,
    mostOpen: openness.reduce((best, o) => (o.distance > best.distance ? o : best)),
  };
}

export function pointsInPlayerOrder(players: Player[], positions: FramePosition[]): (XY | null)[] {
  const byId = new Map(positions.map((p) => [p.player_id, p.xy_m]));
  return players.map((p) => byId.get(p.id) ?? null);
}

export interface WhatIf {
  anchorMs: number;
  before: Spacing;
  after: Spacing;
  /** One track per player: [anchor, +0.2s, +0.4s, +0.6s, +0.8s, +1.0s] */
  tracks: { player: Player; points: XY[] }[];
}

/** Null when anything is missing or malformed: that action is then unavailable. */
export function getWhatIf(result: Result, scene: Scene | null, action: PredictionAction): WhatIf | null {
  const pred = scene?.prediction;
  const steps = pred?.paths.find((p) => p.action === action)?.positions_m;
  const anchor = scene?.frames.find((f) => f.t_ms === pred?.anchor_ms);
  if (!pred || !anchor?.metrics || steps?.length !== 5) return null;
  if (!steps.every((s) => s.length === 10 && s.every(isXY))) return null;
  const start = pointsInPlayerOrder(result.players, anchor.positions);
  const before = computeSpacing(result.players, start);
  const after = computeSpacing(result.players, steps[4]);
  if (!before || !after) return null;
  return {
    anchorMs: pred.anchor_ms,
    before,
    after,
    tracks: result.players.map((player, i) => ({ player, points: [start[i] as XY, ...steps.map((s) => s[i])] })),
  };
}

export const availableActions = (result: Result, scene: Scene | null): PredictionAction[] =>
  ACTIONS.filter((a) => getWhatIf(result, scene, a) !== null);

/** The current scene if it has a What-if, else the next one that does, else the first. */
export function findDecisionScene(result: Result, scene: Scene | null): Scene | null {
  const usable = result.scenes.filter((s) => availableActions(result, s).length > 0);
  return usable.find((s) => s.id === scene?.id)
    ?? usable.find((s) => s.start_ms >= (scene?.end_ms ?? 0))
    ?? usable[0] ?? null;
}
```

`steps.map((s) => s[i])` is the transpose fix. Delete `extractPredictionPaths` and the local `ACTION_LABELS` from `SyncStage.tsx`.

## 2. Page state: `PublicLandingPage.tsx` and `JobDetailPage.tsx`

Replace `showPrediction` and `predictionAction` with `const [mode, setMode] = useState<WhatIfMode>("actual")`. Both pages use the same handler:

```ts
const handleSelectMode = useCallback((next: WhatIfMode) => {
  if (!result) return;
  if (next === "actual") { setMode("actual"); return; }         // keeps the current time
  const target = findDecisionScene(result, activeScene);
  if (!target?.prediction || !getWhatIf(result, target, next)) return;
  setPlaying(false);
  setActiveSceneId(target.id);
  setMode(next);
  seekTo(target.prediction.anchor_ms);                          // same seek path as scene selection
}, [result, activeScene, seekTo]);
```

If `JobDetailPage` has no `seekTo`, use its existing current-time plus `seekRequest` update.

- `const activeMode = mode !== "actual" && getWhatIf(result, activeScene, mode) ? mode : "actual"`. Pass `activeMode` as `mode` to `SyncStage` and `MetricsAndReviewPanel`.
- Reset to `"actual"` when the demo/job, scene or note is selected. Do not reset on scrub or play.
- **Scene boundary:** the anchor can be the first instant of its scene, so a video time of 7.999s would flip back to scene-01. In `handleTimeChange`, when `fromVideo`, not playing, and `Math.abs(tMs - seekRequest.tMs) <= ANCHOR_TOLERANCE_MS`, use `seekRequest.tMs` instead of `tMs`.

`SyncStage` props: remove `showPrediction`, `predictionAction`, `onTogglePrediction`, `onChangePredictionAction`; add `mode: WhatIfMode` and `onSelectMode: (mode: WhatIfMode) => void`. `MetricsAndReviewPanel` gains `mode: WhatIfMode`.

### Keyboard

| Key | Action | Ignored when focus is in |
|---|---|---|
| `Space`, `←`, `→` | Existing behavior | Existing `INTERACTIVE_SELECTOR` |
| `1` `2` `3` `4` | 관측, 패스, 돌파, 슛 → `handleSelectMode` | `input:not([type="range"]), textarea, select, [contenteditable]` |

Digits have the narrower guard because the mode button keeps focus after a click, and `2` then `3` must still work. Ignore digits with Alt/Ctrl/Cmd or `e.repeat`. With no usable prediction, digits do nothing.

Shortcut hint above the stage: `Space 재생/정지 · ← → 0.2초 이동`, plus ` · 1 관측 · 2 패스 · 3 돌파 · 4 슛` only if `findDecisionScene` is non-null.

## 3. Top band: `PublicLandingPage.tsx`

The grid stays `lg:grid-cols-[minmax(0,1fr)_360px]`: hero left, login right, stage below.

### 3.1 Hero (logged out)

```tsx
<h1 id="landing-title" className="heading text-2xl text-ink sm:text-3xl">만약 이 순간 패스했다면?</h1>
<p className="mt-2 max-w-[60ch] text-sm text-muted">
  패스 · 돌파 · 슛, 다른 선택이 10명의 움직임과 공간을 어떻게 바꾸는지 경기 영상과 2D 코트로 비교하세요.
</p>
<ol className="mt-4 grid grid-cols-1 gap-px overflow-hidden rounded border border-rule bg-rule sm:grid-cols-3">
  {PILLARS.map((p, i) => (
    <li key={p.title} className="flex min-w-0 items-baseline gap-2 bg-ground px-3 py-2">
      <span className="flex-none text-xs font-semibold tabular-nums text-muted">{i + 1}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">{p.title}</span>
        <span className="block text-xs text-muted">{p.detail}</span>
      </span>
    </li>
  ))}
</ol>
```

| `title` | `detail` |
|---|---|
| `관측 동기화` | `0.2초 단위 영상 · 2D 코트` |
| `What-if 비교` | `패스 · 돌파 · 슛 가정 경로와 공간 변화` |
| `내 영상 분석` | `MP4 업로드 · WM-09 검토 · 시점 메모` |

Cards heading row: `mb-2 mt-4`; left `NBA 경기 데모`, right `로그인 없이 What-if 체험`. This also tells visitors that What-if belongs to the demos, not to uploads.

### 3.2 `DemoGameCard`

Catalog items have no What-if field, so the question and tag come from a map keyed by demo ID. Each question is written from that demo's `summary`.

```ts
const WHAT_IF_QUESTIONS: Record<string, string> = {
  "nba-2015-xmas-cle-gsw": "르브론이 직접 돌파하지 않고 패스했다면?",
  "nba-2016-gsw-cle": "반대편 반스에게 돌리지 않고 돌파했다면?",
  "nba-2015-xmas-sas-hou": "약측 그린에게 넘기지 않고 돌파했다면?",
  "nba-2015-xmas-lac-lal": "코비가 낸스에게 내주지 않고 직접 슛했다면?",
};
```

Keep the button classes and the event/quarter row. Change the first row and replace the `전술:` row:

```tsx
<span className="flex w-full items-center justify-between gap-2">
  <span className="subheading text-base text-ink">{demo.matchup}</span>
  <span className="flex flex-none items-center gap-1.5">
    {question && <span className="rounded border border-rule bg-ground px-1.5 py-0.5 text-[11px] font-medium text-muted">What-if 가능</span>}
    {active && <Check className="h-4 w-4 flex-none text-action" aria-hidden="true" />}
  </span>
</span>
{/* existing event · quarter row */}
<span className="line-clamp-2 w-full text-sm font-medium text-ink">{question ?? demo.summary}</span>
```

Unknown demo IDs show the summary and no tag. Skeleton height: `h-[96px]`. A card click only opens the demo in 관측 mode; the decision button starts the What-if.

### 3.3 `LoginCard`

Replace only the sentence under the title: `로그인하면 내 팀 경기 영상(.mp4)을 업로드하고 시점 메모를 영구 저장할 수 있습니다.`

## 4. Court: `SyncStage.tsx`

### 4.1 Title row

Keep `2D 코트 동기화` and the scene title. Delete the `Sparkles` button and its action group. On the right, for every data source:

```tsx
<button type="button" aria-pressed={showGaps && spacing !== null} disabled={spacing === null}
  title={spacing === null ? "간격 지표가 없는 프레임입니다" : undefined}
  onClick={() => setShowGaps((v) => !v)}
  className="pick !min-h-[32px] border border-rule !px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50 max-sm:!min-h-[40px]">
  수비 간격선
</button>
```

`showGaps` is local state, default `false`. `spacing = obs.frame?.metrics ? computeSpacing(result.players, pointsInPlayerOrder(result.players, obs.frame.positions)) : null`.

### 4.2 What-if toolbar

Between the title row and the court. Render nothing if `findDecisionScene(result, scene)` is `null`.

**A. This scene has no What-if, but another does**

```tsx
<div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-ground px-3 py-2">
  <span className="text-xs text-muted">패스 · 돌파 · 슛을 비교할 수 있는 장면이 있습니다.</span>
  <button type="button" onClick={() => onSelectMode(availableActions(result, decisionScene)[0])}
    className="btn btn-primary !min-h-[40px] !px-3 text-sm max-sm:w-full">
    결정의 순간 보기 ({formatMs(decisionScene.prediction.anchor_ms)})
  </button>
</div>
```

One click pauses, changes scene, seeks to the anchor and turns on the first available mode (normally 패스).

**B. This scene has a What-if**

```tsx
<div className="flex flex-col gap-2 border-b border-rule bg-ground px-3 py-2 2xl:flex-row 2xl:items-center">
  <div role="group" aria-label="관측과 What-if 선택"
    className="grid min-w-0 flex-1 grid-cols-4 gap-px overflow-hidden rounded border border-rule bg-rule">
    {/* one button per mode: actual, pass, drive, shot */}
    <button type="button" aria-pressed={mode === m} disabled={m !== "actual" && !actions.includes(m)}
      onClick={() => onSelectMode(m)}
      className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-xs focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
        mode === m ? "bg-action font-semibold text-on-action" : "bg-surface font-medium text-ink hover:bg-selected"}`}>
      {m === "actual" ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <ActionGlyph action={m} width={32} />}
      <span className="whitespace-nowrap">{m === "actual" ? "관측" : `${ACTION_LABELS[m]} 가정`}</span>
    </button>
  </div>
  <button type="button" onClick={seekAnchor} className="btn !min-h-[40px] flex-none !px-3 text-xs tabular-nums">
    기준 시점 ({formatMs(anchorMs)})
  </button>
</div>
```

- `관측` has `title="관측 (Actual)"`.
- `seekAnchor`: `if (playing) onTogglePlay(); onTimeChange(anchorMs);`. It keeps the current mode.

### 4.3 Trajectories

`const whatIf = mode === "actual" ? null : getWhatIf(result, scene, mode)`.

Draw them only when `anchorMs - ANCHOR_TOLERANCE_MS <= currentMs <= anchorMs + WHAT_IF_MS`. During that second the tokens keep showing the **observed** movement over the fixed hypothetical paths. Outside it, hide the paths so they do not float away from the players; the mode, card and guardrail stay.

Points: `points.map((xy) => landscape(xy).join(",")).join(" ")`. Every polyline has `fill="none" strokeLinecap="round" strokeLinejoin="round"`.

| Track | `stroke` | `strokeWidth` (phone) | `strokeDasharray` | `opacity` |
|---|---|---:|---|---:|
| Attack, pass | `var(--color-pass)` | 12 (15) | `24 18` | 1 |
| Attack, drive | `var(--color-chalk)` | 12 (15) | `44 16 6 16` | 1 |
| Attack, shot | `var(--color-shot)` | 12 (15) | none | 1 |
| Defense, all | `var(--color-defense)` | 7 (9) | `12 16` | 0.55 |

Ring at `points[5]` (+1.0s), same stroke and opacity as its track, `fill="none"`, no dash: attack `r` 34 (42), `strokeWidth` 8 (10); defense `r` 24 (30), `strokeWidth` 6 (7).

If a player is selected, their track and ring use opacity 1. Other attackers drop to 0.45 and other defenders to 0.3. The whole layer has `pointerEvents="none" aria-hidden="true"`.

### 4.4 Gap lines

If `showGaps && spacing`, draw one `<line>` from each attacker to their nearest defender, using the current observed frame only, in every mode.

| Line | `stroke` | `strokeWidth` | `strokeDasharray` | `opacity` |
|---|---|---:|---|---:|
| Normal | `var(--color-court-muted)` | 5 | `10 14` | 0.7 |
| Most open | `var(--color-chalk)` | 9 | `2 18`, round caps | 1 |

Label only the most open line, at its midpoint: `{distance.toFixed(1)}m`, `fontSize` 48 (60 on phones), `fontWeight={650}`, `fill="var(--color-chalk)" stroke="var(--color-court-run)" strokeWidth={12} paintOrder="stroke"`, centered. The layer has `pointerEvents="none" aria-hidden="true"`.

### 4.5 Draw order

1. `CourtFloor`
2. Gap lines
3. Defense tracks and rings
4. Attack tracks and rings, then the selected player's
5. Selected player's past trail, **only in 관측 mode** (it is chalk, like the drive paths)
6. Player bodies
7. Ball
8. Numbers
9. Most-open distance label
10. Selected-player callout

### 4.6 Legend and guardrail

While a What-if mode is active, append to the existing legend row. The swatch needs the court background, because these colors are too pale on a white page:

```tsx
<span className="inline-flex items-center gap-1.5">
  <svg viewBox="0 0 28 12" width="28" height="12" className="rounded-sm bg-court" aria-hidden="true">
    <path d="M3 6H25" stroke={attackColor} strokeWidth="2.5" strokeDasharray={mode === "pass" ? "5 3" : mode === "drive" ? "8 3 1 3" : undefined} />
  </svg>
  공격 가정 이동
</span>
{/* same swatch: stroke var(--color-defense), strokeWidth 1.5, strokeDasharray "3 3" */}
<span>수비 가정 반응</span>
<span>◯ +1.0초 위치</span>
<span>선은 선수 이동이며 공의 궤적이 아닙니다</span>
```

Directly below the legend, whenever `mode !== "actual"`:

```tsx
<p role="note" className="border-t border-rule bg-selected px-3 py-2 text-xs text-ink">
  실험용 What-if 가정 경로 (기준 시점 +1.0초) · 득점 확률이나 정답 추천이 아닌 선택별 공간 변화 탐색용입니다.
  {!pathsVisible && " 경로를 다시 보려면 ‘기준 시점’을 누르세요."}
</p>
```

Add `<p className="sr-only" aria-live="polite">` that announces `패스 가정 경로를 표시합니다.` (or 돌파, 슛) and `관측 화면으로 돌아왔습니다.` on mode changes only.

## 5. Sidebar: `MetricsAndReviewPanel.tsx`

Section class: `space-y-3 rounded border border-rule bg-surface p-3`. Order:

1. Data status (collapsible)
2. Review banner, unchanged, if needed
3. What-if card, if a mode is active
4. Spacing metrics
5. Openness
6. Scene selector
7. Player chips, unchanged

### 5.1 Compact `PipelineSummary`

```tsx
<details open={review > 0} className="rounded border border-rule text-xs">
  <summary className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 px-3 py-1.5">
    <span className="font-semibold text-ink">데이터 상태</span>
    <span className="flex min-w-0 items-center gap-2">
      <span className={`tabular-nums ${review > 0 ? "font-medium text-warn" : "text-muted"}`}>검토 {total > 0 ? review : "–"}</span>
      <DataSourceBadge source={result.data_source} />
    </span>
  </summary>
  <div className="border-t border-rule p-3">{/* existing dl + caveat, unchanged */}</div>
</details>
```

NBA demos start closed. Uploads with frames to review start open, so their caveat is visible.

### 5.2 What-if card

```tsx
<section aria-labelledby="whatif-title">
  <div className="mb-2 flex items-baseline justify-between gap-2">
    <h2 id="whatif-title" className="subheading text-sm text-ink">What-if 스페이싱 비교</h2>
    <span className="text-xs text-muted">실험용 · 단위 m</span>
  </div>
  <div className="overflow-hidden rounded border border-rule">
    <table className="w-full table-fixed text-xs tabular-nums">
      <colgroup><col /><col className="w-[60px]" /><col className="w-[68px]" /><col className="w-[56px]" /></colgroup>
      <thead className="bg-ground text-muted">…</thead>
      <tbody className="divide-y divide-rule">…</tbody>
    </table>
    <dl className="border-t border-rule px-3 py-2 text-xs">…</dl>
  </div>
  <p className="mt-1.5 text-xs text-muted">Δ는 기준 시점 대비 변화이며, 실제 1초 뒤와의 차이가 아닙니다.</p>
</section>
```

- Header cells, `px-2 py-1.5 font-medium`, first left-aligned and the rest right-aligned: `지표`; `기준` + `<br/>` + `{formatMs(anchorMs)}`; `{패스|돌파|슛} 가정` + `<br/>` + `+1.0초`; `Δ`.
- Rows, `px-2 py-2`: `<th scope="row" className="text-left font-normal text-muted">`; before `text-ink`; after `font-semibold text-ink`; Δ `text-muted`.

| Row | Values |
|---|---|
| `공격 폭` | `attackWidth` |
| `수비 폭` | `defenseWidth` |
| `공격수-최근접 수비수 평균 거리` | `meanNearest` |

- Values use `toFixed(2)`. Δ is always signed (`+0.42`, `-0.31`); a rounded zero is `0.00`, never `-0.00`.
- `dl`, two rows of `flex justify-between gap-3`: `최대 오픈 (기준)` → `{mostOpen.player.label} · {distance.toFixed(2)} m`; `최대 오픈 (가정)` → the same from `after`, with `font-semibold text-ink`.
- The card always compares the anchor with +1.0s. It does not change while the video plays.

### 5.3 Spacing metrics

Keep the title, observation time, values, deltas and `–`. Replace the three separate boxes with one `group-box`, rows `flex items-baseline justify-between gap-2 px-3 py-2`, value `text-base font-semibold tabular-nums text-ink`. While a What-if mode is active, the title is `공간 지표 (관측)`.

### 5.4 Openness

Use the same `spacing` rule as section 4.1.

```tsx
<h3 className="subheading mb-2 text-sm text-ink">공격수별 수비 여유 거리</h3>
<div className="group-box">
  {spacing.openness.map((o) => (
    <button key={o.player.id} type="button" aria-pressed={selectedPlayerId === o.player.id}
      onClick={() => onSelectPlayer(selectedPlayerId === o.player.id ? null : o.player.id)}
      aria-label={`${o.player.label}, 최근접 수비수 ${o.defender.label}, ${o.distance.toFixed(2)}미터${isMax ? ", 최대 여유" : ""}`}
      className="grid min-h-[34px] w-full grid-cols-[88px_minmax(0,1fr)_48px_54px] items-center gap-2 px-3 py-1 text-left text-xs max-sm:min-h-[44px]">
      <span className="truncate font-medium text-ink">{o.player.label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-selected">
        <span className="block h-full rounded-full bg-bar" style={{ width: `${Math.min(100, (o.distance / 8) * 100)}%` }} />
      </span>
      <span className="text-right tabular-nums text-ink">{o.distance.toFixed(2)} m</span>
      <span>{isMax && <span className="whitespace-nowrap rounded border border-rule bg-ground px-1 py-0.5 text-[11px] font-semibold text-ink">최대 여유</span>}</span>
    </button>
  ))}
</div>
```

- Keep `result.players` order. Sorting would make rows jump during playback.
- The bar scale is fixed at 8 m, so lengths are comparable between frames.
- `isMax`: `o === spacing.mostOpen`.
- If `spacing` is null, replace the list with `<p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">– 간격 지표가 없는 프레임입니다.</p>`.

### 5.5 Scene selector

Keep its behavior and review badges; reduce row padding to `py-1.5`. Scenes with a usable What-if get a `What-if` tag before the status badge, using the class from section 3.2.

## 6. Responsive behavior

| Width | Behavior |
|---|---|
| `< 640px` | Pillars and cards in one column. Decision button full width. Four modes stay in one row, glyph above label. Phone SVG sizes |
| `640–1023px` | Three pillars, cards 2×2, video above court |
| `1024–1279px` | Hero + 360px login. Video and court 50:50. Panel below the stage |
| `>= 1280px` | Video and court 2:3 with the 360px sidebar |

No horizontal page scroll at 360px.

## 7. Acceptance checks

1. Logged out at `/`: the headline, 3 pillars, 4 questions and login card are in one band at 1280px.
2. In scene-01, one click on `결정의 순간 보기` pauses at the anchor in scene-02 with 패스 가정 active. It stays in scene-02 after the seek finishes.
3. GSW @ CLE shows its own anchor time, not `0:08.0`.
4. Each mode draws exactly 10 tracks of 6 points and 10 rings. Each track starts at its player's token at the anchor.
5. 패스, 돌파 and 슛 differ by color **and** dash. Defense paths are thinner and fainter. Numbers, ball and callout stay on top.
6. The guardrail shows in all three What-if modes and never in 관측.
7. At the anchor, the card's `기준` values match that frame's API `metrics` to 2 decimals.
8. An upload with `prediction: null` has no What-if UI, and keys 1–4 do nothing.
9. A frame with `metrics: null` shows `–`, no openness rows and no gap lines, and the gap toggle is disabled.
10. Click 패스 가정, then press `3`: 돌파 가정 opens. Typing `3` in a note or the email field changes nothing.
11. Light and dark at 360, 1024, 1280 and 1440px.
