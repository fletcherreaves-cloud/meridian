---
title: "Completeness-guard audit -- presence-vs-completeness SUM gaps, following the Nov 17 DAR-pause partial-day fix"
date: 2026-12-14
status: 2 confirmed gaps closed (additive, Tier A); 2 same-class candidates flagged, not fixed; 1 data-correction gap flagged for the owner
---

## Mandate

Owner, verbatim, after the Nov 17 DAR-pause-transition partial-day correction (`memory/finding-
nov17-dar-pause-partial-day-correction-2026-12-14.md`): **"We should protect for this throughout."**

That fix's root cause was `computeWeeklyTrend` (`src/views/at-a-glance.js`, dispatch #300)
counting a (loc, day) cell as "present" -- and therefore included in a weekly $ SUM at face
value -- whenever ANY row existed for it, with no check on whether that row represented a
COMPLETE day. The Nov 17 row was present (the DAR pull ran, then stopped mid-day when the
QSRSoft compliance pause took effect) but captured only ~24% of a real day, and the fix for THAT
specific day was a direct Supabase data correction, not a code change -- `computeWeeklyTrend`'s
existing guard (coverage = daysPresent/expected, blanks a week below 50%) didn't even fire,
because the day was present, just wrong.

This audit is the generalization: find every OTHER day-level/period-level SUM built by iterating
or filtering daily rows without a completeness signal, so the NEXT time a pull starts or stops
mid-stream (any source, any date, not just Nov 17), there's at least the same coverage signal
`computeWeeklyTrend` already has, where today there is none at all.

**Not in scope** (per the task, and confirmed by reading it): `memory/finding-dar-pause-ripple-
audit-2026-12-12.md` -- that audit is about sources going silently stale/empty during the pause.
This audit is orthogonal: a day that has real, present rows and is still only partially captured.

## Method

Grepped `src/views/at-a-glance.js`, `src/engine/`, `src/views/analytics.js`, `src/views/
signals.js`, `src/views/labor-tools.js`, and `src/views/store-cockpit.js` for every `metricSeries`/
raw-row SUM pattern (`.reduce((a,b)=>a+b`, `sumSeries`, `sumOf`) over a date range, then measured
each candidate against real production Supabase data (`SUPABASE_SERVICE_ROLE_KEY` /
`VITE_SUPABASE_URL`, service-role REST) before deciding real-gap vs. already-protected vs.
out-of-budget-to-fix-this-pass, per CLAUDE.md's "measure it, don't reason about it" rule. A
deliberately-wrong column name was checked to return a real `42703` (not silence), confirming
these are live queries against real tables.

## Confirmed, fixed (Tier A -- additive, matches the established `computeWeeklyTrend` precedent)

### 1. `src/engine/one-pager-data.js`'s `sumSeries` -- zero completeness signal, feeds the Leadership One-Pager's headline $ figures

`sumSeries(ds, loc, range, key)` summed `metricSeries()`'s daily values with **no coverage check
at all** -- not even the coarse presence-based one `computeWeeklyTrend` has. It is the sole SUM
helper behind `buildOnePagerInputs`'s `netSales`/`gc`/`projGC`/`projSales` (and therefore
`avgCheck`, `salesPerDay`, the GC/sales-to-plan opportunity-$ figures), `buildMetricNow`'s `gc`,
`buildPerLocationRows`'s `netSales`, and `buildReviewActuals`'s `projSales` -- i.e. most of the
real $ figures a Leadership One-Pager prints.

**Fix:** extracted `computeWeeklyTrend`'s own coverage arithmetic into a new shared, exported
`metricSumCoverage(ds, locs, range, key)` in `src/engine/metric-source.js` (returns
`{sum, days, expectedDays, coverage}`), and rewired `sumSeries` to use it, exposing `.coverage`
alongside the unchanged `.sum`/`.days`. `buildOnePagerInputs` now also returns `salesCoverage`
per store (additive field). **No currently-displayed number changes** -- this is purely a new
signal a caller can act on, not yet acted on.

### 2. `src/engine/tracking-to-plan.js`'s `districtActual` -- same gap, feeds the Tracking-to-Plan home-screen widget

Same shape: `districtActual` summed `metricSeries(ds, loc, range, 'sales')` across stores for
`periodPace`'s weekly/monthly/YTD actual $, with no completeness signal at all.

**Fix:** `districtActual` now returns `{total, coverage}` (via the same `metricSumCoverage`),
and `periodPace`'s `weekly`/`monthly`/`ytd` sub-objects each gained a `coverage` field.
`actual`/`plan`/`pacePct`/`fullMonthTarget`/`method` are all unchanged in value -- additive only.

### Why "expose, don't act" for both

Whether/how a panel should actually SHOW a low-coverage window (exclude it, flag it with a
banner, something else) is exactly the judgment call the task called out -- "excluding without
flagging produces an equally wrong 'N of 7 days' total." The One-Pager is a leadership document;
the Tracking-to-Plan widget is a home-screen tile. Changing what either one visibly displays is a
Tier B call (changes visible behavior), not a mechanical Tier A fix, so it's left to the owner.
The plumbing (the signal itself) is Tier A: additive, matches an existing precedent exactly,
zero behavior change to any number currently on screen.

### Tests

`src/__tests__/completeness-guard-audit-2026-12-14.test.js` (12 tests): `metricSumCoverage`'s
full/partial/multi-loc/empty-dataset coverage math, plus one "would this still pass if reverted"
test per fixed call site -- each asserts the coverage signal is present AND numerically
distinguishes a complete window (coverage 1) from a gappy one (coverage < 1), not just that the
function runs without throwing.

## Ruled out -- measured, already protected

- **`computeWeeklyTrend` itself** -- the existing precedent this audit generalized; unchanged.
- **`src/views/labor-allocation.js` / `src/engine/labor-standard.js`** -- already enforces its
  own mandatory 24-hour_slot completeness guard (`completeDayKeys()`, "SQL-matched `complete_days`
  CTE" per its own comment): a (loc, dt) pair is only included in the Labor Allocation panel's
  ratio-of-sums when all 24 distinct `hour_slot`s are present. This is the SAME residual
  limitation as everywhere else in the app (a day with a full 24-slot shape but zero-filled real
  hours -- the literal Nov 17 shape -- still isn't caught; CLAUDE.md's own hour_slot-completeness
  note already documents this as structurally undetectable), not a new gap relative to the rest
  of the codebase.
- **`src/views/store-cockpit.js`'s week-over-week decomposition** (`sumOf`/`avgOf`/`weekSales`/
  `oppWeek`) -- already scoped to weeks `computeLaborGapSplit` marks `complete` (`weekEnd <=
  lastClosedBusinessDay`), which protects against an in-progress current week. It does NOT
  protect against a past, calendar-complete week containing one partial-pull day -- same
  structural gap class as everywhere -- but not currently exploitable (the one known partial day,
  Nov 17, is already corrected in `qsr_daily_activity_rollup`, which `metricSeries`'s `sales`
  chain reads first).
- **`ctrlEffective`/`ctrlInRange` (at-a-glance.js, named in the task)** -- these are per-day
  freshest-wins MERGES and MEAN-of-daily reads (`avgOf`), not SUM-type totals. A partial day
  skews a mean proportionally to its weight (1/n), the same already-accepted residual risk
  `metricAvg` carries everywhere (the documented reason `metricRate`/`metricSumRatio` exist for
  RATE metrics) -- not a new SUM-specific gap.

## Flagged, not fixed -- same class, judgment call / lower measured priority

- **`src/engine/game-plan.js`'s `computeGamePlanWeek`** -- `curTotal`/`vsLYPct` (feeds the
  Curated Home "win" framing, `isWin = vsLYPct >= 3%`) are built via `autoFirstDaily` with no
  coverage signal. Real gap, same class; not fixed this pass because threading a signal into a
  binary win/loss framing is itself a display judgment call (does a low-coverage week still get
  to claim "win"?), not a mechanical addition.
- **`src/engine/competitive-closure.js`'s `projectAnalogImpact`** -- `recentTotal`/`priorTotal`
  growth-baseline sums, no coverage signal. Lower priority: its `growthWindowDays` default is 273
  days (~9 months), so one partial day is proportionally small, and it's a what-if modeling tool
  run on demand, not a daily-refreshed KPI tile.

## Flagged for the owner -- a residual DATA-CORRECTION gap, not a code guard gap

Measured directly (service-role REST, store `0003708`, 2026-12-14): the earlier Nov 17 fix
corrected `qsr_daily_activity_rollup`'s `product_sales`/`transactions` only. The HOURLY table,
**`qsr_daily_activity`** -- a separate pipeline (`loadDailyActivity`/`loadDaypartActivity`/
`loadOepeHourlyActivity`/`loadDailyActivityRange`/`loadDailyActivityRangeForStore` in `src/lib/
supabase.js`, feeding Labor Allocation, the Daypart Peaks "3 Peaks x Labor Gap" section, the
"OEPE w/o Parked by Daypart" report, and Store Cockpit's intraday heat map) **still carries the
original partial-pull values for 2026-11-17 at every store**:

| | `qsr_daily_activity` (hourly, store 0003708, 2026-11-17) | `qsr_daily_activity_rollup` (corrected) |
|---|---|---|
| Summed `product_sales` | **$3,153.95** (hour_slots 05:00-11:00 real, 12:00-28:00 all zero) | $10,788.82 |

This is not a code guard this audit can close -- the hourly table's shape (a full 24-slot row
with the tail genuinely zero-filled) is structurally identical to a normal slow/closed-late day
and a genuinely in-progress "today," exactly the trap CLAUDE.md's own hour_slot-completeness note
already names as undetectable without ground truth. It is a real, confirmed residual gap from
the earlier correction, surfaced here because any period SUM built directly from the hourly table
for a window spanning Nov 17, 2026 (today is Dec 14 -- well within a 60-day Daypart-Peaks window
or a year-start-to-date OEPE-by-Daypart report) is still silently understated. Not touched in
this PR -- a Tier C data-correction decision for the owner, same as the original fix.

## What was NOT done

No UI was changed. No panel's displayed number, banner, or framing changed. No sourcing priority
changed. The two fixes are additive signal plumbing only (`metricSumCoverage`'s new export, plus
a new field on two existing return shapes) -- every existing test for `sumSeries`/`buildOnePagerInputs`/
`periodPace` passes unchanged, confirming no currently-displayed value moved.
