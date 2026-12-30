# UI Design Spec: WM-09 + Public NBA Demo (choice 2-1)

Implement class strings, SVG numbers and Korean copy verbatim. Catalog data (matchup, date, duration, tag) always comes from the API; values shown here are samples.

**Contract names used** (from the WM-09 plan): `data_source: "nba_sportvu_demo" | "user_video" | "synthetic"`, `frame.ball_xy_m: [number, number] | null`, `pipeline_meta`, ball status `"verified" | "unverified_hidden"`. This spec writes the status as `pipeline_meta.ball_status`. If the OpenAPI contract nests or names it differently, follow OpenAPI.

## 1. Theme rules

- Use only existing tokens and classes: `heading`, `subheading`, `btn`, `btn-primary`, `pick`, `field`, `group-box`. Do not add colors, shadows, gradients or fonts. `index.css` needs no change.
- Cards: `rounded border border-rule bg-surface` (4px, 1px). Padding `p-4`; the intro and login cards use `p-4 sm:p-5`.
- Text sizes: page title `text-2xl`, section title `text-sm`, body `text-sm`, meta `text-xs`. Nothing under 11px in HTML.
- Numbers: `tabular-nums`. Icons: lucide, `h-4 w-4`, `aria-hidden="true"`.
- Court colors do not change with the theme. Never put page tokens (`--ink`, `--surface`) inside the court SVG.
- Orange (`--color-ball`) on the court means **the ball only**. The selection ring and trail therefore change to chalk (section 5.4).

## 2. Routes and page states

| URL | Logged out | Logged in |
|---|---|---|
| `/` | Landing, first catalog demo | `JobsPage` + demo strip (section 9) |
| `/login` | Landing, email focused | Redirect to `/` (existing) |
| `/demos/:id` | Landing, that demo selected | Demo page without login card (section 3.4) |
| `/jobs/:id` | Landing + return notice in login card | `JobDetailPage` |

- Selecting a card calls `navigate("/demos/:id")`. No reload and no scroll change. Reset: `playing=false`, time to first scene start, selected player, active note, prediction off. Ignore late responses for a previously selected demo.
- `/jobs/:id` while logged out: keep that full URL (including `scene` and `t`) as `returnTo` in `App`, so it survives demo switching. After login, navigate to it.
- Temporary notes are kept in memory per demo ID. They survive demo switching and are lost on refresh. Never send them to the server.

## 3. `PublicLandingPage.tsx`

### 3.1 Skeleton

```tsx
<div className="min-h-screen bg-ground">
  <AppHeader user={null} onLoginClick={focusLogin} />
  <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
    <section aria-labelledby="landing-title" className="min-w-0 rounded border border-rule bg-surface p-4 sm:p-5">…intro + cards…</section>
    <section id="coach-login" aria-labelledby="login-title" className="scroll-mt-20 rounded border border-rule bg-surface p-4 max-lg:order-last sm:p-5">…login…</section>
    <section id="demo-stage" aria-label="NBA 경기 데모" className="min-w-0 scroll-mt-20 lg:col-span-2">…stage…</section>
  </main>
</div>
```

Desktop: intro and login side by side, stage below. Below 1024px: intro, stage, login; the sticky header button reaches login from anywhere.

### 3.2 Intro and game cards

```tsx
<h1 id="landing-title" className="heading text-2xl text-ink">경기 영상과 2D 코트를 한 화면에서 검토하세요</h1>
<p className="mt-2 max-w-[60ch] text-sm text-muted">경기 영상과 2D 코트를 0.2초 단위로 동기화해 스페이싱과 전술을 검토합니다.</p>
<div className="mb-2 mt-5 flex items-baseline justify-between gap-2">
  <h2 className="subheading text-sm text-ink">NBA 경기 데모</h2>
  <span className="text-xs text-muted">로그인 없이 체험</span>
</div>
<div role="group" aria-label="데모 경기 선택" className="grid grid-cols-1 gap-2 sm:grid-cols-2">…cards…</div>
```

Card (`DemoGameCard`, also used in section 3.4):

```tsx
<button type="button" aria-pressed={active} onClick={…}
  className={`flex min-h-[44px] w-full min-w-0 flex-col gap-1 rounded border px-3 py-2.5 text-left transition-colors ${
    active ? "border-action bg-selected" : "border-rule bg-surface hover:bg-selected/60"}`}>
  <span className="flex w-full items-center justify-between gap-2">
    <span className="subheading text-base text-ink">CLE @ GSW</span>
    {active && <Check className="h-4 w-4 flex-none text-action" aria-hidden="true" />}
  </span>
  <span className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted">
    <span className="font-medium text-ink">2015 크리스마스</span><span>1쿼터 · 15초</span>
  </span>
  <span className="w-full truncate text-xs text-muted">전술: 하프코트 스페이싱</span>
</button>
```

- Below 640px, keep one column and place the event and quarter on one line. Do not use a carousel.
- If an event name is missing, show the date as `2016.01.18`.

### 3.3 Demo stage

```tsx
<div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
  <h2 className="subheading text-base text-ink">{matchup} · {eventLabel}</h2>
  <p className="hidden text-xs text-muted lg:block">Space 재생/정지 · ← → 0.2초 이동</p>
</div>
<div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
  <SyncStage … />
  <div className="min-w-0 space-y-4"><MetricsAndReviewPanel … /><NotesPanel demoMode … /></div>
</div>
```

States:

| State | UI |
|---|---|
| Catalog loading | 4 card placeholders: `h-[86px] rounded border border-rule bg-ground`, no shimmer |
| First result loading | Box `min-h-[420px] rounded border border-rule bg-surface` with the existing spinner row: `데모를 불러오는 중…` |
| Switching demo | New card becomes active at once; keep the old stage with `opacity-60 pointer-events-none` and `aria-busy="true"` until the new result arrives. Pause it first |
| Error | Existing danger alert + `btn` `다시 시도`: `데모를 불러오지 못했습니다.` Login stays usable |
| Empty catalog | `현재 볼 수 있는 데모가 없습니다.` |
| Unknown demo ID | `데모를 찾을 수 없습니다. 위에서 다른 경기를 선택해 주세요.` No card is active |
| `playback_url: null` | Existing video-off panel; the court still plays |

**Keyboard handler:** ignore events whose target is inside `input, textarea, select, button, a, [role="button"], [contenteditable]`. Otherwise Space on a focused game card toggles playback instead of selecting the card. Apply the same guard in `JobDetailPage`.

### 3.4 `/demos/:id` when logged in

Same page with `backToJobs` in the header and no login or intro card. The first section contains only the `NBA 경기 데모` title and four cards in `grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4`, spanning `lg:col-span-2`. `NotesPanel` stays in `demoMode`, with its login action hidden.

## 4. Header and login card

### 4.1 `AppHeader`

- Add prop `onLoginClick?: () => void`.
- Pill, directly after the logo: `<span className="hidden flex-none rounded border border-rule bg-ground px-2 py-0.5 text-xs font-medium text-muted sm:inline-block">WM-09 프로토타입</span>`. With `backToJobs`, use `lg:inline-block` instead of `sm:inline-block`.
- Below 640px the pill does not fit beside the button. On the landing page, show the same pill above the `h1` with `mb-2 inline-block sm:hidden`.
- Logged-out button, after the theme toggle: `<button type="button" className="btn btn-primary !min-h-[36px] !px-3 text-sm">코치 로그인</button>`.

```ts
const focusLogin = () => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById("coach-login")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  document.getElementById("login-email")?.focus({ preventScroll: true });
};
```

### 4.2 Inline login card

Extract the form from `LoginPage` into `LoginCard` with the same submit logic, IDs and error handling. `LoginPage` is no longer routed.

1. `<h2 id="login-title" className="subheading text-base text-ink">코치 로그인</h2>`
2. `<p className="mt-1 text-xs text-muted">로그인하면 내 경기 영상(.mp4) 업로드와 메모 영구 저장을 사용할 수 있습니다.</p>`
3. If `returnTo`: `<p role="status" className="mt-3 rounded border border-rule bg-selected px-3 py-2 text-xs text-ink">로그인하면 요청한 분석 작업으로 이동합니다.</p>`
4. Form: `mt-4 space-y-3`, existing labels and `.field`, existing danger alert, full-width `btn btn-primary` `로그인`.
5. Quick fill: `mt-4 border-t border-rule pt-3`; label `<p className="mb-2 text-xs font-medium text-muted">데모 계정 자동 입력</p>`; then `grid grid-cols-2 gap-2` with two buttons:

```tsx
<button type="button" title={acc.email} aria-label={`${acc.label} 계정 자동 입력`}
  className="btn !min-h-[40px] !px-2 text-xs">김코치 · A팀</button>
```

The second is `박코치 · B팀`. A chip fills both fields, clears errors and moves focus to the submit button. It does not submit. Drop the old password line and descriptions.

## 5. `SyncStage.tsx`

### 5.1 Layout and labels

- Inner split: replace `lg:grid-cols-2` with `lg:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`. At 1280px and up the sidebar leaves about 856px, and an even split makes jersey numbers too small.
- Court wrapper padding: `p-0 sm:p-3` (was `p-2 sm:p-3`).
- Video title by source: `nba_sportvu_demo` → `좌표 재구성 프리뷰`; otherwise `원본 경기 영상`. The NBA preview is generated from coordinates, so never call it original or broadcast footage.
- Beside the video title, add the source badge from section 6.1.
- Court SVG: change `role="img"` to `role="group"`, because it contains player buttons.

### 5.2 Token sizes

viewBox stays `0 0 2800 1500`. Choose the set with `useMedia(PHONE)`.

| Units | Default | Phone |
|---|---:|---:|
| Attacker disc radius `r` | 52 | 64 |
| Attacker number font | 60 | 76 |
| Defender center disc radius | 40 | 50 |
| Defender arm, from / to (x and y) | 28 / 46 | 35 / 57 |
| Defender arm stroke | 14 | 17 |
| Defender number font | 52 | 64 |
| Hit circle radius (transparent) | 72 | 90 |
| Selection ring radius / stroke | 66 / 10 | 78 / 10 |
| Ball radius / dark stroke | 22 / 6 | 28 / 7 |
| Ball chalk ring radius / stroke | 28 / 5 | 35 / 6 |
| Callout font / height | 60 / 80 | 76 / 100 |

Two digits fit inside both discs. Attacker numbers render at about 10px on a 1440px desktop and 9 to 10px on a 390px phone.

### 5.3 Labels

**Tokens show the jersey number only.** A full `#30 Curry` is about four times wider than a token. Full labels appear in the callout, player chips and `aria-label`.

```ts
/** "#30 Curry" -> "30", "30" -> "30", "1번" -> "1" */
const tokenLabel = (label: string) => label.match(/\d{1,2}/)?.[0] ?? Array.from(label.trim()).slice(0, 2).join("");
```

- Attacker: chalk disc, number `#10201b`, `fontWeight={650}`, `textAnchor="middle"`, `dominantBaseline="central"`.
- Defender: keep the X, but put the number in its center. This removes the current label below the X, which touches the arms and nearby players.

```tsx
// a = arm start, b = arm end
<path d={`M${-b} ${-b}L${-a} ${-a}M${a} ${a}L${b} ${b}M${b} ${-b}L${a} ${-a}M${-a} ${a}L${-b} ${b}`}
  fill="none" stroke="var(--color-defense)" strokeWidth={armStroke} strokeLinecap="round" />
<circle r={discR} fill="var(--color-court-run)" stroke="var(--color-defense)" strokeWidth={5} />
```

Defender number: fill `var(--color-defense)`, `stroke="var(--color-court-run)" strokeWidth={10} paintOrder="stroke"`, same weight and centering.

Add these as `NumberedDefender` plus a separate number `<text>` in `Court.tsx`. Call `Attacker` without `label`, since numbers move to their own layer.

### 5.4 Draw order

1. Court floor
2. Prediction paths (existing)
3. Selected trail: `stroke="var(--color-chalk)" strokeWidth={8} opacity={0.65}`
4. Bodies: defenders, attackers, then the selected player. Each holds its hit circle and handlers. Selection ring: `stroke="var(--color-chalk)"`
5. Ball
6. Numbers, in the same player order; `pointerEvents="none" aria-hidden="true"`
7. Selected-player callout

Numbers sit above the ball so a ball handler stays identifiable. When two players' bodies overlap, show the overlap. Never shift a token from its measured position.

### 5.5 Ball

Render only when `pipeline_meta.ball_status === "verified"`, the frame is observed and `ball_xy_m` is non-null. Do not hold, interpolate or infer a position, and do not recolor the nearest attacker.

```tsx
const [bx, by] = landscape(frame.ball_xy_m);
<g transform={`translate(${bx} ${by})`} pointerEvents="none" role="img" aria-label="공 위치">
  <circle r={ringR} fill="none" stroke="var(--color-chalk)" strokeWidth={ringStroke} />
  <circle r={ballR} fill="var(--color-ball)" stroke="#10201b" strokeWidth={ballStroke} />
</g>
```

The dark stroke separates orange from chalk players; the chalk ring separates it from the green court.

### 5.6 Selected-player callout

One at a time, so callouts cannot collide with each other. Full `player.label`, cut to 16 characters with `…`.

```ts
const units = Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 0.62 : 1), 0);
const w = units * font + 40;
const offset = selectionR + 18 + h / 2;                                // default 124, phone 146
const x = Math.max(w / 2 + 12, Math.min(2800 - w / 2 - 12, cx));
const y = cy - offset - h / 2 < 12 ? cy + offset : cy - offset;        // flip below at the top edge
```

`<rect rx={8} fill="var(--color-court-run)" stroke="var(--color-chalk)" strokeWidth={4} />` and centered chalk text, weight 650. The group has `pointerEvents="none" aria-hidden="true"`.

### 5.7 Court status line

Below the court, before the missing-player chips: `flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule bg-surface px-3 py-1.5 text-xs text-muted`.

- Legend: `○ 공격`, `× 수비`, and, only when the ball is verified, an `h-2.5 w-2.5 rounded-full border border-ink bg-ball` dot with `공`.
- Verified, but null in this frame: replace `공` with `이 프레임 공 관측 없음`.
- `unverified_hidden`: `공 위치 미채택 · 숨김`.

## 6. WM-09 diagnostic strip

First child of `MetricsAndReviewPanel`, above scene selection. Component: `PipelineSummary`.

### 6.1 Labels

| `data_source` | Badge |
|---|---|
| `nba_sportvu_demo` | `NBA SportVU 실측` |
| `user_video` | `업로드 분석 · WM-09` |
| `synthetic` | `합성 샘플` |

Badge class: `inline-flex flex-none rounded border border-rule bg-ground px-2 py-0.5 text-xs font-medium text-ink`.

| Ball status | Text | Class |
|---|---|---|
| `verified` | `공 위치 표시` | `text-ink` |
| `unverified_hidden` | `WM-09 기준 미채택 · 숨김` | `text-warn` |
| Missing | `공 정보 없음` | `text-muted` |

### 6.2 Markup

```tsx
<div>
  <div className="mb-2 flex items-center justify-between gap-2">
    <h2 className="subheading text-sm text-ink">데이터 상태</h2>{badge}
  </div>
  <dl className="group-box text-xs">
    <div className="flex items-center justify-between gap-3 px-3 py-2"><dt className="text-muted">공</dt><dd className="font-medium">…</dd></div>
    <div className="flex items-center justify-between gap-3 px-3 py-2"><dt className="text-muted">관측 프레임</dt><dd className="font-medium tabular-nums text-ink">75 / 75</dd></div>
    <div className="flex items-center justify-between gap-3 px-3 py-2"><dt className="text-muted">검토 필요 프레임</dt><dd className="font-medium tabular-nums">0 (0%)</dd></div>
  </dl>
  <p className="mt-2 text-xs text-muted">{caveat}</p>
</div>
```

- Counts cover all scenes. Observed means at least one player position is non-null. Review required means `review_state === "review_required"`. With no frames, show `–`.
- The review value uses `text-warn` above zero, otherwise `text-ink`.
- Caveats:
  - NBA: `선수와 공은 SportVU 실측 좌표입니다. 영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다.`
  - Upload: `자동 추적 결과입니다. 선수 누락과 번호 바뀜이 있을 수 있어 원본 영상과 함께 확인하세요.`
  - Synthetic: `기능 확인용 합성 데이터이며 실제 경기가 아닙니다.`

Keep the existing review banner. The strip summarizes the clip; the banner explains the current scene or frame.

## 7. `NotesPanel.tsx` in `demoMode`

New props: `demoMode?: boolean`, `onRequestLogin?: () => void`. In demo mode, submit builds a local note and calls `onNoteCreated`; it must not call `api.createNote`. Give local notes an ID starting with `local-`.

- Title: `전술 메모`.
- Notice, between title and form:

```tsx
<div className="mb-3 rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
  <p>직접 쓴 메모는 이 브라우저에서만 보이며 새로고침하면 사라집니다.</p>
  {onRequestLogin && (
    <button type="button" onClick={onRequestLogin}
      className="mt-1 inline-flex min-h-[32px] items-center font-semibold text-action underline underline-offset-2">로그인하고 내 영상에 저장하기</button>
  )}
</div>
```

- The action runs `focusLogin`. Demo notes are not carried over to the account, so do not add copy that says they are.
- Submit button: `임시 메모 추가`. Placeholder: `이 시점의 스페이싱이나 로테이션을 적어 보세요…`
- Order the list by `t_ms`. Beside each scene title, add a tag with `rounded border px-1.5 py-0.5 text-[11px] font-medium`: seeded `예시` (`border-rule text-muted`), local `임시` (`border-warn/40 text-warn`).
- Clicking a note pauses, then moves the video, court and timeline to `t_ms` (existing behavior).

## 8. Accessibility

- Selected cards use a border, fill, check icon and `aria-pressed`, not color alone.
- Add `<p className="sr-only" aria-live="polite">` that announces `{matchup} 데모를 열었습니다.` after a switch. Do not announce playback time.
- Court players stay keyboard-operable. Player chips are the full-size alternative to small court targets.

## 9. `JobsPage` demo strip

Between `ClipUploader` and the recent jobs section. Hide the whole strip if the catalog is empty or fails; it must not block jobs.

```tsx
<section aria-labelledby="demo-strip-title" className="flex flex-col gap-2 rounded border border-rule bg-surface px-4 py-3 lg:flex-row lg:items-center lg:gap-4">
  <h2 id="demo-strip-title" className="subheading flex-none text-sm text-ink">NBA 경기 데모</h2>
  <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
    <button type="button" onClick={() => navigate(`/demos/${demo.id}`)} className="btn !min-h-[40px] !px-2 text-xs">CLE @ GSW</button>
  </div>
</section>
```

Set each button's `aria-label` to `{matchup}, {eventLabel} 데모 열기`.

## 10. Responsive behavior

| Width | Behavior |
|---|---|
| `< 640px` | One column: intro, stage, login. Game cards in one column. Pill moves above the title. Phone court tokens; court runs edge to edge in its card. Timeline controls wrap |
| `640–1023px` | Same order. Game cards 2×2. Video above court |
| `1024–1279px` | Intro and 360px login side by side. Video and court 50:50. Metrics and notes below the stage |
| `>= 1280px` | Stage with 360px sidebar. Video and court 2:3 |

- No horizontal page scroll at 360px. Grid children holding text or SVG need `min-w-0`.
- In `SyncStage`, add `basis-full sm:basis-0` to the slider wrapper so it gets its own row on phones.

## 11. Contrast

Calculated from the tokens. Normal text needs 4.5:1; graphics need 3:1.

| Pair | Light | Dark |
|---|---:|---:|
| Ink on surface | 16.9 | 15.3 |
| Muted on surface | 6.2 | 7.4 |
| Muted on ground | 5.7 | 7.9 |
| Muted on selected | 5.1 | 5.9 |
| Action on selected | 8.4 | 13.1 |
| Primary button text | 10.1 | 16.0 |
| Warn on `bg-warn/15` over surface | 5.5 | 7.1 |
| Danger on `bg-danger/10` over surface | 5.7 | 7.2 |

| Court pair, both themes | Ratio |
|---|---:|
| Ball on court | 3.9 |
| Ball on chalk player | 2.4, so the dark stroke is required |
| Dark number on ball | 6.5 |
| Defender number on its disc | 8.1 |
| Callout text on its box | 13.0 |

- Do not lower the opacity of `text-muted`, and do not use orange for HTML text.
- `border-rule` is decorative (1.3 light, 1.4 dark). Never use it as the only sign of selection.

## 12. Acceptance checks

1. Logged out at `/`: play, scrub, change game, select a player and add a note, with no login and no note request to the server.
2. `#30 Curry`, `30`, `00` and `1번` each show a number that fits its token; the full label appears on selection and stays inside the court at every edge.
3. The ball is absent for `unverified_hidden` and for null frames.
4. No NBA demo screen calls the preview original or broadcast footage.
5. `/jobs/:id?scene=…&t=…` logged out: switch demos, log in, and land on that exact URL.
6. Check 360, 390, 1024, 1280 and 1440px in light and dark.
