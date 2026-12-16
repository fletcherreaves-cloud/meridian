# Targets vs Actual — all-tab accuracy check, 2026-12-16

Owner ask: "verify data accuracy on all 3 tabs." Method: the real client loaders (`loadCtrlRows`, `loadOpsRows`, `loadOpsSalesDaily`,
`loadGlimpse`, `loadCash`, `loadSalesLedger`, `loadQsrActSummary`, `loadLaborRows`, `loadFobRows`, `loadQsrFob`, `loadOps*`,
`loadAllMonthlyTargets`, `loadAllYearlyTargets`) run under vitest with `vi.stubEnv` against production (service-role key, read-only,
never printed), feeding `computeTargetsVsActual` for all 27 open stores, compared to the owner's two Operations Report exports
(Dec 1-14 and Jan 1-Dec 14). Temp harness not committed. Loaders do run in Node under vitest once `VITE_SUPABASE_*` are stubbed
before the dynamic import (no source guard needed for that).

## Found and fixed (v6.176)
| Defect | Before | After |
|---|---|---|
| Total Food Cost % / P&L Paper Cost % (Monthly) | literal 0.00% on all stores (absent inventory fields summed to 0) | null -> manual snapshot -> No data |
| Average Check (Daily) | Product sales / GC, median 0.30 low, 0/27 within 5c | All net sales / GC, 27/27 within 0.5c |
| TPPH (Monthly, Yearly) | GC / punched hrs incl. salaried managers, 9/27 within 0.05 | GC / crew hrs, 26/27 within 0.05 |
| Daily label | POS Over % | POS Overring % |

## Measured, still open (Dec 1-14, engine vs report)
- Base Food %: median 0.75 pt low, 0/27 within 0.06. Stat Loss 13/27, Condiment 19/27 within 0.06. Cause: the stored contributor snapshot ends
  before the report; **the stored `fob_rows` snapshot dated 2026-12-16 equals the report for 26/27 stores on every FOB leg and both P&L lines**
  (13113 is the one miss, stat var 1.11% stored vs 1.83% reported). Settled-report-first for windows starting on the 1st would close all of it.
  Owner decision, not done.
- Total Food Cost % / Paper: now the stale Dec 4 snapshot (5985: 28.9% vs report 25.9%) for the same reason.
- Comp Sales %: matches the report's PRODUCT sales +/- % (24/25 within 0.3 pt), not All Net Sales +/- %, which differs by ~0.9 pt median.
- OEPE w/o Parked 26/27 within 3s (5183 +11s), KVS 26/27 within 1s, Parked % 26/27, Cash O/S % 27/27, T-Red After 27/27, T-Red Before 25/27,
  Promo % 20/27 within 0.05 pt (max 0.07), POS Overring % exact, Drawer Opens exact, Crew Labor % 25/27 (10422 0.28 pt), Sales $ 27/27 within $24.
- Yearly (Jan 1-Dec 14): Sales $ 23/27 within $500 (max $1,956, 0.05%), Labor 25/27, FOB 26/27, Parked 26/27, TPPH 26/27. OEPE only 14/27 within 3s (median 2.5s,
  worst 10034 +12s), KVS 20/27 within 1s, R2P 22/27 within 3s (44689 +30s). Not root-caused: workbook gives only the YTD total, so which months drift is unknown.
  44689 (Lindsay, opened mid-year) is the worst store on most Yearly rows.
- `fobRows` loader returned exactly 1,000 rows — looks capped (pagination); check before relying on it for history.

## Update — second pass (owner supplied the monthly, daily and Dec-15 daily exports; "paramount that these numbers match")
Settled-report-first for FOB legs on windows starting the 1st shipped (owner: "Yes, build it"). It is an exception to auto-first, not a repeal.
`fob_rows` dating is NOT uniform: historical monthly rows are stamped the 1st of the month they DESCRIBE (2026-01-01 = January); month-end rows
are stamped the last day; upload-day snapshots cover through the day before. A first cut read a Feb-1 row as "covers Jan 31" and made January
answer with February's numbers — caught by the monthly workbook, fixed (`_settledSnapshotValue`).

Checked against the exports (all 27 stores): Daily single days Dec 3/7/10/13, Nov 15, Oct 10, Jun 5 — OEPE, KVS, Parked, Avg Check, T-Red A/B,
Cash O/S, Promo, POS Overring, Drawer Opens agree on essentially every store-day (a handful of 3-7 s service-time misses). Monthly Jan-Nov and Dec 1-14: every
FOB leg and both P&L lines now agree for all stores. Stored-data repairs (before-values in the session scratchpad,
`repair-rollback-2026-12-16.json`, `fob-rollback-2026-12-16.json`, `fobdec-rollback-2026-12-16.json`): 59 `ctrl_rows` store-days + 1 `ops_rows`
(in-progress captures never corrected: Jul 13-15 and Dec 13-15 — e.g. 5985 Dec 13 cash O/S -$4,030 vs +$7.63), 45 missing Nov-Dec `ctrl_rows`,
36 `fob_rows` store-months (May 10, Jul 26), 27 Dec-16 `fob_rows` (comp/raw waste stored 0). `ops_sales_daily` matched the export exactly (1,200/1,200).
TPPH root cause #2: `qsr_labor_summary`'s 2026-11-17 row is a 0.75-hour stub; settled `ctrlRows` crew hours now lead `tpphHrs`.

Still not matching, measured: product Sales $ differs by $3-$66 per store-month median (up to $1,630: 31357 Jan, 10915 Apr) — DAR vs report day totals, not diagnosed;
Crew Labor % 0.1-0.3 pt on 31357 Jan, 43701 Mar, 10422 Dec, 44689 Nov; Lindsay (44689) is the worst store on Yearly rows (opened mid-year);
Yearly OEPE 14/27 within 3 s and R2P 22/27 (cause not found: YTD totals only, no monthly breakdown for the service sheet was cross-checked yet);
ctrl_rows `promo_pct` 43701 2026-03-05 stored -0.7688 vs -76.88 in the report (unit glitch, unrepaired); 3,000+ historical Controls store-days (Jul-Oct) are not
in `ctrl_rows` at all (auto streams covered them; loading them is optional); the new Jan-Dec15 export writes store 18213 as "18213 (Closed) (18213)" — the parsers
normalise it to 18213 but a Data Manager upload of that file should be checked once.
