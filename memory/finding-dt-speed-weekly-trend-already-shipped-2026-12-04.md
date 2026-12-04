# Finding: DT/Speed-of-Service weekly-trend-by-patch/store is already shipped (2026-12-04)

## Task as given

Build "the DT/Speed-of-service weekly-trend chart, by patch/store" — described as a priority
"next-up" named in `memory/vision-and-roadmap.md` Workstream C (written 2026-07-21) that had
"never built since," caught by a 2026-12-04 strategic review.

## What was actually measured

Before writing any code (per CLAUDE.md's "check whether a helper/panel already exists" and
"measure, don't reason" standing rules), read `src/views/dt-speedofservice.js` end to end. The
feature is **fully built and live in production**, not a stub and not Test-Kitchen-only:

- **Weekly aggregation**: `weeklySeriesFor(rows, activeLocs, mode, label, station)` buckets
  `qsr_daily_activity` rows into Monday–Sunday weeks, sums each week's raw numerator/denominator
  components per group, then applies the station's ratio formula **once per week** —
  `oepeSeconds()` for DT, `Σus/Σcnt` for Front Counter/Kitchen/Beverage. This is the
  dollar/count-weighted pattern CLAUDE.md requires (never average-of-daily-averages).
- **Patch/store toggle**: `DtTrendChart`'s `mode` prop (`'avg' | 'store' | 'patch'`), driven by
  three buttons in the panel ("Avg" / "By store" / "By patch") that set `trendMode` state.
  `'patch'` mode groups by `locPatch(loc)`, read live from `supervisorGroups()`.
  `'store'` mode gives one line per store in scope.
- **Metric coverage**: a station selector (click one of 4 cards) switches which speed-of-service
  metric drives the trend chart — DT (OEPE, via `oepeSeconds`), Front Counter (R2P), Kitchen
  (KVS time, both MFY lines combined), Beverage. This covers exactly the metrics named in the
  task ("OEPE, R2P, KVS time, DT total time").
- **Scope**: `LocationSelector` in `mode:'full', variant:'dropdown'`, the same All→State→
  Org/Patch→Store pill convention CLAUDE.md's UI Conventions section documents — not a
  hand-rolled selector.
- **Panel contract**: `RoutePanelShell` (not a hand-rolled backdrop), wide tables wrapped in
  `overflowX:'auto'` containers, mobile-safe.
- **Nav door**: registered in `src/app/panel-registry.js` —
  `{ id:'dt-sos', label:'DT Speed of Service', icon:'🚗', perm:'analytics.store', kind:'nav',
  section:'analytics', route:true }` — wired to `routePanel==='dt-sos'` in `src/app/App.js`
  (lazy-loaded via `lazyPanel`). This is a real, reachable nav entry, not an orphaned panel.
- **Tests**: `src/__tests__/dispatch-110-sos-panel.test.js` renders the real
  `DTSpeedOfServicePanel` (not an isolated helper) and specifically asserts, under "item 4: the
  redraw fix also holds in 'By store' and 'By patch' trend modes," that switching the toggle
  changes the actual series rendered (by series count/content), not just that the component
  doesn't throw. `dispatch-104-daypart-boundaries-render.test.js` and `hme-dt-strip.test.js`
  also render the real panel.

Code comments throughout (`dispatch #110`, `#128`, `#136`) show this was built across several
dispatches well before this task was raised, and every later changelog entry that touches
`dt-speedofservice.js` (there are dozens, from `5.003.js` through `5.812`-era work) already
treats it as a mature, long-standing panel — never as new work. The roadmap bullet itself was
simply never checked off; the feature shipped and the doc wasn't updated in the same pass (the
exact "a rule/doc that describes code which no longer exists costs more than no rule" trap
CLAUDE.md's own Dev Rules section warns about, just inverted — here the doc described a gap
that no longer existed).

## What this session did

No new panel was built — duplicating `dt-speedofservice.js` would have violated the "check
whether a helper already exists" rule and created exactly the kind of two-implementations-that-
can-disagree problem CLAUDE.md's "diff the two computations" rule warns about.

Instead:
1. Corrected the stale `memory/vision-and-roadmap.md` Workstream C bullet to ✅ shipped, citing
   the real file/route/test evidence above, so this doesn't get re-raised a third time.
2. Wrote this finding file as the durable record.

## If a real gap surfaces later

Candidates for a genuine (small) follow-on, not re-litigated here:
- Daily Glimpse / emailed-stream speed metrics (if any exist outside `qsr_daily_activity`) are
  not part of this panel's station set — not confirmed to be a gap, just unexamined.
- HME Cloud DT timer (`HmeTodayStrip`) is explicitly "today only" (no history), by vendor API
  limitation — already documented inline as a deliberate exclusion from the weekly trend, not an
  oversight.
