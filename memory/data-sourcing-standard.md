---
name: data-sourcing-standard
description: STANDING STANDARD — the single global system for sourcing operating data (auto-first) and computing current-vs-last-year (matched-day). Two shared helpers own this; panels must use them instead of filtering ds.laborRows/ctrlRows/opsRows themselves. Migration status + how to extend.
metadata:
  node_type: memory
  type: project
---

# Data-sourcing standard (global) — auto-first + matched-day

**Why this exists:** the same two computations — "read a metric for a (loc,date)" and
"compare current vs last year" — were re-implemented ad-hoc in many panels, each filtering
`ds.laborRows`/`ctrlRows`/`opsRows` directly. Every copy had the SAME bug (manual-only reads
show blank/"-100%"/"-32%" on recent windows, because recent days live in the auto DAR/Glimpse,
not a manual upload). Owner directive (Notes 28 #2): consolidate to ONE implementation so fixes
are global. These two modules ARE that implementation. **Do not filter raw rows for a metric or
a vs-LY in a panel — call these.**

## The two helpers

### `src/engine/metric-source.js` — per-day metric sourcing (auto-first)
- `METRIC_SOURCES` — registry: for each metric, the ordered source chain (manual first, then
  auto Glimpse/DAR) + `mode` (`'pos'` = >0 is real; `'any'` = 0/negative legitimate), plus an
  optional `derive: {inputs, fn, kind}` — `kind:'ratio'` marks a metric whose two inputs are a
  genuine numerator/denominator pair (not every derive qualifies — see `metricSumRatio`'s own
  comment in metric-source.js).
- `metricDaily(ds, loc, date, key)` — one day's value, first source that has it.
- `metricSeries(ds, loc, range, key)` — `{dateKey: value}` over a range, auto-first per day.
- `metricAvg(ds, locs, range, key)` — **flat mean of the daily values across locs.** Correct for
  a metric with no real numerator/denominator pair (laborPct, sales, gc, avgRate, …) — there is
  nothing else it could sum. For a `kind:'ratio'` metric this is the WRONG default: it blends a
  low-volume/in-progress day into the average at full weight, same class of bug as this file's
  "never average averages" standing rule.
- `metricSumRatio(ds, locs, range, key)` — the true period rollup for a `kind:'ratio'` metric:
  Σnumerator ÷ Σdenominator across the range. Returns `null` when the metric isn't ratio-marked
  or nothing resolves both legs for any day — callers must not silently fall back to `metricAvg`
  and present it as the same number.
- **`metricRate(ds, locs, range, key)` — the standard accessor for a RATE metric (oepe, r2p,
  kvst, tpph, avgCheck, …).** Tries `metricSumRatio` first, falls back to `metricAvg` only when
  `metricSumRatio` has nothing to compute (dispatch #153/#155). **This, not `metricAvg`, is what
  a NEW call site for oepe/r2p/kvst/tpph/avgCheck (or any other `kind:'ratio'` metric) should
  call.** `metricAvg` stays correct and in heavy use for metrics with no ratio parts.
- Metrics covered: sales, gc, oepe, kvst, park, r2p, laborPct, tpph, avgCheck, otHrs, cashOSPct,
  tRedAPct, discPct, and more added since — see `METRIC_SOURCES` itself for the current list.
  **Add a metric = add one line to `METRIC_SOURCES`.**
- ⚠️ **CLAUDE.md's own "Source data through the shared helpers" Dev Rules bullet lists only
  `metricDaily`/`metricSeries`/`metricAvg` and doesn't name `metricRate` as the standard for
  ratio metrics — flagged, not fixed here (unattended edits to CLAUDE.md are out of scope for
  this sweep per its own standing rule). One-line suggested edit: add `metricRate` to that
  sentence as the accessor for ratio-marked metrics (oepe/r2p/kvst/tpph/avgCheck/…).

### `src/engine/vs-ly.js` — current-vs-last-year (matched-day)
- `autoFirstDaily(ds, loc, range, kind)` / `matchedVsLY(ds, locs, range, kind)` /
  `autoFirstTotal(ds, loc, range, kind)`. `kind` = `'sales' | 'gc'`.
- Matched-day: a day counts on both sides only when it has data this year AND a comparable LY
  value. Auto-first current from manual, else DAR. Use for ANY vs-LY figure.

Both cache lazy per-source indices non-enumerably on `ds` (rebuild automatically when `ds` is
replaced). Both have test suites (`__tests__/metric-source.test.js`, `__tests__/vs-ly.test.js`).

## Migration status (v4.531)
**Migrated (use the helpers):**
- vs-LY: At-A-Glance sales tile, buildStore pipeline, **Org Summary** (OperatorSummaryPanel),
  **Rankings** GC — via `vs-ly.js`.
- metrics: **forecastDay** (oepe/tpph/labor per day), **RankingView.localStats** (all rate
  metrics), **OperatorSummaryPanel** (laborPct/tpph/oepe/cashOS) — via `metric-source.js`.
- **forecast table Actual/GC** — auto-first from DAR (`forecast.js:_qsrActIdx`).

**Intentionally NOT migrated (wrong shape for the simple resolver — leave as-is):**
- ~~`LaborAnalyticsPanel` (labor-tools.js) — labor-HOURS-centric; drops stores with no manual
  labor/ctrl rows by design (needs actual punched hours). Rates could be migrated but the panel's
  hours/period-summary logic makes it risky; revisit only if it becomes a reported gap.~~
  🔴 **WRONG, corrected 2026-08-22 (dispatch #68).** The rate VALUES were already migrated
  (a prior dispatch, #324) — the STORE-INCLUSION GATE never was. Measured live: manual
  `labor_rows`/`ctrl_rows` have been empty district-wide for 28+ days (0/27 stores) while auto
  DAR + `opsLaborRows` cover all 27 — so the gate was dropping every single store from the
  default 4-week view, in production, right now. Fixed: a store is included if either legacy
  manual rows exist or any already-migrated metric resolved. Same fix for `totalSales` (had no
  auto fallback despite `sales` already being registered) and for a second, unrelated staleness
  bug in the same file: `dowStats`/`trendData` both claimed `actVsNeed` "has no METRIC_SOURCES
  entry yet" — false by the time either comment was written; both now read the registered chain.
  `crewHrs` genuinely has no auto source and correctly stays manual-only.
- `store-analytics.js` `dowData` — a day-of-WEEK breakdown (per-DOW means), not a range mean;
  metricAvg would change its semantics.
- ~~Visit Readiness engine (`visit-readiness.js`) already has its own per-metric `srcs` chains
  (incl. glimpse) — a parallel-but-correct system; fold into METRIC_SOURCES later if convenient.~~
  🔴 **WRONG, corrected 2026-08-22 (dispatch #64, v5.106).** It was parallel but **not correct**:
  `r2p`/`park`/`tpph` were **manual-only** while auto sources already existed in `METRIC_SOURCES`,
  and `oepe`/`kvst` each missed two auto fallbacks. The drift shipped a real coaching report
  scoring a store off an R2P value **38 days stale** — and R2P feeds Speed (35% weight), so half
  the composite was frozen in July. **Now migrated** via a new `metricSeriesWithSource()` export
  that preserves the report's provenance column. R2P moved `{111.7s, opsRows, 2026-07-15}` →
  `{128.5s, qsrActSummaryRows, 2026-08-22}`; composite 48.6 → 53.2.
  **The lesson generalises: "parallel but correct" is an assumption, not a finding.** A second
  sourcing system drifts silently because nothing compares the two. The remaining exclusions below
  were written by the same judgement and have not been re-checked since.

**Remaining candidates (migrate opportunistically when touching them):** morning-brief peaks
metrics; any new panel — must use the helpers from day one.

## [sweep:data-sourcing] 2026-12-15 — 4 more call sites migrated

Re-verified live (an earlier run of this same sweep found these but never pushed — no diff to
compare against, redone from scratch against the real code):

- **`features/projections.js`'s `PreForecastBrief`** ("📋 Brief & Refresh") — the sales-vs-LY
  trend strip filtered `ds.laborRows` directly, and OEPE/TPPH/Labor % filtered `ds.opsRows`/
  `ds.ctrlRows` directly. All three are manual-upload tables, last-resort fill only per the
  auto/emailed-first standing rule, and have been empty district-wide since the DAR/cash-sheet
  compliance pause — so this panel's trend strip and AI summary were silently blank ("Data
  pending"/"—") the whole time. Now `matchedVsLY`/`autoFirstTotal` (sales trend) and
  `metricRate` (OEPE/TPPH/Labor%), windowed to `lastClosedBusinessDay()`.
- **Above-Store One-Pager's per-store drilldown rows** (`views/above-store-onepager.js`) used
  `metricAvg` for TPPH/OEPE/R2P while the panel's own headline cards (`buildCurrentState`, via
  `one-pager-data.js`) already use `metricRate` for the same keys — a drilldown row could
  disagree with the headline number directly above it. Switched the drilldown to `metricRate`
  to match. laborPct was left on `metricAvg` on both sides (headline and drilldown already
  agree, so no revert-detectable bug) — **but note laborPct IS `kind:'ratio'`** (laborDollar÷
  sales), so this is a real, separate finding of its own, not evidence laborPct is exempt; see
  the flagged item below. Also found and fixed, independent of the original description: the
  Controls AND Voice drilldown rows read the narrower `ds` while their own headline cards read
  the widened `effectiveDs` (a Custom-range widen-fetch) — both now read `effectiveDs` too.
- **`engine/fob-reference.js`'s `'tpphTarget'`** used `metricAvg` while its sibling
  `'crewLaborPct'` (literally the next line) already used `metricRate`. Switched to match.
- **`views/performance-calculator.js`'s baseline memo** seeded its OEPE/TPPH slider starting
  points from `metricAvg`. Also found, same class: its Avg Check baseline did too, and
  `avgCheck` is `kind:'ratio'` (Σsales/Σgc) same as OEPE/TPPH. All three moved to `metricRate`;
  `sales`/`gc`/`avgRate` (not ratio-marked) correctly stayed on `metricAvg`. `laborPct` ALSO
  stayed on `metricAvg` here, same not-yet-applied situation as the One-Pager bullet above.

**⚠️ Flagged, not applied — `laborPct` is `kind:'ratio'` but several call sites still use
`metricAvg` for it (found while fixing the above, correcting an initial wrong assumption made
mid-fix that it was not ratio-marked — see `METRIC_SOURCES`'s own `laborPct` entry,
`derive:{inputs:['laborDollar','sales'],kind:'ratio'}`).** Left alone in this sweep, on purpose:
(1) the two sites touched here (above-store-onepager.js's headline + drilldown,
performance-calculator.js's baseline) read it the SAME way on both sides they're compared
against, so there is no revert-detectable disagreement the way TPPH/OEPE/R2P had; (2)
`laborDollar`'s own derive carries a measured ~10% unreconciled-day rate against Daily Glimpse
ground truth (see metric-source.js's `laborPct` comment, dispatch #327) — switching its
consumers to Σ/Σ changes which of those disagreeing days get more or less weight, which deserves
its own dedicated before/after measurement, not a drive-by change bundled into this sweep. A
real follow-up: audit every `metricAvg(...,'laborPct')` call site and decide, measured, whether
each should move to `metricRate`.

Test coverage: `src/__tests__/sweep-data-sourcing-2026-12-15.test.js` — renders the real
consumers (not metric-source.js in isolation), each proven to fail if its one fix is reverted.

## Rules going forward
1. **Never** filter `ds.laborRows`/`ctrlRows`/`opsRows` for a metric value in a panel — call
   `metricDaily`/`metricAvg`/`metricRate`.
2. **Never** hand-roll a current-vs-LY — call `matchedVsLY`.
3. **For a `kind:'ratio'` metric (oepe/r2p/kvst/tpph/avgCheck/laborPct's `laborDollar÷sales`
   leg/…), call `metricRate`, not `metricAvg`** — `metricAvg` is a flat mean-of-daily-rates and
   silently blends a low-volume/in-progress day in at full weight. `metricAvg` stays correct
   for a metric with no declared numerator/denominator pair.
4. Adding an auto source for a metric (e.g. wiring a new stream) = edit `METRIC_SOURCES` once;
   every consumer benefits.
