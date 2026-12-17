---
name: finding-tva-audit-fixes-2026-12-17
description: "Seven Targets vs Actual fixes from Marlowe's 2026-12-17 audit (v6.191): Op Supply ledger pick, loadFobRows pagination, metricRate coverage, Yearly wide window, first-of-month date parse, Cash O/S absolute grading, Promo % Sum/Sum. Owner-decision items left alone. No target values anywhere in this file."
metadata:
  type: finding
---

# Targets vs Actual audit fixes (2026-12-17, v6.191)

Branch `claude/tva-audit-fixes`. Owner-decision items NOT touched: which 2027 column grades OEPE / labor / sales, Daily-tab targets, Comp Sales calendar basis.

## 1. Op Supply $ (`opSupplyTarget`, `src/engine/fob-reference.js`)
- Was: `_ebosSum` whenever non-null (Nov = eBOS through Nov 16 only, ~44% of the ledger's full month, graded green) with a fallback that AVERAGED cumulative MTD snapshots.
- Now: `_settledSnapshotValue(..., { stampedIsCoverage: true })` first. A Purchase Ledger row is cumulative month-to-date $ stamped with the period END, so coverage = the stamped date itself (not date-1), and a 1st-stamped row is just Day 1, not a "full month". Pick = newest/closest row whose coverage is in [e, e+2] and in the window's month; never averaged. Window must start on the 1st.
- Overshoot rule (documented choice): the existing 2-day rule, so Dec 1-14 takes the 12-15 row (1 day of overshoot), Dec 1-12 does not. A row older than the window end is never used (it understates).
- eBOS sum now answers only a window the stream fully reaches (newest eBOS date anywhere >= window end; judged stream-wide, since one store can have no purchase on a day). Otherwise null, never a partial month.
- `_fobManualWindowAvg` is no longer used for Op Supply (still used for the FOB legs). Two older tests whose fixtures relied on the averaging/any-window behaviour were re-stamped to a period-end ledger row.

## 2. `loadFobRows` pagination
Bare select returned the first 1,000 of 1,481 rows. Now `fetchAll` with a stable `(date desc, loc asc)` order so pages cannot skip or repeat ties.

## 3. `metricRate` coverage (`src/engine/metric-source.js`)
- Trap (measured live): post-pause DAR rows are PRESENT with explicit `_dtCars: 0` / `_dtTotal: 0` legs, not absent. `metricSumRatio`'s `n` counts them, so n-vs-series comparison missed it. `metricSumRatio` now also returns `weighted` (days whose denominator > 0), and `metricRate` falls back to `metricAvg` when `weighted` < the (loc x day) cells `metricSeries(key)` resolves. Equal coverage is byte-identical to before.
- Callers (all go through `metricRate`, ~40 sites in views/engine) get the behaviour; none changed.
- Measured before/after, Nov 1-30 2026, service-role read of the same loaders the app uses (qsrActSummary, glimpse, salesLedger, opsRows, ctrlRows; 28 stores, 7 ratio keys): 80 store/metric cells had partial leg coverage, all oepe / kvst / r2p, legs covering Nov 1-17 (17 weighted days of 30). Store 10034: OEPE 173.3 -> 188.0 s, KVS 79.1 -> 84.2 s, R2P 97.0 -> 100.1 s. Store 10422: OEPE 95.3 -> 105.9 s, KVS 45.0 -> 49.0 s, R2P 67.4 -> 71.5 s.
- NOT reproduced: avgCheck and T-Red. In the loaders I could assemble they had complete leg coverage for Nov (the cash/ops-cash streams were not all in my reproduction ds). The fix is generic and covers them if their legs are short in the app's ds, but this audit item's avgCheck/T-Red claim is unconfirmed by my measurement.
- Known limit: when the fallback fires, the answer is the mean of daily values over every resolved day, which reintroduces the in-progress-day weighting for those windows only. Acceptable because the alternative is silently answering for half the window.

## 4. Yearly tab load window (`src/views/targets-vs-actual-report.js`)
- The app loads qsrActSummary / glimpse / ops labor / ops service for ~60 days. The report now fetches its own Jan-1-onward slice (`YEARLY_WIDE_LOADERS`, `loadYearlyWideSlice`) lazily on Run and recomputes Yearly over `{...ds, ...slice}`. An empty fetch never replaces what the app holds; the Yearly tab shows a banner while loading or if the load fails.
- Deliberately LOCAL to the panel rather than registering `wideLoaders` in App.js: `ensureLazyFillWide` replaces `ds.<field>` globally, and the next startup delta merge (`mergeQsrActSummaryDelta` / `mergeEmailReportDelta`) prunes it straight back to 60 days. No new eager import: supabase.js is already in the entry chunk.
- Not widened: salesLedger, ops sales mix, cash streams (no Yearly metric reads them beyond what laborRows' 400-day window already covers). Revisit if a Yearly row is still short.

## 5. First-of-month date edge
The panel derived year/month with `new Date(range.e)` (UTC midnight for a date-only string). New `targetPeriodForRange` in `src/engine/targets-vs-actual.js` parses through the existing `_localMidnight`. Tested under `TZ=America/Chicago`.

## 6. Cash O/S % grading
`gradeAbs: true` on the Daily `cashOSPct` row: status AND Variance use |graded| vs |target|, lower better. Variance on that row is now an absolute-value difference (positive = further from zero than target), which stays consistent with the status. Still signed in the Target and Actual columns.

## 7. Promo %
`promoPct` is promo $ / net sales exactly (measured 1,183 of 1,183 store-days within the stored 4-decimal rounding). Added `derive: { inputs: ['promoAmt','cashSalesBase'], kind: 'ratio' }`, so it is rollup-capable and the Daily tab (and every other `metricRate` caller) now reports Σpromo$/Σnet sales. `cashSalesBase` rather than `netSalesAmt` for the same post-pause reason as `cashOSPct`. 44 store-days have a stored % but no base; those windows fall back to the mean via the item-3 coverage rule. No loader touched, so `gen-loader-emits` was not needed. `metric-sum-ratio.test.js`'s registry contract was updated.

## 8. Purchase Ledger transfers netted (owner D9, same day)
`parsePurchaseLedger` now writes Ops Supplies = Total Purchases + Total Transfers (each row's Ops Supplies cell, with its sign), rounded to the ledger's 4 decimals; the "not netted" warning is gone. This supersedes the "explicitly NOT done" paragraph in `finding-purchase-ledger-manual-upload-2026-12-15.md` (that file's reasoning was "no real nonzero transfer yet"; two now exist: one small positive, one small negative, both Nov 2026). Tested with synthetic positive, negative, zero and missing transfer rows. **Follow-up needed after merge:** the 54 already-ingested ledger files hold Purchases-only figures, so `qsrsoft-email-parse` must be re-run over them (Mise) to rewrite `fob_rows.ops_supplies`.

## 3b. metricRate gap threshold (review blocker, same day)
First cut flipped a window to mean-of-dailies on ONE uncovered (loc x day) cell. Measured live (service-role, app loaders, all 27 stores + district, all 22 ratio-capable metrics, 644-667 cells per window): that flipped 8 cells in Oct 1-31 and 2 each in Dec 1-15 / last 7 / last 30 (all cashOSPct and promoPct: a store or a day with a stored % but no net-sales base, 0.5%-6.5% of a window's cells; the 2 district cells = one store with no base at all, 3.6%). Real pause gaps in Nov sit at 40%+ (13 of 30 days). Rule now: fall back only when uncovered cells exceed 20% of the window's cells (3x the largest stray share, half the smallest real gap). An in-progress today is present with partial legs, so it is weighted and never counts as uncovered.
After tightening: Oct 1-31 0 of 644 changed; Dec 1-15 0 of 421; last 7 incl. today 0 of 421; last 30 incl. today 0 of 422; Nov 1-30 201 of 667 (oepe 27, kvst 28, r2p 28, tRedA 29, tRedB 29, discPct 29, dtMixPct 27, cashOS 2, promo 2; largest discPct on new store 44689, which opened Nov 16). Nov changes are the pause plus that new store's pre-opening days.
Promo % and Nov 17: per-store promoAmt/cashSalesBase equals the stored promoPct on Nov 17 for all 27 stores (0 off by more than 0.01 pt), so the partial-day base is consistent with its numerator. Including Nov 17 moves the DISTRICT promo rate by 0.0025 pt (Nov 1-30), 0.005 pt (Nov 10-24), 0.009 pt (Nov 11-17), all under 0.01 pt. Per-store shifts are just one day's normal weight (max 0.013 / 0.026 / 0.051 pt, store 43701); new store 44689 shifts more (0.042 / 0.075 / 0.83 pt) because Nov 17 is a large share of its tiny window.
