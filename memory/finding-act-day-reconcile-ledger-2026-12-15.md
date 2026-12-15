# Store-day Sales/GC reconciliation against sales_ledger_daily (2026-12-15, v6.159, owner-requested)

Owner: "we should still be able to get those to balance" -- the leftover Nov Sales/GC residual after v6.158 (store-days where the DAR itself disagrees with the Operations Report).

## What was measured (service-role REST, narrow)
- **ops_rows does not carry sales or GC.** `mapOpsRows` writes oepe/park/kvst/kvsu/r2p (the Service sheet) only; `ctrl_rows` (Controls sheet) has no sales either. The Operations Report **Sales sheet is ingested nowhere.**
- **sales_ledger_daily vs the report, Nov 1-Dec 14, 1,201 store-days (2 pages):** `all_net_sales` equals the report's "All Net Sales" within $1 on 1,201/1,201; `gc` equals STW GC on 1,201/1,201 (0 mismatches); no report store-day is missing from the ledger (Dec 14 included). Unlike emailed cash over/short it is not an early snapshot for these two fields. Best settled source we hold; the ledger is All Net Sales, NOT Product Sales.
- **DAR (rollup) vs report, Nov 1-17, 454 store-days with a report row:** p50-p98 sales dev 0.000-0.022%, p99 0.19%; GC dev 0.00% through p99. Four outliers: 5985 Nov 11/12/13 and 44689 Nov 16 (sales -12.0% / +15.1% / -11.2% / -24.1%; GC -13.6% / +17.5% / -12.4% / -30.3%). Clean bimodal gap (0.19% -> 11.2% on sales, 0.00% -> 12.4% on GC), so the trigger is GC deviation > 2% vs the ledger (`ACT_LEDGER_GC_TOLERANCE`). The owner re-uploaded those DAR files, same numbers: the DAR report is the outlier.
- **Product vs net:** product/net ranges 0.9516-0.9983 (median 0.9891) and is NOT stable per store: leave-one-out error of a store-median ratio over 1,183 store-days is 0.6% mean / 2.3% p95 / 3.9% max ($75 mean, $808 max). So scaling is an estimate. On the four outlier days, healthy-day-median ratio gives -0.26% / +0.50% / -0.09% (5985) and -0.64% (44689, only 1 healthy day in the head window; more in a full window), vs 11-24% from the DAR. (GC-ratio scaling of the DAR was worse: +1.8 / -2.1 / +1.3 / +8.9%.)

## Fix (src/lib/supabase.js, `reconcileActDaysWithLedger` + `_reconcileQsrActRows`)
In loadQsrActSummary (rollup path and hourly-fallback path), after the rows are built and before `_finalizeQsrAct`: closed days only (before yesterday-UTC), where |DAR gc - ledger gc| / ledger gc > 2%, set gc/txns = ledger gc (exact) and sales/allNetSales = ledger net x the store's median healthy-day ratio (>= 3 healthy days else district median), stamp `reconciled:{src,darSales,darGc,ledgerNet,ratio,ratioBasis}`. `allNetSales` is set to the EXACT ledger net (only `sales` is the estimate). `tpph` is nulled on a reconciled day (ledger GC over the DAR's hours would overstate -- those are the days the DAR is missing hours); null = "no value", so metric-source's tpph chain falls to ctrlRows' tpph (the report's own), same as any absent-source day (its gc/actHrs derive is a last resort that only fires if ctrlRows has no tpph). The ledger read is best-effort and silent: own paging via `_fetchPageWithRetry`, NOT fetchAll/_pagedParallel (those raise the DATA INCOMPLETE banner); any page error -> console.warn and the DAR rows are left untouched (all-or-nothing, never a half ledger). Day totals only; hourly consumers (other loaders) stay on the DAR. A failed/partial ledger read leaves rows untouched. Delta (`since`) results are reconciled on their own date span.

## Replay (real loader + computeScopeSummary on the live rows; tail = the report's day totals as the dar_rows stand-in)
| | before (v6.158) | after | Operations Report |
|---|---|---|---|
| Nov Sales total | $9,130,588 | $9,134,404 | $9,134,326 (+$78) |
| Nov GC total | 833,701 | 834,098 | 834,098 (exact) |
| Nov Sales / GC comp | +2.375% / -1.339% | +2.418% / -1.292% | +2.42% / -1.30% |
| Dec 1-14 Sales / GC total | $4,647,983 / 405,459 (unchanged) | same | $4,647,983 / 405,459 |
| Dec comp | +4.199% / -0.250% | same | +4.22% / -0.23% |
Residuals: Nov Sales +$78 (the ratio estimate); Nov GC comp -1.292 vs -1.296 and Dec comps are the LY basis only (report's LY column vs the 2025 rollup: Nov $8,918,531/845,046 vs $8,918,764/845,019; Dec $4,459,585/406,406 vs $4,460,680/406,475). Nothing left in the current-side totals except the $78.

## Needs an owner ruling?
He asked for it, and it is the same shape as the cash/Labor % settled-first rulings, so the code comment and changelog record it as an owner-requested per-metric exception. Beyond what he said, two things are worth his eyes: (1) Sales is a calibrated ESTIMATE (<0.7% on the measured days), not the report's Product Sales; (2) day totals now differ from the hourly DAR on 4 store-days (hourly grain still shows DAR).
No chain-order allowlist applies (metric-source-order.test.js guards METRIC_SOURCES srcs; this is a loader-level substitution).

## Proposal to make Sales exact (not built; DDL, needs go-ahead)
Ingest the Operations Report Sales sheet: parse `Product Sales`, `All Net Sales`, `STW GC` (+ LY columns) per store-day in the `ops_report` handler (the SAME workbook already downloaded for ops_rows/ctrl_rows) into a new `ops_sales_daily(loc,date,product_sales,all_net_sales,stw_gc,ly_*)` table (tenant_id + RLS, like ctrl_rows), backfilled from the owner's Nov/Dec exports. Then the reconcile reads that instead of the ledger and Product Sales is exact (and it would also give a LY column that matches the report).

**After deploy: spot-check Dec 1-14.** The replay uses the report's day totals as the tail stand-in, so it cannot show that real tail days (LifeLenz/dar_rows tiers) sitting near the 2% GC line would be replaced silently. Look for `reconciled` rows in Dec (qsrActSummaryRows) and compare any hits to the report.
