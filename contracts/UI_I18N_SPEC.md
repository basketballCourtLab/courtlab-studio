# UI i18n spec: ko · en · es · ja · zh

Baseline: `c6843fc` + `8015ed8`. Frontend only: no backend, API or visual redesign, and **no new dependency**.
Korean copy stays as it is today. ko is the source language and must read exactly the same after this change, except where §2 changes the header.

## 1. Locales, persistence, provider

| `Locale` | Native name | Short | Astryx / BCP-47 | Astryx catalog |
|---|---|---|---|---|
| `ko` | 한국어 | KO | `ko-KR` | `ko-KR.generated.js` |
| `en` | English | EN | `en` | bundled, no import |
| `es` | Español | ES | `es-ES` | `es-ES.generated.js` |
| `ja` | 日本語 | JA | `ja-JP` | `ja-JP.generated.js` |
| `zh` | 中文 | ZH | `zh-CN` | `zh-CN.generated.js` |

All four catalogs exist under `@astryxdesign/core/locales/`.

- **Default is `ko`.** Do not detect the browser language. Read `localStorage["courtlab.locale"]`; a missing, unknown or blocked value means `ko`.
- Keep the chosen locale in a module variable as well, so switching still works for the session when storage is blocked. (`theme.ts` re-reads storage every time; do not copy that part.)
- Use the store pattern of `lib/theme.ts`: `currentLocale()`, `subscribeLocale()`, `setLocale()`, `initLocale()`, read with `useSyncExternalStore`. No React context.
- On init and on every change, set: `document.documentElement.lang = locale` (`ko`, not `ko-KR`), `document.title`, and the content of `meta[name="description"]`, `og:title` and `og:description`. `index.html` stays Korean.
- In `main.tsx`, call `initLocale()` before render in place of the hard-coded `lang = "ko"`. `AstryxProvider` subscribes to the locale and passes `locale={LOCALES[locale].bcp47}` with a constant `ASTRYX_MESSAGES = { "ko-KR": koKR, "es-ES": esES, "ja-JP": jaJP, "zh-CN": zhCN }`.
- **Never use `key={locale}`.** Switching must not remount the app, refetch data, or reset the demo, mode, playhead or note draft.

## 2. `components/LanguageSwitcher.tsx`

Place it in `AppHeader` `endContent`, **immediately before the theme `IconButton`**, for signed-in and signed-out users.

A visible pill with a transparent native `<select>` on top. The native select provides the menu, keyboard support and mobile picker.

```tsx
<span className="relative inline-flex h-9 flex-none items-center gap-1 rounded border border-rule px-2 text-sm font-semibold text-ink hover:bg-selected has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#f58233]">
  <Globe className="h-4 w-4 max-sm:hidden" aria-hidden="true" />
  <span aria-hidden="true">{LOCALES[locale].short}</span>
  <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
  <select
    aria-label={t.header.language}
    value={locale}
    onChange={(e) => setLocale(e.target.value as Locale)}
    className="absolute inset-x-0 -inset-y-1 w-full cursor-pointer appearance-none text-base opacity-0"
  >
    {/* <option key value lang={code}>{native name}</option> */}
  </select>
</span>
```

- The pill is 36px high. The select extends 4px above and below it, giving a 44px target. `text-base` prevents iOS zoom.
- Options always show native names, without flags. Order: ko, en, es, ja, zh.
- `aria-label`: `언어 선택` / `Choose language` / `Elegir idioma` / `言語を選択` / `选择语言`.
- Shortcuts `1`–`4`, Space and arrows already ignore `select`. Leave those guards alone.

**Fit at 360px** (328px usable). The current header has no room for the pill, so also make these changes:

| Element | Change |
|---|---|
| Globe | Hidden below `sm` (in the code above) |
| "작업 목록" back button | Below `sm`, use an `IconButton` with the same label and `ArrowLeft`. Switch with `useMedia("(max-width: 639px)")` |
| Logo wordmark | Hidden below 400px: add `max-[399px]:[&_.wordmark]:hidden` to the logo link. The link keeps its `aria-label` |
| Login button | Short text: `코치 로그인` / `Log in` / `Entrar` / `ログイン` / `登录` |

## 3. Terminology and copy

Use these strings verbatim. For labels not listed here, translate the current Korean using the same terms. Keep labels short and sentence case.

### 3.1 Core terms

| Key | ko | en | es | ja | zh |
|---|---|---|---|---|---|
| `mode.actual` | 실제 경기 | Actual play | Jugada real | 実際のプレー | 实际回合 |
| `mode.pass` | 패스 가정 | If pass | Si pasa | パス想定 | 假设传球 |
| `mode.drive` | 돌파 가정 | If drive | Si penetra | ドライブ想定 | 假设突破 |
| `mode.shot` | 슛 가정 | If shot | Si tira | シュート想定 | 假设投篮 |
| `action.pass` | 패스 | Pass | Pase | パス | 传球 |
| `action.drive` | 돌파 | Drive | Penetración | ドライブ | 突破 |
| `action.shot` | 슛 | Shot | Tiro | シュート | 投篮 |
| `space.open` | 여유 있음 | Open | Abierto | 余裕あり | 空位 |
| `space.moderate` | 보통 | Moderate | Medio | 普通 | 一般 |
| `space.tight` | 막힘 | Tight | Cerrado | 密着 | 贴防 |
| `space.widest` | 가장 여유 | Most space | Más espacio | 最も余裕 | 空间最大 |
| attack | 공격 | Offense | Ataque | オフェンス | 进攻 |
| defense | 수비 | Defense | Defensa | ディフェンス | 防守 |
| ball / hoop | 공 / 골대 | Ball / Hoop | Balón / Aro | ボール / リング | 球 / 篮筐 |
| anchor (label) | 기준 | From | Desde | 基準 | 基准 |
| receiver | 받는 선수 | Receiver | Receptor | 受け手 | 接球人 |
| most open player | 최대 여유 | Most open | Más libre | 最も余裕のある選手 | 空间最大球员 |
| attack width | 공격 폭 | Offense width | Ancho ataque | 攻撃の幅 | 进攻宽度 |
| defense width | 수비 폭 | Defense width | Ancho defensa | 守備の幅 | 防守宽度 |
| mean spacing | 평균 수비 여유 | Avg. space | Espacio medio | 平均スペース | 平均空间 |
| `(+1.0초)` | (+1.0초) | (+1.0 s) | (+1.0 s) | (+1.0秒) | (+1.0秒) |
| What-if | What-if | What-if | What-if | What-if | What-if |
| needs review | 검토 필요 | Needs review | Por revisar | 要確認 | 需复核 |
| scene / note | 장면 / 메모 | Scene / Note | Escena / Nota | シーン / メモ | 片段 / 笔记 |

### 3.2 Comparison sentences

`m` is an unsigned `"0.42"`, `mean` is `"3.12 m"`, `st` is a translated status.

| Key | ko | en | es | ja | zh |
|---|---|---|---|---|---|
| `compare.title` | 1초 뒤, 수비와 얼마나 떨어질까? | How far are defenders 1 s later? | ¿A qué distancia queda la defensa 1 s después? | 1秒後、守備との距離は？ | 1秒后，与防守人相距多远？ |
| `delta.none` | 비교할 실제 기록 없음 | No actual data to compare | Sin datos reales para comparar | 比較できる実測なし | 无实际数据可比较 |
| `delta.actual(±m)` | 기준 대비 +0.42 m | +0.42 m vs start | +0.42 m vs. inicio | 基準比 +0.42 m | 较基准 +0.42 m |
| `delta.similar` | 실제와 비슷 | Similar to actual | Similar a la real | 実際とほぼ同じ | 与实际相近 |
| `delta.more(m)` | 실제보다 +0.42 m 여유 | +0.42 m vs actual | +0.42 m vs. real | 実際より +0.42 m 広い | 比实际多 0.42 m |
| `delta.less(m)` | 실제보다 0.42 m 더 붙음 | 0.42 m tighter than actual | 0.42 m menos que la real | 実際より 0.42 m 近い | 比实际少 0.42 m |
| `headline.none` | 1초 뒤를 비교할 수 있는 기록이 없습니다. | No data to compare 1 s later. | No hay datos para comparar 1 s después. | 1秒後を比較できる記録がありません。 | 没有可比较的1秒后数据。 |

`headline.lead(n, names, mean, st)`; ko stays as is:
- en: `Of ${n} options, defenders are farthest away 1 s later in ${names} (avg. ${mean} · ${st}).`
- es: `De ${n} opciones, la defensa queda más lejos 1 s después en ${names} (media ${mean} · ${st}).`
- ja: `${n}通りのうち、1秒後に守備との距離が最も広いのは${names}です（平均 ${mean} · ${st}）。`
- zh: `${n}种情况中，1秒后与防守人距离最大的是${names}（平均 ${mean} · ${st}）。`

`headline.similar(real, st)` and `headline.more(real, st, gap)` are whole sentences appended after the lead:
- en: `That is similar to the actual play (${real} · ${st}).` / `That is ${gap} m more than the actual play (${real} · ${st}).`
- es: `Es similar a la jugada real (${real} · ${st}).` / `Son ${gap} m más que en la jugada real (${real} · ${st}).`
- ja: `実際の1秒後（${real} · ${st}）とほぼ同じです。` / `実際の1秒後（${real} · ${st}）より ${gap} m 広くなります。`
- zh: `与实际1秒后（${real} · ${st}）相近。` / `比实际1秒后（${real} · ${st}）多 ${gap} m。`

Name quotes and joiner: ko `‘A’, ‘B’` · en `“A”, “B”` · es `«A», «B»` · ja `「A」「B」` · zh `“A”、“B”`.

`compare.disclaimer`, required under the strip in every locale:
- en: `Compares space by defender distance. It is not a scoring probability or a “right answer”. Average nearest-defender distance for the 5 attackers: Open ≥ 2.7 m · Moderate 2.0–2.7 m · Tight < 2.0 m. (What-if paths are rule-based experimental scenarios.)`
- es: `Compara el espacio según la distancia defensiva. No es una probabilidad de anotar ni la «respuesta correcta». Distancia media al defensor más cercano de los 5 atacantes: Abierto ≥ 2.7 m · Medio 2.0–2.7 m · Cerrado < 2.0 m. (Las rutas What-if son escenarios experimentales basados en reglas.)`
- ja: `守備との距離でスペースを比べたもので、得点確率や「正解」ではありません。攻撃5人の最も近い守備者との平均距離：余裕あり ≥ 2.7 m · 普通 2.0–2.7 m · 密着 < 2.0 m（想定の動きはルールに基づく実験的シナリオです）`
- zh: `仅按防守距离比较空间，并非得分概率或“正确答案”。5名进攻球员与最近防守人的平均距离：空位 ≥ 2.7 m · 一般 2.0–2.7 m · 贴防 < 2.0 m（假设路线为基于规则的实验情景）`

### 3.3 What-if question and result

The dictionary owns the **whole** question. Remove the `만약 ${question}` wrapper in `PublicLandingPage` and put `만약 ` inside the ko strings.

`question.pass(a, r)` / `question.drive(a)` / `question.shot(a)`:
- ko: `만약 ${a} 선수가 ${r} 선수에게 패스했다면?` / `만약 ${a} 선수가 돌파했다면?` / `만약 ${a} 선수가 슛했다면?`
- en: `What if ${a} had passed to ${r}?` / `What if ${a} had driven?` / `What if ${a} had shot?`
- es: `¿Y si ${a} hubiera pasado a ${r}?` / `¿Y si ${a} hubiera penetrado?` / `¿Y si ${a} hubiera tirado?`
- ja: `もし${a}が${r}にパスしていたら？` / `もし${a}がドライブしていたら？` / `もし${a}がシュートしていたら？`
- zh: `如果${a}传球给${r}，会怎样？` / `如果${a}选择突破，会怎样？` / `如果${a}选择投篮，会怎样？`

`question.demo[id]`:

| Demo ID | en | es | ja | zh |
|---|---|---|---|---|
| `nba-2015-xmas-cle-gsw` | What if LeBron had passed instead of driving? | ¿Y si LeBron hubiera pasado en vez de penetrar? | もしレブロンがドライブせずパスしていたら？ | 如果勒布朗不突破而是传球，会怎样？ |
| `nba-2016-gsw-cle` | What if the Warriors had driven instead of swinging it to Barnes? | ¿Y si los Warriors hubieran penetrado en vez de pasar a Barnes? | もしバーンズに展開せずドライブしていたら？ | 如果不转移给巴恩斯而是突破，会怎样？ |
| `nba-2015-xmas-sas-hou` | What if the Spurs had driven instead of finding Green on the weak side? | ¿Y si los Spurs hubieran penetrado en vez de pasar a Green en el lado débil? | もし逆サイドのグリーンに渡さずドライブしていたら？ | 如果不传给弱侧的格林而是突破，会怎样？ |
| `nba-2015-xmas-lac-lal` | What if Kobe had shot instead of passing to Nance? | ¿Y si Kobe hubiera tirado en vez de pasar a Nance? | もしコービーがナンスに渡さず自らシュートしていたら？ | 如果科比不传给南斯而是自己投篮，会怎样？ |

`KeyResult` has one bold part, so its dictionary function returns `{ lead, strong }`; the numbers after it stay in JSX. `strong` cases are farther / closer / same:

| | lead | farther | closer | same |
|---|---|---|---|---|
| ko | `1초 뒤, 수비가 ${name}에게(서)` as now | `${d} m 멀어집니다` | `${d} m 더 붙습니다` | 그대로 붙어 있습니다 |
| en | `1 s later, ${name}'s nearest defender is` | `${d} m farther away` | `${d} m closer` | at the same distance |
| es | `1 s después, el defensor más cercano a ${name} está` | `${d} m más lejos` | `${d} m más cerca` | a la misma distancia |
| ja | `1秒後、${name}と最も近い守備者の距離は` | `${d} m 広がります` | `${d} m 縮まります` | 変わりません |
| zh | `1秒后，${name}与最近防守人的距离` | `增加 ${d} m` | `缩小 ${d} m` | 不变 |

Stage caveat (simple view, any What-if mode), required in every locale:
- en: `A rule-based estimate of 1 s of player movement. The ball is only an illustration. This is not a scoring probability.`
- es: `Estimación basada en reglas de 1 s de movimiento de los jugadores. El balón es solo ilustrativo. No es una probabilidad de anotar.`
- ja: `選手の1秒間の動きをルールで計算した想定です。ボールは説明用のイメージで、得点確率ではありません。`
- zh: `按规则推算的球员1秒移动假设。球仅作示意，并非得分概率。`

**Wording rule:** no locale may imply a proven result or a recommended choice. Do not use best / mejor / 最適 / 最佳, "would have scored", "correct" or "win probability", except where a disclaimer negates them.

### 3.4 Layout for long labels

| Place | Change |
|---|---|
| Strip cards (about 134px of content at 360px) | Keep `grid-cols-2 lg:grid-cols-4`, `min-w-0` and the badge row's `flex-wrap`. `Abierto` + `Más espacio` may take two lines. Never truncate a mode name, badge or delta |
| Strip headline and actions | Add `min-w-0` to the `h2`. Actions keep `flex-wrap` |
| `SpaceBadge` | Keep `whitespace-nowrap`. No fixed width |
| Openness row | Add `min-w-0` to the player name so it truncates first. Value and badge stay `flex-none` |
| `PanelSection` header | Add `wrap="wrap"` to the `HStack`, so a long title and aside stack |
| What-if table | Label `minWidth: 80`, columns `before` 56, `actual` 72, `after` 92 (300 total; the panel is 340). Use the short headers below. Apply `keep-all` only when the locale is `ko` |
| Metric list, legend, transport, switches | Must wrap. No new fixed widths |
| Login panel (300px) | Its text wraps. Segmented labels: `Log in`/`Guest`, `Entrar`/`Invitado`, `ログイン`/`ゲスト`, `登录`/`游客` |

Table headers, in order unit / before / actual / after:
- ko: `단위 m` / `기준` / `실제 +1초` / `패스 +1초`, `돌파 +1초`, `슛 +1초`
- en: `Unit: m` / `Start` / `Real +1s` / `Pass +1s`, `Drive +1s`, `Shot +1s`
- es: `En m` / `Inicio` / `Real +1s` / `Pase +1s`, `Penetra +1s`, `Tiro +1s`
- ja: `単位 m` / `基準` / `実際 +1秒` / `パス +1秒`, `突破 +1秒`, `シュート +1秒`
- zh: `单位 m` / `基准` / `实际 +1秒` / `传球 +1秒`, `突破 +1秒`, `投篮 +1秒`

The existing `html:lang(ko|ja|zh)` font and heading rules already work. Do not add CSS for them.

## 4. Architecture

```
src/i18n/locale.ts        Locale, LOCALES, store (§1)
src/i18n/ko.ts            export const ko = {...}; export type TranslationDict = typeof ko
src/i18n/{en,es,ja,zh}.ts export const en: TranslationDict = {...}
src/i18n/index.ts         DICTS: Record<Locale, TranslationDict>; useLocale(); useT()
src/lib/serverCopy.ts     pure mapping of server strings
```

- **Typing.** Do not put `as const` on `ko`: values must widen to `string`. Annotate every template function's return type as `: string`. Do not use `Partial`, `any`, casts or a runtime fallback to ko. A missing key must fail `tsc --noEmit`.
- **Templates are functions**, for example `more: (m: string): string => …`. Do not build sentences by joining translated pieces in JSX.
- **Enum labels** are records keyed by the enum: `t.mode[mode]`, `t.action[a]`, `t.space[status]`, `t.jobState[state]`, `t.issue[issue].label/.detail`, `t.source[ds].label/.caveat`, `t.ball[status]`. In `sync.ts`, `JOB_STATE_META` keeps only `tone`; remove `ISSUE_LABELS`.
- **`lib/whatif.ts` stays pure**, with no React and no locale store:
  - `export type SpaceStatus = "open" | "moderate" | "tight"`. `teamStatus` and `playerStatus` return these codes with unchanged thresholds.
  - Replace `deltaText` with `formatDeltaText(o, t)` and `comparisonHeadline` with `formatComparisonHeadline(c, t)`. `castQuestion(cast, action, t)` takes the dictionary.
  - Remove `ACTION_LABELS` and `MODE_TITLES`.
  - The `BADGE` styles in `WhatIfComparisonStrip` are keyed by code. No code may branch on translated text.
- **Numbers** keep a dot decimal and ` m` in every locale, matching the timecode. `formatM` and `formatMs` do not change.
- **Dates.** Rename `formatKoreanDate(iso)` in `JobsPage` to `formatDate(iso, bcp47)` with the same options.
- **State holds data, not sentences.** Error state stores the caught error or an error kind, and announcements store what happened. Translate both at render so they follow a switch.
- **Effects.** Do not add `t` or `locale` to the dependencies of fetch, polling, playback or keyboard effects. Do add `t` to any `useMemo` that builds text, such as the table columns.

### `lib/serverCopy.ts`

```ts
serverText(raw: string, locale: Locale): string            // exact match, else raw
errorText(code: string, raw: string, locale: Locale): string
playerLabel(label: string, locale: Locale): string
noteText(note: Note, locale: Locale): string
```

For `ko`, every function returns the raw text. Match whole strings only, never substrings.

1. **`serverText`** covers clip, job and scene titles and `pipeline_meta.caveat`. Unknown or user-entered text is returned unchanged.
2. **`errorText`** looks up the exact Korean message first, then the code, then returns raw. The message comes first because the backend reuses codes: `unauthenticated` can be an expired session or a wrong password, and `unprocessable_video` can be a decoding failure or a clip over 30 s.
   - Codes: `invalid_request`, `unauthenticated`, `not_found`, `result_pending`, `no_result`, `file_too_large`, `unsupported_media`, `unprocessable_video`, `analysis_failed`.
   - Messages: the literals in `backend/app/{auth,main,storage,video,worker}.py` and `backend/app/routes/*.py`.
   - `api/client.ts` creates `요청을 처리하지 못했습니다 (HTTP n)` itself. Its code is `http_<status>`; give it a localized template that keeps the number.
3. **`playerLabel`** maps `^(\d+)번$`: en and es `#1`, ja `1番`, zh `1号`. NBA labels such as `23 James` do not change. Use it wherever `player.label` is displayed. Pass its output to `playerName`; keep `tokenLabel` on the raw label.
4. **`noteText`** translates only the seeded note with id `demo-note-01`, and only while its text still matches the seed. All other notes stay as written. The NBA demo `notes.json` files are not shown on any current page, so skip them.
5. Leave account names (`김코치 (A팀)`), team codes and `source_attribution` as they are.

| Server string | en | es | ja | zh |
|---|---|---|---|---|
| 합성 농구 예시 | Synthetic basketball sample | Ejemplo sintético de baloncesto | 合成バスケットボールサンプル | 合成篮球示例 |
| 팀 간격 비교 | Team spacing comparison | Comparación de espacios | チーム間隔の比較 | 球队间距对比 |
| 수비 선수 가림 | Defender occluded | Defensor tapado | 守備選手の遮蔽 | 防守球员被遮挡 |
| 공격 전개 · 간격 확인 | Offense develops · Spacing check | Ataque en curso · Espacios | 攻撃展開 · 間隔確認 | 进攻展开 · 间距检查 |
| 후반 구간 · 일부 선수 가림 | Late segment · Some players occluded | Tramo final · Jugadores tapados | 後半部分 · 一部選手の遮蔽 | 后段 · 部分球员被遮挡 |
| 2015 크리스마스 · CLE @ GSW (also SAS @ HOU) | Christmas 2015 · … | Navidad 2015 · … | 2015年クリスマス · … | 2015圣诞大战 · … |
| 73승 워리어스 원정 · GSW @ CLE | 73-win Warriors on the road · … | Warriors de las 73 victorias, de visita · … | 73勝ウォリアーズの遠征 · … | 73胜勇士客场 · … |
| 코비 마지막 크리스마스 · LAC @ LAL | Kobe's last Christmas game · … | Última Navidad de Kobe · … | コービー最後のクリスマス · … | 科比最后的圣诞大战 · … |

- `…` is the unchanged matchup. Keep the ` · ` separator: `demoEventLabel` splits on it, and it must receive the translated title.
- Also translate the two caveats: `_WM09_CAVEAT` in `worker.py` and the shared NBA caveat in `data/demos/*/result.json`. Keep "preview, not broadcast footage" and "rule-based hypothetical scenario".
- The eight NBA scene titles in `data/demos/*/result.json` are not shown on `/`. Translating them is optional.

### Files to convert

`main`, `App`, `AppHeader`, `WhatIfComparisonStrip`, `SyncStage`, `MetricsAndReviewPanel`, `NotesPanel`, `LoginCard`, `ClipUploader`, `LoginPage`, `JobsPage`, `JobDetailPage`, `PublicLandingPage`, `lib/whatif`, `lib/sync`, `api/client`.

Include `aria-label`, tooltips, placeholders, live regions and SVG labels. When done, Hangul string literals may remain only in `i18n/ko.ts`, `lib/serverCopy.ts` (as keys), the `한국어` entry in `i18n/locale.ts`, and the client fallback in `api/client.ts`. Comments are exempt.

## 5. Acceptance checks (V5)

- [ ] `npm run typecheck` passes. Temporarily deleting one key from `es.ts` makes it fail.
- [ ] With empty storage and an English browser, `/` opens in Korean, `lang="ko"`, with the same copy as before.
- [ ] For **each of the 5 locales** on `/` and, signed in, `/jobs/demo-job-01`:
  - [ ] `document.documentElement.lang`, the page title and the meta description match the locale.
  - [ ] Header, strip, stage, metrics, notes and login copy are translated, and so are Astryx's own strings.
  - [ ] Outside ko, the only Hangul left is the `한국어` option, account names and user-entered text.
  - [ ] The strip disclaimer is visible in every locale. On `/`, the stage caveat appears in every What-if mode.
- [ ] Reload and moving between `/` and `/jobs/demo-job-01` keep the locale. `courtlab.locale = "xx"` falls back to `ko` without an error.
- [ ] Switching during a What-if keeps the demo, mode, playhead and note draft, and sends no API request because of the switch.
- [ ] A visible error, such as a wrong password, changes language on a switch and still describes the same problem.
- [ ] The language control is reachable by Tab, shows the orange focus ring, has a localized name and a 44px high target. Keys `1`–`4` do nothing while it has focus.
- [ ] In **es and en at 360px and 1440px**, on both pages, signed in and signed out on `/`, in every mode: `document.documentElement.scrollWidth <= innerWidth`, and no clipped or overlapping header item, card, badge, openness row or table header. `body` uses `overflow-x: clip`, so check by eye as well.
- [ ] At 1024px in es, the four cards and the 300px login panel fit without clipping.
- [ ] Badge colors and thresholds are the same in all locales: team 2.7 / 2.0 m, player 3.0 / 1.8 m.
