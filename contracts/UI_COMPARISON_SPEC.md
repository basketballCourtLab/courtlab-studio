# UI Spec: 4-way What-if comparison

**Goal:** a visitor sees, without clicking, how far defenders end up from the attack after the real play and after a pass, drive or shot.

Use class strings, SVG values and Korean copy verbatim. This file overrides `UI_REDESIGN_PLAYIF.md` where they differ. No backend, data or `index.css` changes, and no new colors, gradients or fonts.

## 0. The code today

`UI_REDESIGN_PLAYIF.md` describes an older UI. Build on what exists:

- `/` already opens at the decision anchor, but in `관측` mode, so no What-if is visible. That is the bug to fix.
- `/` uses `<SyncStage simple>`: no video, sidebar, legend or gap switch. The sidebar (`MetricsAndReviewPanel`) exists only in `JobDetailPage`.
- On `/`, a What-if can start from any moment (`choice`, `momentAt`, `getChosenWhatIf`). Keep this.
- In `simple`, the tokens move to their +1.0s positions and the rings mark the **start**. In the full stage, the tokens stay observed and the rings mark **+1.0s**.
- `ActionGlyph` no longer exists. Section 2.2 defines a small one.

**Honesty rules**

1. No `정답`, `추천 선택`, `성공` or scoring probability as a claim. `가장 여유` is a distance fact.
2. Status is shown by words and fill, never red/green.
3. No valid `prediction` means no strip, no markers and no new buttons.
4. `metrics === null` means `–` and no status label. Never recompute around it.
5. `실제` is measured. `가정` comes from rules. Always label which is which.

## 1. Helpers: append to `lib/whatif.ts`

```ts
export type SpaceStatus = "여유 있음" | "보통" | "막힘";

/** Whole centimetres. Labels, deltas and ranking all use this, so they agree with the number shown. */
export const toCm = (m: number): number => Math.round(m * 100 + 1e-6);
export const formatM = (m: number): string => `${(toCm(m) / 100).toFixed(2)} m`;

const statusFor = (m: number, open: number, tight: number): SpaceStatus =>
  toCm(m) >= open ? "여유 있음" : toCm(m) >= tight ? "보통" : "막힘";
/** Average of the five attackers. */
export const teamStatus = (m: number) => statusFor(m, 270, 200);
/** One attacker. */
export const playerStatus = (m: number) => statusFor(m, 300, 180);

export const COMPARE_MAX_M = 4.5;
export const MODE_TITLES: Record<WhatIfMode, string> = {
  actual: "실제 경기", pass: "패스 가정", drive: "돌파 가정", shot: "슛 가정",
};

export interface ActualAfter { points: XY[]; spacing: Spacing }

/** Observed frame exactly 1s after the anchor. Null if missing, incomplete, or without metrics. */
export function getActualAfter(result: Result, anchorMs: number): ActualAfter | null {
  const frame = result.scenes.flatMap((s) => s.frames).find((f) => f.t_ms === anchorMs + WHAT_IF_MS);
  if (!frame?.metrics) return null;
  const points = pointsInPlayerOrder(result.players, frame.positions);
  const spacing = computeSpacing(result.players, points);
  return spacing && { points: points as XY[], spacing };
}

export interface Outcome {
  mode: WhatIfMode;
  /** At +1.0s. Null: unavailable. */
  spacing: Spacing | null;
  /** cm vs the real +1.0s; for "actual", vs the anchor. */
  deltaCm: number | null;
  widest: boolean;
  receiver: Player | null;
}
export interface Comparison {
  anchorMs: number;
  before: Spacing;
  actual: ActualAfter | null;
  /** Always actual, pass, drive, shot. */
  outcomes: Outcome[];
}

/** choice null: the scene's stored paths. */
export function buildComparison(result: Result, scene: Scene | null, choice: WhatIfChoice | null): Comparison | null {
  const runs = ACTIONS.map((a) => (choice ? getChosenWhatIf(result, a, choice) : getWhatIf(result, scene, a)));
  const first = runs.find((r) => r !== null);
  if (!first) return null;
  const actual = getActualAfter(result, first.anchorMs);
  const spacings = [actual?.spacing ?? null, ...runs.map((r) => r?.after ?? null)];
  const best = Math.max(...spacings.map((s) => (s ? toCm(s.meanNearest) : -1)));
  const outcomes = (["actual", ...ACTIONS] as WhatIfMode[]).map((mode, i): Outcome => {
    const spacing = spacings[i];
    const base = mode === "actual" ? first.before : actual?.spacing;
    return {
      mode,
      spacing,
      deltaCm: spacing && base ? toCm(spacing.meanNearest) - toCm(base.meanNearest) : null,
      widest: spacing !== null && toCm(spacing.meanNearest) === best,
      receiver: mode === "pass" ? runs[0]?.cast?.receiver ?? null : null,
    };
  });
  return { anchorMs: first.anchorMs, before: first.before, actual, outcomes };
}

/** Widest simulated action, skipping what really happened when that is known. */
export function defaultAction(c: Comparison, observed?: PredictionAction): PredictionAction | null {
  const usable = c.outcomes.filter((o) => o.mode !== "actual" && o.spacing);
  const others = usable.filter((o) => o.mode !== observed);
  const pool = others.length > 0 ? others : usable;
  if (pool.length === 0) return null;
  return pool.reduce((a, b) => (toCm(b.spacing!.meanNearest) > toCm(a.spacing!.meanNearest) ? b : a))
    .mode as PredictionAction;
}

export function deltaText(o: Outcome): string {
  if (o.deltaCm === null) return "비교할 실제 기록 없음";
  const m = (Math.abs(o.deltaCm) / 100).toFixed(2);
  if (o.mode === "actual") return `기준 대비 ${o.deltaCm > 0 ? "+" : o.deltaCm < 0 ? "-" : ""}${m} m`;
  if (Math.abs(o.deltaCm) <= 5) return "실제와 비슷";
  return o.deltaCm > 0 ? `실제보다 +${m} m 여유` : `실제보다 ${m} m 더 붙음`;
}

export function comparisonHeadline(c: Comparison): string {
  const known = c.outcomes.filter((o) => o.spacing);
  const top = known.filter((o) => o.widest);
  const mean = top[0].spacing!.meanNearest;
  const names = top.map((o) => `‘${MODE_TITLES[o.mode]}’`).join(", ");
  const lead = `${known.length}가지 중 1초 뒤 수비와 가장 멀어지는 쪽은 ${names}입니다(평균 ${formatM(mean)} · ${teamStatus(mean)}).`;
  if (!c.actual || top.some((o) => o.mode === "actual")) return lead;
  const real = c.actual.spacing.meanNearest;
  const gap = toCm(mean) - toCm(real);
  const tail = gap <= 5
    ? "와 비슷합니다."
    : `보다 ${(gap / 100).toFixed(2)} m 더 여유가 생깁니다.`;
  return `${lead} 실제 1초 뒤(${formatM(real)} · ${teamStatus(real)})${tail}`;
}
```

Deltas subtract the **rounded** values, so a fan can check them against the cards. Use `formatM`, not `toFixed(2)`: `(3.675).toFixed(2)` is `"3.67"`, but the card must show `3.68`.

## 2. New `components/WhatIfComparisonStrip.tsx`

```ts
export interface WhatIfComparisonStripProps {
  comparison: Comparison;
  mode: WhatIfMode;
  /** What really happened, if known for this anchor. */
  observedAction?: PredictionAction;
  onSelect: (mode: WhatIfMode) => void;
  /** Extra buttons on the right of the heading. */
  actions?: React.ReactNode;
}
```

### 2.1 Layout

```tsx
<section aria-labelledby="compare-title" className="min-w-0">
  <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 id="compare-title" className="subheading text-base text-ink">
      1초 뒤, 수비와 얼마나 떨어질까?{" "}
      <span className="text-sm font-normal tabular-nums text-muted">기준 {formatMs(comparison.anchorMs)}</span>
    </h2>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
  <p className="mt-1 text-sm tabular-nums text-ink">{comparisonHeadline(comparison)}</p>
  <div role="group" aria-label="1초 뒤 결과 비교" className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
    {/* 4 cards */}
  </div>
  <p className="mt-2 text-xs text-muted">
    득점 확률이나 ‘정답’이 아닌 수비 거리 기준 공간 비교입니다. 공격수 5명의 최근접 수비 거리 평균 기준: 여유 있음 ≥ 2.7 m · 보통 2.0–2.7 m · 막힘 &lt; 2.0 m (가정 경로는 규칙 기반 실험 시나리오)
  </p>
</section>
```

### 2.2 Card

Each card is one `<button type="button">`:

```tsx
<button type="button" aria-pressed={selected} disabled={!o.spacing} onClick={() => onSelect(o.mode)}
  className={`flex min-w-0 flex-col gap-1.5 rounded border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${
    selected ? "border-action bg-selected ring-1 ring-action" : "border-rule bg-surface"}`}>
  <span className="flex w-full items-center gap-1.5 text-sm font-semibold text-ink">
    {o.mode === "actual" ? <Eye className="h-4 w-4 flex-none" aria-hidden="true" /> : <ActionGlyph action={o.mode} />}
    <span className="min-w-0 flex-1">{MODE_TITLES[o.mode]} <span className="whitespace-nowrap text-xs font-normal text-muted">(+1.0초)</span></span>
    {selected && <Check className="h-4 w-4 flex-none" aria-hidden="true" />}
  </span>
  <span className="text-lg font-semibold tabular-nums text-ink">{formatM(mean)}</span>
  <span className="flex min-h-6 flex-wrap items-center gap-1">
    <SpaceBadge status={teamStatus(mean)} />
    {o.widest && <span className="whitespace-nowrap text-xs font-semibold text-ink underline underline-offset-2">가장 여유</span>}
  </span>
  {/* bar */}
  <span className="text-sm font-medium tabular-nums text-ink">{deltaText(o)}</span>
  <span className="text-xs tabular-nums text-muted">최대 여유: {o.spacing.mostOpen.player.label} · {formatM(o.spacing.mostOpen.distance)}</span>
  {note && <span className="text-xs text-muted">{note}</span>}
</button>
```

- `mean = o.spacing.meanNearest`; `selected = mode === o.mode`.
- If `spacing` is null, show the title and `–` only.
- `note`:
  - Pass with a receiver: `받는 선수: ${playerName(o.receiver)}`
  - `o.mode === observedAction`: `실제 선택도 ${ACTION_LABELS[o.mode]} · 규칙으로 계산한 경로`
  - If both apply, join them with ` · `.

**Bar**, the same scale on all four cards, with ticks at 2.0 and 2.7 m:

```tsx
<svg viewBox="0 0 450 24" preserveAspectRatio="none" className="h-2.5 w-full" aria-hidden="true">
  <rect width="450" height="24" fill="var(--rule)" />
  <rect width={Math.min(450, toCm(mean))} height="24" fill="var(--bar)" />
  <path d="M200 0V24M270 0V24" stroke="var(--surface)" strokeWidth="4" />
</svg>
```

**`ActionGlyph`**, local to this file:

```tsx
const GLYPHS: Record<PredictionAction, string> = {
  pass: "M2 12H18M13 7l5 5-5 5",
  drive: "M3 19C5 9 11 15 13 9S17 5 20 4M14 4h6v6",
  shot: "M3 19C6 5 15 3 19 13M15 14h8",
};
<svg viewBox="0 0 24 24" className="h-4 w-4 flex-none" fill="none" stroke="currentColor"
  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={GLYPHS[action]} /></svg>
```

### 2.3 `SpaceBadge`, exported and reused in the sidebar

```tsx
const BADGE: Record<SpaceStatus, string> = {
  "여유 있음": "border-action bg-action text-on-action",
  "보통": "border-rule bg-surface text-ink",
  "막힘": "border-dashed border-ink bg-ground text-ink",
};
<span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${BADGE[status]}`}>{status}</span>
```

The badges use only ink, surface and action tokens, so they work in both themes. The word carries the meaning; the fill only helps scanning.

## 3. `PublicLandingPage.tsx`

### 3.1 First view

```ts
/** What the player really did at each demo's stored anchor. From the catalog summaries. */
const OBSERVED_ACTIONS: Record<string, PredictionAction> = {
  "nba-2015-xmas-cle-gsw": "drive",
  "nba-2016-gsw-cle": "pass",
  "nba-2015-xmas-sas-hou": "pass",
  "nba-2015-xmas-lac-lal": "pass",
};
```

When the URL has neither `scene` nor `t`, in the same update that sets `loaded`:

1. `choice = { anchorMs: decision.prediction.anchor_ms, receiverId: null }`
2. `mode = defaultAction(buildComparison(result, decision, choice), OBSERVED_ACTIONS[demo.id])`; if either call returns null, stay in `actual`.
3. Seek to the anchor, paused.

Put these steps in one `openDecision(result, demoId)` function. Loading a demo, switching demos and `추천 순간으로` all use it.

| Demo | Opens with |
|---|---|
| CLE @ GSW | `패스 가정` |
| GSW @ CLE, SAS @ HOU, LAC @ LAL | `돌파 가정` |

Why CLE differs: LeBron really drove. Opening on `돌파 가정` would ask "what if James drove?" about a drive. The strip still marks drive as `가장 여유`.

An explicit `?scene=` or `?t=` keeps today's behavior: that moment, `관측` mode. The strip still shows.

### 3.2 State and handlers

```ts
const decisionScene = useMemo(() => result && findDecisionScene(result, activeScene), [result, activeScene]);
const recommendedMs = decisionScene?.prediction?.anchor_ms ?? null;
const comparison = useMemo(() => {
  if (!result || recommendedMs === null) return null;
  return buildComparison(result, decisionScene, choice ?? { anchorMs: recommendedMs, receiverId: null });
}, [result, decisionScene, recommendedMs, choice]);
```

- **`handleAssume(action, receiverId?, atMs = currentMs)`**: use `atMs` in `momentAt`. Court clicks keep using the current moment.
- **`handleSelectMode(next)`**, for cards and keys `1`–`4`:
  - No `comparison`: do nothing.
  - An action: `handleAssume(next, choice?.receiverId ?? undefined, comparison.anchorMs)`. Keeping the receiver stops the pass card from changing when it is clicked.
  - `actual`: pause, set mode `actual`, then `handleTimeChange(comparison.anchorMs + WHAT_IF_MS)`. The court now matches the card. If `comparison.actual` is null, seek to the anchor instead.
- **`handleWatchFromStart`**: `setMode("actual"); handleTimeChange(0); setPlaying(true);`. Do not call `handleTogglePlay`: it would replay the assumption.
- Scrubbing and playback leave `choice` alone, so the strip stays on its anchor.

### 3.3 Order on the page

Demo tabs → `<h1>` → `WhatIfComparisonStrip` → `SyncStage`. The strip takes the full width of `.demo-column`; the login panel stays beside it.

Pass `observedAction` only when `comparison.anchorMs === recommendedMs`.

Strip `actions`, Astryx `Button`:

| Button | Shown when | Action |
|---|---|---|
| `처음부터 보기 (0:00.0)` | Always | `handleWatchFromStart` |
| `이 순간으로 비교` | `mode === "actual"`, paused, and `momentAt(result, currentMs)` has an anchor other than `comparison.anchorMs` | `handleAssume` with the currently widest simulated action (`defaultAction(comparison)`) |
| `추천 순간으로` | `comparison.anchorMs !== recommendedMs` | `openDecision` |

## 4. `SyncStage.tsx`

### 4.1 Props and controls

- Add `comparison?: Comparison | null` and `onWatchFromStart?: () => void`.
- **Delete `modePicker` and `MODES`** from both layouts, and the old `추천 순간으로` button. The cards replace them. Remove `onSelectMode` if nothing uses it.
- Full-stage controls: `기준 시점 {time}` and `처음부터 (0:00.0)`, right-aligned.
- `const [showGaps, setShowGaps] = useState(simple);`
- `const [showActual, setShowActual] = useState(true);`
- Move the two switches into one `switches` element: `수비 간격선` and `실제 +1초 위치`. Render it in the full legend and, in `simple`, below the transport. Show the second switch only when `mode !== "actual" && comparison?.actual`.

### 4.2 Gap lines must follow the tokens

In `simple`, tokens move during an assumption, so gaps drawn from the observed frame would detach from them:

```ts
const shownSpacing = assumed
  ? computeSpacing(result.players, assumed.tracks.map((t) => trackAt(t.points, assumedS)))
  : spacing;
const gaps = showGaps ? shownSpacing : null;
```

Use `shownSpacing` for the switch's disabled state too. Line and label styles do not change.

### 4.3 Real +1.0s markers

Draw when `showActual && pathsVisible && mode !== "actual" && comparison?.actual && comparison.anchorMs === whatIf.anchorMs`. Attackers only: ten markers would hide the paths. Layer: after the What-if paths, before the player bodies.

```tsx
<g pointerEvents="none" aria-hidden="true">
  {result.players.map((p, i) => {
    if (p.role !== "attack") return null;
    const [x, y] = landscape(comparison.actual.points[i]);
    const r = isPhone ? 58 : 46;
    const d = `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`;
    return (
      <g key={p.id} transform={`translate(${x} ${y})`}>
        <path d={d} fill="none" stroke="var(--color-court-run)" strokeWidth={14} />
        <path d={d} fill="none" stroke="var(--color-chalk)" strokeWidth={6} />
        <text textAnchor="middle" dominantBaseline="central" fontSize={isPhone ? 46 : 36} fontWeight={650}
          fill="var(--color-chalk)" stroke="var(--color-court-run)" strokeWidth={8} paintOrder="stroke">{tokenLabel(p.label)}</text>
      </g>
    );
  })}
</g>
```

### 4.4 Legend

While the markers are drawn:

- Full stage: replace `◯ 1초 뒤 위치` with `◯ 가정 +1초 위치`, and add `◇ 실제 +1초 위치`.
- `simple`, before the existing caption: `번호 원: 가정 이동 · ◯ 출발 위치 · ◇ 실제 +1초 위치`. Here `◯` is **not** the +1.0s position.

### 4.5 `KeyResult`

Keep the sentence as a detail under the strip, and give it meaning. Add `actual?: number`: the same player's distance in `comparison.actual.spacing.openness`. The secondary text becomes:

`{from} m({playerStatus(before)}) → {to} m({playerStatus(after)}) · 실제로는 {actual.toFixed(1)} m({playerStatus(actual)})`

Omit the last part when `actual` is unknown. Let the row wrap on phones.

## 5. `JobDetailPage.tsx`

- `comparison = buildComparison(result, findDecisionScene(result, activeScene), null)`: stored paths. Uploads with `prediction: null` get null.
- Render the strip above the existing `SyncStage` + sidebar grid, `mb-6`, only when non-null. No `observedAction` and no `actions`.
- Its `actual` handling matches section 3.2: pause, then `handleTimeChange(anchor + 1000)`. Do the same for key `1`.
- Pass `comparison` and `onWatchFromStart` to `SyncStage`. The page still opens in `관측`.

## 6. `MetricsAndReviewPanel.tsx`

**공격수별 수비 여유**: after each distance, add `<SpaceBadge status={playerStatus(o.distance)} />`. Show distances with `formatM`. Under the list:

`선수별 기준: 여유 있음 ≥ 3.0 m · 보통 1.8–3.0 m · 막힘 < 1.8 m`

If `spacing` is null, keep the empty message and show `–`; no badges.

**`WhatIfComparison`**: title `What-if 스페이싱 비교`, still only in What-if mode. Replace the columns:

| `단위 m` | `기준` | `실제 +1초` | `{패스\|돌파\|슛} +1초` |
|---|---:|---:|---:|
| 공격 폭 | `before.attackWidth` | `actual.attackWidth` | `after.attackWidth` |
| 수비 폭 | `before.defenseWidth` | `actual.defenseWidth` | `after.defenseWidth` |
| 평균 수비 여유 | `before.meanNearest` | `actual.meanNearest` | `after.meanNearest` |

- Widths: label `proportional(1, { minWidth: 88 })`, then `pixel(52)`, `pixel(72)`, `pixel(72)`. The last column is semibold. Without an actual frame, show `–`.
- Use `getActualAfter(result, whatIf.anchorMs)`.
- Remove the `변화` column and the paragraph below: the strip covers both, and the paragraph's "실제 1초 뒤와의 차이가 아닙니다" would now be misleading.

## 7. Responsive and accessibility

- Below 1024px the strip is 2×2; from 1024px it is one row of four. No horizontal scroll at 360px; text wraps, never truncates.
- Cards are real buttons with `aria-pressed`. Their visible text is their accessible name, so add no `aria-label`.
- With reduced motion, the assumption jumps to its end state, as today.

## 8. Acceptance checks

Expected values at the stored anchors:

| Demo | 실제 | 패스 | 돌파 (`가장 여유`) | 슛 |
|---|---|---|---|---|
| CLE @ GSW | 2.08 보통, 기준 대비 -0.37 | 2.38 보통, +0.30 | 3.04 여유 있음, +0.96 | 2.31 보통, +0.23 |
| GSW @ CLE | 1.97 막힘, 기준 대비 -0.52 | 2.20 보통, +0.23 | 2.98 여유 있음, +1.01 | 2.16 보통, +0.19 |
| SAS @ HOU | 2.44 보통, 기준 대비 +0.08 | 2.72 여유 있음, +0.28 | 3.68 여유 있음, +1.24 | 2.03 보통, 0.41 더 붙음 |
| LAC @ LAL | 2.60 보통, 기준 대비 +0.59 | 2.61 보통, 실제와 비슷 | 3.70 여유 있음, +1.10 | 3.32 여유 있음, +0.72 |

1. Opening `/` shows the strip, a What-if mode from section 3.1, its paths, gap lines and five diamonds, with no click.
2. Every demo tab does the same. Values match the table.
3. Clicking a card, or pressing `1`–`4`, updates the court and the pressed card. The four values do not change.
4. `실제 경기` pauses the court at anchor + 1.0s in `관측`, without diamonds.
5. `처음부터 보기 (0:00.0)` plays the real clip from 0:00.0. The strip stays visible.
6. Pausing at another moment and pressing `이 순간으로 비교` recalculates all four cards and shows the new `기준` time. `추천 순간으로` returns to the first view.
7. Gap lines stay attached to the tokens while an assumption plays.
8. Clicking a teammate on the court updates the pass card and its `받는 선수`.
9. `?scene=…&t=…` opens that moment in `관측`.
10. An upload with `prediction: null` has no strip, diamonds or new buttons, and keys `1`–`4` do nothing.
11. A frame with `metrics: null` shows no badges.
12. Light and dark at 360, 768, 1024 and 1440px.
