---
title: "Systematic sweep for qsr_daily_activity/qsr_daily_activity_rollup/qsr_cash_sheet readers never wired through withDarAutoFallback -- 6 real gaps found and fixed, 2 genuine open gaps flagged (none fabricated)"
date: 2026-12-14
status: resolved -- code fixes shipped + tested; 2 items flagged as real, unfixable-without-fabrication gaps
---

## What triggered this

CLAUDE.md's new standing rule (added earlier the same session, right after the QSRSoft Operator
Security Notice section) states the DAR/Ops-Report compliance pause is permanent-until-further-
notice, and mandates checking fallback wiring before writing up a blank-tile finding. The
coordinator's own earlier fixes that session (`loadQsrActSummary`, At-A-Glance's `ctrlAuto` T-Red
backfill -- see `memory/finding-dar-pause-manual-fallback-wiring-gaps-2026-12-14.md`) were both
found reactively, from owner screenshots, not from an exhaustive audit. This dispatch is that
audit: every remaining consumer of `qsr_daily_activity`, `qsr_daily_activity_rollup`, or
`qsr_cash_sheet` in `src/` and `supabase/functions/`, traced (not grepped) to confirm whether it
already reaches `withDarAutoFallback` (directly, or via `ds.qsrActSummaryRows`/`ds.darRows`, which
are themselves already fallback-covered) or an equivalent field-level backfill.

## Method

Grepped every `.from('qsr_daily_activity'` / `.from('qsr_daily_activity_rollup'` / `.from('qsr_cash_sheet'`
call site in `src/` and `supabase/functions/`, then for each one traced whether its result reaches
the UI unfiltered or through an already-fallback-covered intermediate (`ds.qsrActSummaryRows`,
`ds.darRows`, `metric-source.js` chains). `scripts/` (GitHub Action pipeline/batch jobs -- e.g.
`compute-hourly-projection-accuracy.mjs`, `forecast-rolling-capture.mjs`, `security-rules-run.mjs`)
were deliberately NOT swept -- the task scope named `src/` consumers and `supabase/functions/`
Edge Functions specifically, and these are a different code-path class (scheduled batch jobs that
write derived tables, not a live reader a user hits), worth a separate pass if the owner wants one.

## Real gaps found and fixed

### 1. `loadDailySales` (`src/lib/supabase.js`) -- the worst one, silent for the widest blast radius

**Callers:** Yearly Projections' Sales Pace view (`src/views/yearly-projections.js`, its ONLY
source for YTD actual/month-by-month sales, no mem-first gate at all) and Smart Targets' `sales`
metric's fallback fetch (`src/views/smart-targets.js`, used whenever `ds.salesLedgerRows` doesn't
clear its own coverage gate).

**Root cause:** the old code read `qsr_daily_activity_rollup` for the window and, if that query
came back with ANY rows, returned immediately -- `if (rows.length) return rows.map(...)`. Since
every real caller here uses a window wide enough to include pre-pause days (Yearly Projections:
the whole current year; Smart Targets: a multi-week/month lookback), that early return fired on
every single call since the pause, silently skipping straight past any fallback for the exact
common case, not a rare one. `withDarAutoFallback` only engages when its tier-1 input is
genuinely empty, and a window mixing real pre-pause rows with a post-pause gap is never empty.

**Fix:** restructured to fill ONLY the genuinely-missing tail: find the newest date the rollup
rows actually cover (or the whole window, if rollup was genuinely empty), query the hourly table
for just that tail, then run it through `withDarAutoFallback`. A day already covered by the
rollup rows is never touched or double-counted.

**Verified:** `src/__tests__/dispatch-dar-pause-fallback-sweep-2026-12-14.test.js` -- 3 cases:
rollup has real pre-pause rows + manual-upload tail fill (pre-pause row sales untouched, tail row
sums the fallback rows correctly); rollup totally empty, hourly also empty, LifeLenz wins the
whole window; rollup already covers through today (no gap) -> nothing double-counted.

### 2. `loadVisitDAR` (`src/lib/supabase.js`) -- Graded-Visit Predictor operational context

Read ONLY `qsr_daily_activity` for one store/date (the visit date), zero fallback. Any graded
visit (CFV/RGRV/EcoSure) logged after 2026-11-17 got a blank "what environment was the store in"
picture -- the exact kind of silent gap this sweep exists to close. Wired through
`withDarAutoFallback`, scoped to the one store/day. Station-timing legs with no fallback
equivalent (`dt_untilrecall`, `fc_*`, `mfy*_*`, `healthy_count`/`unhealthy_count`) stay honestly
unset on a fallback-tier row, same convention `withDarAutoFallback`'s own header comment
documents -- not fabricated. Verified in the same test file above (2 cases: fallback engaged,
fallback not engaged when tier 1 has real rows).

### 3. `store-analytics.js`'s `DaypartPaceCard`

Always targets `'today'` or `'yesterday'` (its own `dateOpt` toggle) -- i.e. a date inside the
DAR pause for the pause's ENTIRE duration, every day, for every store. Was rendering "No data for
[date] — sync runs ~5am CDT" district-wide despite real `dar_rows` manual data sitting there the
whole time. Wired through `withDarAutoFallback`, scoped to the one store/day. Fields with no
fallback equivalent (`mean_sales`, `proj_sales_dollars`, `ly_product_sales`,
`total_needed_hours`) degrade to 0/undefined honestly, same pattern as every other fix this
session. Verified: `src/__tests__/dispatch-dar-pause-fallback-sweep-views-2026-12-14.test.js`
renders the real component against a mocked Supabase client with `dar_rows` carrying a real sale,
and asserts the real dollar figure renders (not the "No data" message).

### 4. `morning-brief.js`'s `TodayPaceCard` own-fetch path

The card prefers the shared `darRows` prop (App.js's `refreshDar`, already fallback-covered) when
its date matches, but falls back to its OWN direct `qsr_daily_activity` query -- with zero
fallback -- whenever the owner's picked Morning Brief date (`briefDate`, a user-settable date
field on the panel) differs from `darRows`' own date (always "today"). This exact gap had already
been found and fixed for the SIBLING hook `useBriefDarByLoc` in the same file (dispatch
2026-12-10, per that fix's own comment citing `memory/finding-liveops-lifelenz-dar-fallback-2026-11-21.md`'s
"Scope not covered" section) -- `TodayPaceCard`'s own-fetch path was the one case that pass
didn't reach. Wired the same way. Verified in the views test file above.

### 5. `labor-tools.js`'s `StoreKBEditor` -- Primary Daypart auto-pull

The "Primary Daypart" VLH Config field's auto-pull (trailing-90-day hourly `product_sales`,
bucketed into dayparts) read `qsr_daily_activity` directly for the window with no fallback.
Lower materiality than the others (63 of the 90 days in the window are still real pre-pause
data, so the suggestion was skewed, not blank), but a real gap in the same class. Wired through
`withDarAutoFallback`, scoped to the component's own `DAYPART_MIX_DEF` hour-slot set. Verified:
the views test file renders `StoreKBEditor`, switches to its Profile tab, and confirms the
"Primary Daypart" field auto-pulls "Breakfast" from LifeLenz-DAR-only fallback rows concentrated
in a real Breakfast hour_slot.

### 6. `supabase/functions/sage-chat/index.ts`'s `query_labor_summary` tool -- named, not silently dropped

The Act-vs-Need staffing-gap leg reads `qsr_daily_activity_rollup` (`actual_punched_hours -
total_needed_hours`) with no fallback. Unlike every fix above, **there is no honest fallback to
wire in here** -- see "Genuinely unresolved gaps" below. What WAS fixed: when the rollup query
comes back completely empty for the requested window, the tool's `note` field now explicitly
names why (`ACT_VS_NEED_PAUSE_NOTE` in `labor-summary-agg.js`), instead of letting SAGE read a
silent `null`/zero `act_vs_need_days` with no explanation. `ot_dollar_total`/`ot_hrs_total`
(a different source table, `qsr_labor_summary`, unaffected by the pause) are unchanged.

## Already covered -- ruled out, with the trace that proved it

- `loadDailyActivity`, `loadDaypartActivity`, `loadOepeHourlyActivity`, `loadDailyActivityRange`,
  `loadDailyActivityRangeForStore`, `loadDtHistory`, `loadQsrActSummary`, App.js's `refreshDar`,
  morning-brief.js's `useBriefDarByLoc` -- all already call `withDarAutoFallback` directly
  (confirmed by reading each function body, not by name alone).
- `src/views/analytics.js`'s Data Manager "DAR Coverage" diagnostic (min/max/count/`updated_at`
  display for `qsr_daily_activity`) and `supabase/functions/sage-chat/index.ts`'s
  `query_data_health` tool -- these are the "stream health" surfaces that are SUPPOSED to show
  the raw, frozen state honestly (same category CLAUDE.md's dar-pause rule already excludes:
  "not something already behind a `paused:true` flag... that the UI already labels honestly as
  paused"). Wiring a fallback into either would make a known-dead stream LOOK alive, which is the
  opposite of what these surfaces exist to show.
- `supabase/functions/sage-chat/index.ts`'s `query_daily_activity` tool -- already has its own
  Deno-side reimplementation of the 3-tier chain (`dar-fallback.js`, shipped dispatch 2026-12-10,
  the same session's sibling fix cited in its own header comment).
- `supabase/functions/sage-chat/index.ts`'s `query_promo_roi` tool's discount leg -- already
  reads `qsr_cash_sheet` first, `ctrl_rows` fallback (confirmed by reading the code: "opsCash
  first-writer-wins per (loc, dt), then ctrl_rows fills any date opsCash didn't cover").
- `query_staffing_presence`, `check_delivery_tax_rates` -- read `qsr_punch_times` and
  `uber_eats_order_detail`/`store_tax_rates` respectively, neither of the three tables in scope.
- `labor-tools.js`'s `annualSales` (Volume Tier auto-pull) -- goes through
  `metricSeries(ds, loc, ..., 'sales')`, i.e. `ds.qsrActSummaryRows`, which is fallback-covered as
  of this same session's earlier `loadQsrActSummary` fix.

## Genuinely unresolved gaps -- flagged, not fabricated

Per the task's explicit instruction (and CLAUDE.md's "an honest gap, never fabricated" rule, same
precedent as the T-Red/`qsr_cash_sheet` cash-handling discrepancy already flagged in
`memory/audit-emailed-stream-redundancy-2026-08-27.md`):

1. **`projections.js`'s QSRSoft projection baseline (`proj_sales_dollars`)** -- the Projection
   Workspace's weekly/monthly QSRSoft-baseline comparison reads `qsr_daily_activity` directly and
   has nothing for any date after 2026-11-17, with NO possible fallback: `proj_sales_dollars` is
   QSRSoft's own forecast-engine output, and neither LifeLenz DAR nor the `dar_rows` manual
   upload (Data Manager's DAR Excel upload) carries any projection/forecast column at all
   (confirmed by reading `darRowsToDailyActivityShape`'s and `lifelenzDarToDailyActivityShape`'s
   own field lists in `src/lib/supabase.js` -- neither sets anything resembling a projection).
   Documented in place with a comment explaining why this is left alone rather than silently
   patched with an invented proxy.

2. **`query_labor_summary`'s Act-vs-Need staffing-gap leg** (see fix #6 above) -- `qsr_daily_activity_rollup`
   is the ONLY source for `total_needed_hours` (QSRSoft's own staffing-guide computation);
   neither LifeLenz DAR nor `dar_rows` computes a "needed hours" baseline at all, only actual
   punched hours. `aggregateLaborSummary`'s own guard
   (`if (row.actual_punched_hours == null || row.total_needed_hours == null) continue;`) means a
   fallback row missing `total_needed_hours` would be skipped anyway even if wired in -- there is
   nothing real to backfill with. Named explicitly in the tool's response `note` (see fix #6)
   rather than left to read as a silent zero/null.

Both of these match the task's own precedent exactly (the existing `qsr_cash_sheet` cash-handling
discrepancy, `hasTRed`-style flags rather than fabricated zeros) -- confirmed before writing them
up, not assumed.

## Verification

- New tests: `src/__tests__/dispatch-dar-pause-fallback-sweep-2026-12-14.test.js` (5 tests --
  `loadDailySales` x3, `loadVisitDAR` x2) and
  `src/__tests__/dispatch-dar-pause-fallback-sweep-views-2026-12-14.test.js` (3 tests --
  `DaypartPaceCard`, `TodayPaceCard`, `StoreKBEditor`'s Primary Daypart auto-pull), all rendering
  or calling the REAL production code against a mocked Postgrest-shaped Supabase client (never a
  mock of `withDarAutoFallback` itself), per CLAUDE.md's "would this verification still pass if
  the change were reverted?" rule.
- `npx vitest run`: full suite passing (see commit body for the exact count).
- `npm run build`: clean (see commit body for the exact payload number).
- `DaypartPaceCard`/`TodayPaceCard` were not previously exported from their files; added to each
  file's existing bottom `export { ... }` list (not a new inline `export function`, to match each
  file's established convention) so this test file -- and any future one -- can render them
  directly. `StoreKBEditor` was already exported the same way; no change needed there beyond the
  fix itself.

## What was deliberately NOT done

- No sweep of `scripts/` (GitHub Action pipeline/batch jobs) -- a different code-path class from
  the task's named scope (`src/` consumers, `supabase/functions/` Edge Functions). Several of
  these scripts (`compute-hourly-projection-accuracy.mjs`, `forecast-rolling-capture.mjs`,
  `security-rules-run.mjs`, others) read `qsr_daily_activity`/`qsr_daily_activity_rollup` to
  compute derived tables, and would naturally have less-fresh baseline context since the pause --
  worth a dedicated pass if the owner wants scheduled-job-level fallback too, but not attempted
  here to avoid scope creep into a materially different kind of fix (a batch job backfilling its
  own derived table vs. a live reader picking up `withDarAutoFallback`).
- No re-litigation of the pause itself, per the task's explicit instruction and CLAUDE.md's
  standing rule.
