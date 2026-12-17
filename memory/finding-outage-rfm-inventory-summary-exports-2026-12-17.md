---
name: finding-outage-rfm-inventory-summary-exports-2026-12-17
description: "Card req-1797520000011: three more manual exports replacing retired QSRSoft login pulls. Reported Product Outage and RFM Price Comparison write the SAME tables the pulls did (no new tables); Inventory Summary and Usage is already covered by the open manual-write PR, not built here. Records the table choices, parsing rules, what was loaded and the gaps"
metadata:
  node_type: memory
  type: finding
---

# Outage, RFM price book, Inventory Summary exports (2026-12-17)

Stacked on the month-end detail change (`finding-manual-inventory-detail-2026-12-17.md`): same per-handler `write` hook and `--types=` flag in
`scripts/qsrsoft-email-parse.mjs`. No owner values are recorded here or in the tests (synthetic fixtures). The owner's words on the rest of the retired list:
the remainder (menu items, recipe/cost, item activity, Storewide Controls, store settings) "are not easily exportable, we got the data from carefully
constructed api calls previously". **Nothing was built or restored for those; they stay a known gap, handled with the owner separately.**

## 1. Inventory Summary and Usage: not rebuilt
The existing parser did NOT fill the table completely on main: for the real 7-column-block layout it returned `loc = null` (the filename regex needs a `-` after
the store digits, the export uses `_`) and `cost = 0` on every row (Cost is the text `$9.93`; `parseFloat` gives NaN, then `||0`). Measured on the real file: 276 rows,
0 with a loc, 0 with a cost. The open draft PR #2562 ("manual Inventory Summary and Usage upload saves to qsr_inventory_summary") fixes exactly that (title-cell loc and window, `$` costs,
case-to-each scaling, a HANDLER `'inventory'`, newest-window-wins). So nothing new is built for it here. What was missing was only the watcher/server routing:
`ingest-report`'s `detectReportType` returned `unknown` for the name, so a watched-folder drop was never queued. This PR adds that one rule (`inventory summary` + `usage` -> `inventory`).
It does nothing until #2562 merges (the cron ignores a type with no handler). The sample was NOT loaded into `qsr_inventory_summary`: that needs #2562's writer.

## 2. Reported Product Outage -> `qsr_product_outage` (existing table)
Same row, same key (`loc, dt, item, outage_ts`) as the retired pull; no new table, loaders and the Pricing Engine unchanged. Added `source text default 'auto'` (existing rows 'auto', manual rows 'manual').
- `dt` = calendar date of the outage timestamp (measured on all 43,680 existing rows: dt == date(outage_ts), including early-hour rows). Timestamps stay naive (poll time, per the schema header).
- Loc is unpadded in the file; padded to 7. A blank Restored = still out (NULL). Exact duplicate keys collapse.
- Upsert, so a re-upload never duplicates and a later file that carries the restore time closes an earlier open row. A stale file (still open) never re-opens a restored row.
- Known gap: 1,714 rows the old pull left open at Nov 14-16 stay open forever (no export covers them); the Pricing Engine's lost-sales estimate should keep treating an open row older than the data window with care.

## 3. RFM Price Comparison -> `qsr_menu_price_comparison` (existing table)
Wide export (store number heads each 3-column block; Menu Price / Delivery Price / Delivery Premium) unpivoted by column position to `(loc, dt = filename snapshot date, item, descr, price, price_delivery)`.
- A blank block = item not on that store's menu: no row. The premium column is NOT stored (derived at read; the table's own header says why); it is used only to reconcile: 0 mismatches over all parsed cells.
- Honest gaps: the export has no eat-in / take-out price or family group. Those columns are omitted from the payload, so a row the old pull already wrote keeps them and a new row has NULL (the Pricing Engine tab shows a dash). Not filled with the in-store price even though they matched on every row measured before (owner's standing instruction is to persist all three, which needs a source that has them).
- A snapshot replaces its store-date as a set (prunes only 'manual' rows the file no longer carries, never an 'auto' row). Price-book consumers keep ignoring `family_group = 'Non-product'` and `price <= 0` (about 2,760 of the 19,211 parsed rows carry no usable premium; same sanitation the Pricing Engine already applies).
- The sheet is exactly 1,000 rows (A1:CD1000), ending at an ordinary item. If QSRSoft truncates the export at 1,000 rows, a few items are missing; ask the owner once whether the export has a row cap.

## Wiring
HANDLERS `product-outage-manual`, `rfm-price-manual`; `ingest-report` routes `product outage`, `rfm price comparison`; Data Manager `detectType` + generic upload; the Mac watcher filter needs `product outage` and `rfm price comparison` (and, for #2562, `inventory summary`) added next to the others from the previous change, then reload the launchd agent. `ingest-report` needs a redeploy.

## Verified live (2026-12-17, through storage + pending_reports + the parse script, service role readback)
- Outage: 2,807 data rows parsed (27 stores), 2,807 rows with source 'manual' in `qsr_product_outage` (43,680 -> 46,487 total, 1,016 of the new ones still open); re-run identical.
- Price book: 19,211 rows (27 stores) for the snapshot date; total 1,130,703 -> 1,149,914; re-run identical.
- No DDL beyond the `source` column. No new tables, so no new RLS surface (existing tenant + loc-scope policies apply unchanged).
- Eager gzip: 848.60 KB (previous change) -> 848.66 KB (budget 850).

## Cadence for the owner
Outage: all stores in one file, weekly (or daily when chasing a cluster); a wider range is safe, overlap just upserts. RFM Price Comparison: one all-stores file on any day the price book changes, and at least monthly; the date in the filename is the snapshot.
