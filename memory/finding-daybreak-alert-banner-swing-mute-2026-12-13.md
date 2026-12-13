# Swing Alarm mute-while-paused + Daybreak alert-banner/heatmap crispening (2026-12-13)

Dispatch, same day as v6.078-6.081's Swing Alarm freshness banner shipped. The owner, looking at
the real banner live, asked for two things in one breath:

1. **Mute the staleness banner while the cause is the already-known QSRSoft compliance pause.**
   Verbatim: *"we need to account for the fact that will remain that way until and if i can
   resolve auto pulls from qsrsoft. until then, no need to show that constantly."*
2. **Daybreak-crispen the alert-banner/heatmap "faded/pastel" look, app-wide, where reasonable.**
   Verbatim: *"lets do the redesign with daybreak to the those alerts as well. and anywhere else
   we are using the faded/pastel look. Need to button up with the crisp and sharp unless there is
   a good reason not to"* + *"heatmap is another candidate."*

## Part 1 — mute mechanism

`src/engine/swing-feed.js`'s `swingFeedFreshness()` now returns two new fields alongside the
existing `{latestDate, staleDays, severity}`: `explainedByPause` and `pausedReason`. It looks up
`stream-freshness.js`'s `STREAMS` array **by `dsField === 'qsrActSummaryRows'`** (the `'dar'`
entry) — not a hardcoded index — and reads that entry's live `paused`/`pausedReason` fields
directly, so the day the owner resolves the QSRSoft pause and flips `paused` back to `false`, this
flips back to the loud treatment automatically, zero code change here.

**The staleness CHECK itself is unchanged** — same math, same severity thresholds, still computed
every time. What changed is purely what the UI *does* with a verdict that's already explained:
`src/components/SwingAlarm.js`'s `SwingFreshnessBanner` now branches on `explainedByPause` —
`true` renders a small, quiet `StatusPill` badge (`SwingFreshnessBadge`, tone `'muted'`, bottom-
right-aligned, full explanation in its `title` tooltip) instead of the full-width colored banner;
`false` (a genuinely new, unexplained staleness) still renders the original loud banner. An
`undefined` `explainedByPause` (a hand-built freshness object, or any future caller that forgets
the field) reads as `false` — loud — never silently defaults to quiet.

Tests: `src/__tests__/dispatch-swing-mute-while-paused-2026-12-13.test.js` — the engine function
with `STREAMS`'s `'dar'` entry mocked both `paused:true` and `paused:false` (so the test proves it
*reads* the flag, not that it happens to be true today), plus the component rendering quiet vs
loud for every severity/explainedByPause combination, the back-compat "no field at all" case, and
the quiet badge still appearing alongside a blocking critical-swing modal the same way the loud
banner used to.

## Part 2 — Daybreak crispening

**New shared primitive: `AlertBanner` + `alertTone()`, `src/components/PersonBadge.js`.** The
app's family of full-width top-of-app alert strips (`src/app/shell.js`'s `DataErrorBanner`/
`ViewAsBanner`/`UpdateAvailableBanner`/`AnnouncementBanner`, plus `SwingAlarm.js`'s two banners)
had each hand-rolled the identical `rgba(color,.14)` background + `.5px solid rgba(color,.45)`
border shape independently, 4-5 separate times — the exact "10%-tint-on-border" look
`meridian.css`'s own `--good-fill`/`--warn-fill` comment already named and replaced for
`StatusPill`. `AlertBanner` is that same move for the banner shape: solid `-fill` background,
matching `-on-*-fill` text, no border. New CSS tokens `--info-fill:#2563eb`/`--on-info-fill:#fff`
(meridian.css `:root`) cover the one tone (neutral/informational) `StatusPill`'s existing
good/warn/crit/muted set didn't have — measured white-on-`#2563eb` at 5.17:1, clear of the 4.5:1
AA floor, same bar every other `-fill` token here is held to.

**Converted:**
- `SwingAlarm.js` — both banners (the new quiet badge above, and the existing crit/warn loud
  staleness banner) + the "📉 SWING WATCH" bar, all off `AlertBanner`.
- `shell.js` — `DataErrorBanner` (crit), `ViewAsBanner` (warn — was on the theme's own `--amber`,
  which darkens for text/border use in some themes and would fail AA as a fill; now the fixed
  `--warn-fill`), `UpdateAvailableBanner` (info), `AnnouncementBanner` (dynamic crit/warn/info per
  admin-authored severity).
- **Heatmaps** (the owner's own named "another candidate"): `src/views/patch-heatmap.js`'s store
  and patch grid cells (`rgba(52,211,153,.08)`/`withAlpha(color,'18')` → `statusFill()`, a new
  exported helper on `PersonBadge.js` reusing `StatusPill`'s exact good/warn/crit/muted fill+text
  pair) and `src/views/smg-voice.js`'s two metric grids (`VoicePerfPanel`'s `tdNum`,
  `DaypartPanel`'s `cell` — `vpColor(val,m)+'18'`/`col+'22'` → a new `vpTone()` + `statusFill()`).
  Converting smg-voice.js's two sites also **removed** them from
  `ratchet-color-alpha-concat.test.js`'s counted hex-suffix-concat sites — `CEILING` lowered
  85→83 in the same commit (that test's own documented self-upkeep contract; it had already
  traced these two exact sites in 2026-08-18 and confirmed they were a false alarm for the
  #351/#368 bug specifically — this conversion is unrelated to that risk, a side effect of the
  visual pass, not the reason for it).
- `src/views/visit-readiness.js`'s `SuspensionBanner` — was a **hardcoded, non-token** `#fff3cd`/
  `#e0c060`/`#111` pastel-yellow card (would have rendered unchanged bright-yellow-on-black-text
  even on a dark surface theme) — converted to `alertTone('warn')`.

**Reviewed and deliberately left alone** (named, not silently skipped, per the dispatch's own
instruction):
- `SwingAlarm.js`'s `CriticalSwing` modal header tint (`${col}1f`) and its AI-scour accent box
  (`rgba(99,102,241,...)`) — a colored header strip/accent *inside* an already fully-bordered,
  blocking modal, a different visual role (card-header vignette, not a shouting top banner) than
  what the owner flagged. Converting the header to a full solid fill risks reducing legibility of
  the title text sitting on top of it; not attempted.
- `src/views/bridge-view.js`'s `DataHealthBanner` — already a 2026-12-05 "Four Decks" build using
  `severityColor()`/`withAlpha()` as a bordered-card-with-dot accent, a different and more
  contemporary idiom than the older full-width mono-font banner family; not the pattern being
  called out.
- `src/views/daily-review.js`'s `WinBanner` and `src/features/session.js`'s `SessionBanner` —
  bordered accent cards, `WinBanner`'s own comment explicitly states it's "Deliberately NOT styled
  like a status card" (gold ribbon, not red/amber/green) — converting would fight its documented
  intent, not fix a faded-look bug.
- `src/views/stream-health.js`, `src/views/one-pager.js`, `src/views/smg-voice.js`'s remaining
  `withAlpha`-based card accents (dot-indicator cards, not full backgrounds filled with
  translucent color) — same "accent border/dot, not a pastel fill" reasoning.
- The ~45 other files a broad `rgba(` grep turned up were NOT swept — most are legitimate
  non-banner, non-heatmap uses (hover states, subtle highlights, chart fills). Per CLAUDE.md's own
  standing rule for this class of work ("opportunistic, not a mandate to sweep everything in one
  pass"), only genuine alert-banner and heatmap offenders were converted.
- `labor-tools.js`'s "Hour View" (internally called `'heatmap'` in its view-toggle state) is
  actually a bar chart, not a color grid — not a real heatmap in the faded-color sense, nothing to
  convert.

## Tests / build

New test file: `src/__tests__/dispatch-swing-mute-while-paused-2026-12-13.test.js`.
`ratchet-color-alpha-concat.test.js`'s `CEILING` lowered 85→83 (see above).
Full suite + build results: see the dispatch's own PR / commit body for the exact numbers measured
on this branch.

## Follow-on, same day — visit-readiness.js's remaining badges (separate dispatch, 2026-12-13)

This pass converted `visit-readiness.js`'s `SuspensionBanner` only. A later same-day dispatch
(location-picker consistency + continued Daybreak crispening) came back to this same file and
found the rest of its badges hadn't been converted either — plus a real, live AA-contrast bug
along the way: `BADGE_FILL` (the ready/watch/at-risk severity badges, from the earlier 2026-11-09
"Today vs Bolder" pass) was reading `var(--good)`/`var(--warn)` directly rather than the
`--good-fill`/`--warn-fill` tokens this pass's own `StatusPill` fix introduced — exactly the
3.31:1/3.70:1-on-Daybreak-light contrast failure measured above, but on a LIVE call site, not a
dormant class like `.badge-ok`/`.badge-warn`. Also converted: the Suspended/Critical-fail/
Process-to-Cure/Mandatory-support-visit badges (hardcoded hex8 literals and a `withAlpha()` tint,
onto the file's own `badgeFill()`), and the expanded row's "Why:" callout box (a whole-background
6%-alpha wash → neutral surface + solid left accent bar). `ratchet-color-alpha-concat.test.js`'s
`CEILING` lowered again, 83→81. Full detail in that dispatch's own commit/changelog
(`src/app/changelog/6.088.js`) rather than duplicated here.
