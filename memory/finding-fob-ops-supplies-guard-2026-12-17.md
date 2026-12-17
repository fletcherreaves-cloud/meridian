# FOB upload vs Purchase Ledger: who owns fob_rows.ops_supplies (2026-12-17, v6.194)

## Hazard
`fob_rows.ops_supplies` is fed by the Purchase Ledger pipeline (`HANDLERS['purchase-ledger']` in
`scripts/qsrsoft-email-parse.mjs` -> `parsePurchaseLedger` -> `mapPurchaseLedgerManual`, a field-level upsert on
`loc,date`; cumulative month-to-date dollars stamped with the period end date). The FOB Excel upload also wrote the
column, as 0, on its own snapshot dates. A FOB upload landing after a ledger on the same (loc, date) would overwrite
the real dollars. `_districtWideZeroGap` (fob-reference.js) hides an all-zero date from grading, but would not catch a
partial-day collision.

## Writers of fob_rows.ops_supplies (grep of src, scripts, supabase/functions)
1. `saveFobRows` in `src/lib/supabase.js` (FOB workbook, called from App.js `handleFiles`; the parser is
   `parseFOBData` in `src/parsers/index.js`, which maps the "Ops Supplies" column with `|| 0`). Removed by this change.
2. `mapPurchaseLedgerManual` in `scripts/qsrsoft-email-parse.mjs` (ledger). Untouched; the only remaining writer.
Edge functions and the other pull scripts never write fob_rows. Reads: `loadFobRows`, `fob-reference.js`.

## Measurement (read-only, service role, live fob_rows, 1,508 rows)
- Rows with ops_supplies > 0: 55, all with updated_at on 2026-12-17 (ledger writes). By date: the first period end
  (27 of 27), the second period end (27 of 27), and one store on a non-period-end date (the one that survived a
  FOB upload because the ledger landed after it).
- Every other date, including the snapshot dates the FOB upload wrote, is 0 for every row. No FOB-upload row in
  live history carries a nonzero value, so the workbook never provides real ops supplies data.
- Null: none.

## Fix
`saveFobRows` omits `ops_supplies` from its payload. PostgREST upserts set only the columns present, so an existing
ledger value is preserved and a new FOB-only row gets the column default (null) rather than a fake zero. Parser and
in-session `ds.fobRows` are unchanged. No rows deleted or rewritten, no DDL.

## Was a ledger value lost?
Compared the Purchase Ledger files on file in pending_reports (27 per period; period ends 2026-11-30 and 2026-12-15)
with fob_rows: both period-end dates are 27 of 27 nonzero. No ledger value is currently lost. The remaining
exposure was the one off-period-end ledger row, now safe. Existing zeros (snapshot dates) are harmless and a ledger
re-parse restores any value if one is ever found missing.

## Test
`src/__tests__/dispatch-fob-ops-supplies-guard-2026-12-17.test.js` runs the real `saveFobRows` against an in-memory
fake with upsert-merge semantics: a FOB row after a ledger value leaves it unchanged (fails when the omission is
reverted).
