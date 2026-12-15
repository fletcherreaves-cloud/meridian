# ops_sales_daily: the Operations Report SALES sheet, stored and used (2026-12-15, v6.161)

Owner: "lots of great data there to be saved and used." Built on #2463's measurement that the Sales sheet is ingested nowhere.

## What exists today (measured, service-role reads, narrow)
- `ops_rows` = Service sheet only; `ctrl_rows` = Controls; `fob_rows` = FOB. The Sales sheet only reached `parseLaborData` -> in-memory `laborRows`, manual upload only (`labor_rows`: 70 rows since Nov 1). And `parseLaborData` reads one header row, so on the real TWO-row-header Sales sheet (group labels on row 1, field names on row 2) its named columns resolved to -1 and read 0.
- Sheet shape: `Loc | Date | All Net Sales LY/All Net Sales/+-/+-% | Product Sales/LY/+-/+-% | STW GC/LY/+-/+-% | Average Check/LY/... ` then per channel (Breakfast, DT, McDelivery, Eat in, Kiosk, In-Store, FC, MOP, Takeout) sales, LY, GC, GC LY, +/- and avg check; 107 columns; last row "Total". A CLOSED store's Loc cell is "18213 (Closed) (18213)" (every other Operations Report parser skips it -- ops_rows/ctrl_rows have no 18213 rows for that reason; not changed here).

## Design: new table `ops_sales_daily`, not more columns on labor_rows
labor_rows is id-keyed, `report_date`, the manual Labor Analysis stream (`laborRows` is in MANUAL_FED_SOURCES, 9 readers incl. the Labor panel loaders, the `ratchet-raw-metric-rows` ceiling and the `_salesLedgerSupplement` filter). The Sales sheet has no labor fields, arrives by email, and carries the report's own LY columns. Extending labor_rows would put an email-fed stream in a manual-classified, id-keyed table and widen every reader. New table, same sibling naming as sales_ledger_daily; PK `(tenant_id, loc, date)`, tenant read + authenticated tenant write (manual upload writes from the client, like ctrl_rows) + the restrictive `my_locs()` loc-scope policy. DDL: `supabase/schema-ops-sales-daily.sql` (NOT run; owner runs it). Registered: `stream-freshness` STREAMS (`opsSales`, notify-muted until landing history), `scheduled-pull-registry`. No workflow touched (the existing qsrsoft-email-parse job), so sync-failure-watch is unchanged. Loader emits: `opsSalesRows` hand-listed in metric-chains.test.js (its loader maps through `src/lib/ops-sales-map.js`, invisible to gen-loader-emits' body scan -- a regen drops the hand entry; the test then simply skips that source).

## Which source leads: ops_sales_daily or the ledger?
Both matched the report on every store-day measured (ledger 1,201/1,201; ops_sales_daily is the report itself). ops_sales_daily leads **inside the reconcile** because it carries Product Sales (exact) and the ledger does not (estimate). In the **metric chains** it sits right behind the DAR (qsrActSummaryRows), ahead of LifeLenz/Glimpse/manual: it fills days the DAR lacks and outranks LifeLenz (zero-filled hours; +1.9% GC). It does not lead the DAR: the DAR is within 0.19% on 99% of store-days and exact on GC, and its outliers are already snapped to this table by the reconcile; making a manually-uploaded stream lead every tile would be a bigger reversal of auto-first than the evidence needs. That placement is a per-metric settled-first-style exception for `sales`/`gc`, documented in metric-source.js. Owner can promote it to lead if he wants every tile to equal the report to the cent.

## Backfill and coverage (measured)
Command (dry-run default; service role from env; prints no secrets):
`node scripts/backfill-ops-sales-daily.mjs` (dry run) -> `node scripts/backfill-ops-sales-daily.mjs --apply`; optional `--dir=<folder of exports>` and `--since=YYYY-MM-DD`.
Dry-run, today: 16 workbooks read (15 daily, 1 unreadable-sheet June file), 4 missing from storage, **1,203 unique store-days, 28 stores, 2026-11-01..12-14 (44 days)**. Against the owner's own report exports: every one of the 1,183 sales-bearing store-days is covered, 0 value mismatches (product sales, net sales, GC).
The handler only re-processes `pending_reports` from the last `--days` (default 4), so the stored Nov/Dec workbooks need the backfill script; daily uploads flow in by themselves afterwards.

## What the owner must re-upload (real gaps)
1. **January 1 - October 31, 2026**: the Operations Reports he holds for those months (Jan..Oct, 10 monthly files) are PERIOD-SUMMARY exports (one row per store, no Date column); the parser correctly refuses them. Re-export each month with the per-day (Business Date) option -- the way he already did November and December -- and upload them. Each daily file also fills Service/Controls/FOB history (ops_rows/ctrl_rows/fob_rows), which is the other half of the same workbook.
2. **June 2026** is stored once as a daily workbook, but its sheets read as empty to the app's spreadsheet library (a different exporter layout), so re-export June as well. Three other stored June/July uploads (Jun 1-30 twice, Jun 1-Jul 11, Jul 1-15) have a database row but NO file in storage: re-upload.
3. **Nothing needed for Nov 1 - Dec 14**, including the closed store (old Lindsay 18213, Nov 1-10): already stored.
(Anything earlier than January 2026: not needed unless he wants it.)

## After DDL / deploy
Run the DDL, run the backfill dry-run then `--apply`, then spot-check: `ops_sales_daily` count for Nov = 28 stores' days, and Trends Nov Sales/GC unchanged-or-closer. Real tail days still use the DAR/LifeLenz tiers; the reconcile now snaps >2% GC outliers to the exact row.
