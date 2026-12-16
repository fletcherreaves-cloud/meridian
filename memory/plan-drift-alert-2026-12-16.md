# Nightly drift alert: app vs settled Operations Report (2026-12-16)

Card req-1797442000001. Owner decisions recorded 2026-12-16 on four review points; where the card and the decisions differ, the decisions win.

## What shipped
- `scripts/drift-alert.mjs` + `scripts/lib/drift-alert.mjs` (pure logic), `.github/workflows/drift-alert.yml` ("Nightly Drift Alert", daily 11:23 UTC), listed in `sync-failure-watch.yml`. Read-only; no new table (the alert is one GitHub issue, baseline in its body, same pattern as `stream-reconciliation.mjs`, whose issue helpers it now imports).
- The ONLY change to `src/lib/supabase.js` is the Node guard at the top (`import.meta.env ? import.meta.env.VITE_SUPABASE_URL : process.env.VITE_SUPABASE_URL`, same for the key). The browser path keeps the literal `import.meta.env.VITE_*` reads Vite replaces. `src/__tests__/supabase-node-guard.test.js` imports the module in a real Node child process and checks the browser path. The real loaders (`loadQsrActSummary`, `loadGlimpse`, `loadCash`, `loadOpsCashSheet`, `loadOpsServiceStats`, `loadQsrMcpServiceTimeStats`, `loadLifeLenzDar`, `loadLaborRows`, `loadDarManual`, `loadOpsRows`, `loadOpsSalesDaily`, `loadCtrlRows`) all run in Node with `VITE_SUPABASE_ANON_KEY` set to the service key (RLS bypass so every store is visible). About 31 s end to end.

## Design
- App side = `metricSeriesWithSource` (metric-source.js) over those rows, so both the value and the source that answered are exactly what a screen uses. Metrics: Product Net Sales = `sales`, All Net Sales = `cashSalesBase` (the only chain that is All Net Sales dollars; no screen chain is named for it), Guest count = `gc`, OEPE = `oepe`, Cash over/short = `cashOSAmt`.
- Settled side = the NEWEST filed Operations Report file per store-day (pending_reports `ops_report`, bucket `reports` for source manual), parsed with the app's own `parseOpsSalesData`/`parseOpsData`/`parseCtrlData`. Newest-uploaded wins, the same rule email-parse follows. The settled TABLES are separately checked against those files with `export-verify.js`'s `diffExportAgainstStored` (reused, not rewritten).
- Match rule: dollars within $1, guest count exact, OEPE within 1 second. LY fields never compared.
- Window: last 35 CLOSED business days; the 4am-Central cutover is computed in America/Chicago (the runner is UTC, `utils/date.js`'s `businessDate` would cut at 4am UTC).
- Independence (decision 2): each comparison stores the app's source. Source in {opsSalesRows, ctrlRows, opsRows}, or a DAR day the loader already reconciled to ops_sales_daily (`row.reconciled.src`), is "not independent" and is never counted as a clean pass.
- Accepted differences (decision 4): 5985 Nov 11-13, 44689 Nov 16, 37566 2025-12-05 (the 2025 DAR glitch day; outside today's window). Counted on their own line, never alert.
- Comment policy: only when a store-day newly differs or an old difference clears. First run = per-metric counts + the 20 largest + a collapsed full list; the full CSV/JSON is the `drift-report` workflow artifact. A value change on a still-differing store-day only updates the baseline.

## OEPE basis (decision 3, open item) - CONFIRMED
`parseOpsData` reads the report column "OEPE W/O Parked" into `ops_rows.oepe`, and "DT Parked %" into `ops_rows.park`. Measured: store 5183, 2026-12-09: `ops_rows.oepe` = 194, MCP `oepe_no_park` = 193.9973, MCP with-park `oepe` = 210.6165, `park` 0.1216. 932 of 933 independent store-days in the window agree within 1 s, so the basis is the no-parked one.

## Measured 2026-12-16 (dry run, service-role key, read-only; window 2026-11-11..2026-12-15, 16 export files)
| Metric | compared | clean pass | not independent | differ | blank | accepted |
|---|---:|---:|---:|---:|---:|---:|
| Product Net Sales | 940 | 856 | 2 | 78 | 0 | 4 |
| All Net Sales | 940 | 897 | 11 | 28 | 0 | 4 |
| Guest count | 940 | 928 | 2 | 6 | 0 | 4 |
| OEPE w/o Parked | 936 | 932 | 0 | 1 | 0 | 3 |
| Cash over/short | 965 | 0 | 961 | 0 | 0 | 4 |
Settled tables vs newest export: ops_sales_daily 960/960, ops_rows 940/940, ctrl_rows 965/965 match (no repair drift).
- Product Net Sales: 78 store-days, all the DAR rollup (`qsrActSummaryRows.sales`), $1.19 to $23.17, median $2.04. Small, spread over the whole window; the $1 rule is tight against DAR rounding.
- All Net Sales: 27 of the 28 are 2026-11-17, app source `opsCashRows.netSalesAmt` (the QSRSoft cash-sheet API pull's pause-transition PARTIAL day, e.g. 44689 $197.83 vs report $4,716.32). `cashSalesBase` still ranks `opsCashRows` first, so cash O/S % denominators for Nov 17 are wrong. Chain fix is a separate Tier-B item (this card forbids chain changes). The 28th is one `cashRows.allNetSales` day.
- Guest count: 6, all off by 1-2 (44689 etc.), DAR rollup vs report STW GC.
- OEPE: 1 real miss, 5183 on 2026-12-09, app 353 s (emailed Daily Glimpse) vs report 194 s.
- Cash over/short: 961 of 965 read back from ctrl_rows by the app (settled-first ruling), so none is an independent check.
