# Panel Readiness triage — Batch 1 (Reyes), 2026-12-13

Dispatched from `memory/plan-panel-readiness-triage-2026-12-13.md`'s "Batch 1 — Reyes" item
(that plan file itself lives on a separate, not-yet-merged branch
`claude/meridian-pm-onboarding-l5heel`, commit `9357f4f3` — not re-added here, since it's the
coordinator's own artifact, not this dispatch's; this file is Batch 1's own record of what
actually shipped and what didn't, same as every other dispatch writeup in this directory).

## Daybreak conversion — 6 panels

Same solid-fill/crispening pattern as PR #2366's `visit-readiness.js` pass (translucent-alpha
washes/badges → `statusFill()`/`AlertBanner`/neutral-surface-plus-left-accent-bar), applied
panel by panel, not swept wholesale:

- **Revenue** (`src/views/store-analytics.js`, `RevenueIntelligence`) — new local `OppCard`
  helper; converted all ~10 "Opportunity Deep Dive" cards (OEPE Gap, Daypart Erosion, Parked %,
  TPPH, Labor, OT, Cash Exposure, Avg Check Momentum, DT Sales Mix, Sal Mgr Compliance, Promo
  Drag) from a whole-card alpha wash to neutral surface + a left accent bar in the card's own
  existing hue (kept, not collapsed onto good/warn/crit — these are categorical, not severity).
  The district competitive-pressure callout converted to `AlertBanner`.
- **Food Cost** (`src/views/analytics.js`, `FOBAnalysisPanel`) — `statusInfo`/`statusBadge`
  (Over/Watch/OK) and the 2 cloud-stream status pills converted to `statusFill()`; the 5 KPI
  cards' whole-card wash → neutral + left accent bar; 3 exception banners (Root-Cause Priority
  Matrix, Waste-Entry Discipline, the one-line waste-check-failed message, Meal Discount %
  crossover) converted to the same pattern / `AlertBanner`.
- **Location Dossier** (`src/views/location-dossier.js`) — Top Findings chips
  (`FINDING_ICON`/`FINDING_BG`) converted to `statusFill()`. Narrative-generate button and the
  correlation-chip border tint left alone (decorative button accent / border tint, not a status
  wash — same reasoning the Daybreak writeups elsewhere in `memory/` already use for that class).
- **Scheduling** (`src/views/scheduling.js`, `OpportunityReport`/`StoreSection`) — the no-guide
  and no-data one-line warnings converted to `AlertBanner`; the "three-layer district story"
  (Forecast → Scheduled → Actual) cards converted from a whole-card wash to neutral + left
  accent bar in each layer's own hue. `SchedulingHubPanel` itself (App.js) has no real Daybreak
  surface of its own — it's just a tab bar over these other components.
- **Projections** (`src/features/projections.js`, Preflight Analysis modal) — the Calendar
  Intelligence event pills and the LY-risk note converted to `statusFill()`/a left-bar card; the
  "AI Executive Summary" card was hand-rolling its OWN wash instead of reusing the very
  `sectionCard()` helper defined a few lines above it in the same function — matched to that
  helper's shape directly (couldn't call `sectionCard()` itself, since this card needs a
  header-right button `sectionCard`'s fixed icon+title layout has no room for).
- **Anomaly Scan** (`src/views/analytics.js`, `AIBacktestScanner`) — `tagBadge` (4-state:
  Unreviewed/Holiday/AI-Matched/Tagged) converted to solid fills, using the new `--info-fill`
  token (from the 2026-12-13 alert-banner pass) for AI-Matched since that state is categorical
  blue, not a good/warn/crit severity (same "don't force a 4th category onto a 3-tone enum"
  call `task-queue.js`'s `CategoryBadge` precedent already made); the per-signal impact rows in
  the expanded Ops Metrics Analysis section and the Regional Events review card both converted
  from whole wash to neutral + left accent bar.

**Left alone, deliberately, in all 6** (same "accent border/dot, decorative button, or a
continuous-magnitude heatmap — not the faded-status-wash pattern" reasoning this file's sibling
Daybreak writeups already use): tab/toggle active-state backgrounds (Day/Week-style pickers,
different idiom than `CapsuleToggle`), thin divider/border tints, row-selection highlights, and
`store-analytics.js`'s own `varBg`-style continuous-intensity magnitude heatmap cell (a real
data gradient, not a 3-4-tone severity read).

## Panel-not-popup (RoutePanelShell / `route:true`)

- **Revenue** (`revintel`) — carried its own `ModalShell` internally (no wrapper at the App.js
  call site); swapped for `RoutePanelShell` in place, same "shell inside the component" shape
  as `pricing-engine.js`.
- **Opportunity $** (`opportunity-dollars`) — same swap, `ModalShell`→`RoutePanelShell` inside
  `opportunity-dollars.js`.
- **DI Calibration** (`dialedin`) / **Proj vs Actuals** (`pvsa`) — neither had any internal
  chrome; both were `ModalShell`-wrapped at the App.js call site only. Both render blocks moved
  out of the modal area into the `routePanel===id` switch, wrapped in `RoutePanelShell` directly
  at that same call site (same treatment as `security`/`signals` under dispatch #192).
- **Priority Actions** (`priority-brief`, `DistrictPriorityBrief`) — this one was NOT just a
  missing wrapper. It had its OWN hand-rolled `position:'fixed',inset:0,background:'rgba(0,0,0,.82)'`
  backdrop, with **no** `ModalShell` anywhere in the chain — the exact anti-pattern
  `ratchet-modal-backdrop-bypass.test.js` (R7) exists to catch, and it had two such backdrops
  under one component (its no-data early return, and its main body), the same "two backdrops,
  one component" shape #188/#205's `FOBAnalysisPanel`/`operator-summary` conversions already
  describe. Converted both to `RoutePanelShell`; `ratchet-modal-backdrop-bypass.test.js`'s
  `CEILING` lowered 37→35 accordingly (this is the ratchet's own expected upkeep, not a bug).
  Also fixed, as a side effect of the rewrite: the heading div that held the "🔍 N competitive
  pressure signals detected" title was rendering completely EMPTY (a pre-existing bug — the
  title string was a sibling to the div, not inside it) — now carried as `AlertBanner`'s `label`.
- All 5: `panel-registry.js` entries flipped `route:true`; App.js's `showX` state/setters,
  `anyModalOpen` membership, Escape-closes-everything calls, and the two `onOpenModal`
  dispatchers each converted to `goRoute(id)`; `src/__tests__/panel-registry.test.js`'s
  `ROUTE_IDS` ratchet (75→80) and its "no stale setShowX(true)" test extended to cover the new
  five, matching the exact pattern #55/#192/#205/#206/#207 already established there.

**Not converted — flagged, not guessed:** **Events' Calendar/Impact/Rules tabs.** `events-panel.js`'s
own header comment already documents this exact scope question and answers it: those two tabs
still open `CalendarManagerPanel` (~1850 lines) and `EventImpactPanel` (~150 lines) as their own
self-contained overlay components (own backdrop/header/close button) rather than real flat
`RoutePanelShell` tab content, "real, valuable follow-on work... touching ~2000 lines of working,
tested UI this environment cannot visually verify" (no live browser + authenticated session).
That caveat is still true for this dispatch. Doing it anyway, unverified, on top of everything
else in this batch, is exactly the kind of blast-radius creep the panel-contract's own
"opportunistic, not a mandate" framing warns against — left as the deliberately-scoped follow-on
it already was, not newly discovered.

## Location-selector fix — checked first, as instructed

Of the 8 named panels, **7 needed no change**: `DT Speed of Service`, `Opportunity $`,
`Weekly Count Status`, `Graded Visits`, `Pricing Engine`, `Form Completions` all already call the
shared `LocationSelector` with `variant:'dropdown'` (a native grouped `<select>`, never the flat
ungrouped pill row today's `#2366`/`PanelControls.js` fix targeted); `Priority Actions`
(`DistrictPriorityBrief`) already calls it with `mode:'progressive'` (dispatch #104's own,
separate fix for the same underlying "wall of pills" complaint, confirmed unaffected by #2366 per
`panel-contract.md`'s own note on `security-panel.js`'s identical case). None of these 7 ever hit
the tier-separation bug `#2366` fixed, so there was nothing to re-fix.

**`District Lens` is the one real finding here**, and it isn't "fix the selector" — it's that
`DistrictLensPanel` (`src/views/analytics.js`) has **no location-scope selector of any kind**,
hand-rolled or shared. It's a fixed district-wide-only report (correlation heatmap, OK vs. FL
summaries) with no per-store/per-patch filter control at all. Flagged rather than invented one;
adding a real selector where none exists is a small feature addition, not the mechanical
conversion this item asked for, and it isn't this dispatch's call to make unasked. (District Lens
is separately listed in the Pass's own Tier C "Promote out of Test Kitchen" queue — a genuine
owner judgment call already routed there, not something to fold into here.)

## Small additive/display items

- **DT Speed of Service** — Kitchen (MFY) station's icon changed 🍔→🖥️ (reads as KVS/kitchen
  video, not generic food); DT/Front Counter/Beverage already had real, distinct icons
  (🚗/🧾/🥤) before this dispatch.
- **Store One-Pager** — "Store Context" print section hidden by forcing its render condition to
  `false` rather than deleting it (one-line revert if ever wanted back; `d.kb.notes`/`.tags`
  still computed, just not rendered).
- **Needs Attention** — subtitle now states "Data current through [last closed business day]."
  Deliberately NOT a single precise date claimed for every finding — this panel merges cash/
  labor/OEPE/sales-decline/FOB/etc. detectors, each with its own stream and lookback, so a single
  exact date would overclaim uniformity the panel doesn't have.
- **DT OEPE w/o Parked + OEPE w/o Parked by Daypart** — both bold the MTD column (the one window
  still actively filling as of the report's "as of" date; the other five — LM/Last 30/45/90/YTD —
  are all completed/trailing comparison windows). No "selected period" picker exists on either
  report to key off instead (the date-range picker only sets the "as of" end date; all 6 window
  columns always render together) — MTD is the most defensible reading of "currently selected."
- **Labor Opportunity Cost** — this report only had SPPH before; TPPH did not exist on it at
  all. Added a real `tpphAvg` column (via the already-registered `tpph` metric-source.js key,
  same `metricValueForRange` pattern `spphAvg` already uses) immediately ahead of `spphAvg` in
  `LABOR_OPP_COLUMNS` and `LABOR_OPP_DAILY_KEYS` — this was a genuine metric addition, not a
  reorder of two already-present columns.
- **FOB Reference Table** — added a real `ytd` window (`fobReferenceWindows()`: Jan 1 of asOf's
  year through asOf), resolved through the exact same `_resolveWindow`/`_fobWindowRatio`
  delta-reconstruction path every other window uses (never an average of `qsr_fob`'s cumulative
  MTD snapshot). Column label stays exactly "YTD" — rename is a separate owner decision per the
  triage note, not touched here.

## Tests / verification

New/extended coverage: `src/__tests__/labor-opportunity-cost-engine.test.js` (tpph fixture +
column-order assertion), `labor-opportunity-cost-panel.test.js` (renders the real header order),
`fob-reference.test.js` (ytd resolution incl. a months-missing-from-fixture case, `every
registered metric` shape check extended), `fob-reference-table-panel.test.js` (renders a real
YTD header + non-dash cell), `panel-registry.test.js` (ROUTE_IDS 75→80, new stale-setter check
for the 5 converted booleans), `ratchet-modal-backdrop-bypass.test.js` (CEILING 37→35).

Full suite + build: see this dispatch's own PR/commit body for the exact numbers measured on
this branch — this environment had heavy concurrent `vitest` load during this session (self-
inflicted: several overlapping full-suite background runs), which produced a handful of 5000ms
`act()` timeouts in isolated single-file re-runs. Each one was independently reproduced against
the **unmodified** version of the same file (temporarily restored from `HEAD`, re-run, re-
reverted) and failed identically there too — confirmed pre-existing/environment-load flakiness
(`location-dossier-panel-2026-11-13.test.js`, `dispatch-kb-panel-guide-batch14-2026-11-10.test.js`'s
Revenue Intelligence case, `dispatch-kb-batch20-followup-priority-brief-2026-11-13.test.js`), not
a regression this dispatch introduced. Worth a clean, low-concurrency re-run before merge.
