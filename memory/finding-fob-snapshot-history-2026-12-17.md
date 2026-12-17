# FOB snapshot history and the count-based lookup (2026-12-17)

Owner ask: save the Operations Report food cost (FOB) portion so it is searchable by day, return the result that matches the day or the closest one when a report was not uploaded in time, and pick it by the report's date range. FOB differs from the rest of the data because it only settles at an inventory count.

## What was measured (credential: service-role key, read-only REST, 2026-12-17)

- **Write paths.** Only one path writes FOB sheet rows to `fob_rows`: the Data Manager / background upload (`pipeline.js` parseFOBData -> `App.js` `_freshFobRows` -> `saveFobRows`). The emailed Operations Report handler (`scripts/qsrsoft-email-parse.mjs`, `OPS_REPORT_SIDE_WRITES`) writes `ops_rows`, `ctrl_rows`, `ops_sales_daily` and NOT the FOB sheet. The brief's assumption that the email handler feeds `fob_rows` is wrong. Not added here: the script re-processes a rolling window of old emails every run, and the parser stamps in-progress rows with "today", so an email path would restamp old reports. Needs its own design (stamp from the email's `uploaded_at`).
- **How `date` is set.** The FOB sheet's Month column is capped at today (`_endOfMonth`), so an in-progress month's row is stamped the UPLOAD day; a closed month is stamped its last day; pre-2026-12 rows were stamped the 1st of the month they describe. The picked report range (`_fromDate/_toDate`) is not used for the stamp.
- **The Dec 15 "all-NULL" rows are not a broken FOB save.** Every one of the 27 has `ops_supplies` set (e.g. 1346.116) and every FOB field NULL: they are Purchase Ledger rows (`'purchase-ledger'` handler upserts `{loc,date,ops_supplies}`). They also bump `updated_at` on rows that already hold a real FOB report, so `updated_at` cannot date a FOB upload. Fix: ledger-only/blank rows are no longer treated as snapshots anywhere FOB is read, and a genuinely blank FOB store line is never written (parser skips it, `saveFobRows` refuses it). Previously the parser coerced blanks to literal zeros.
- **fob_rows snapshot dates since Nov 1:** 2026-11-01 (legacy monthly), 11-30, 12-04, 12-15 (ledger only), 12-16, 12-17; 27 stores each.
- **Count detection, measured two ways.**
  - Operations-Report snapshots (`fob_rows`), only one usable pair exists (Dec 16 -> Dec 17 uploads). 13 of 27 stores moved stat variance dollars by more than $25 (stat% x sales). Of the 20 stores with a configured weekly count day: Monday and Tuesday stores 5 of 5 moved (their count day falls in the gap), Friday and Saturday stores 0 of 3 moved, Wednesday 1 of 2, Thursday 4 of 9 (small samples, Thursday is inconsistent). Between Dec 4 and Dec 16 all 27 moved. Consistent with weekly counts posting with about a one-upload lag, but ONE pair is not a reliability figure.
  - `qsr_fob` daily history (FOB Contributors/automated pull, 8,340 consecutive same-month store-days Jan-Nov 2026, ground truth `inv_count_sessions`): stat variance dollars were flat between counts, but only 93 store-days moved at all. 52 on day 2 of a month (prior month's close posting), 37 on 2026-11-17 and 11-30 (source switches in that table), 2 genuinely mid-month. Weekly sessions (153) produced a change on 4 of them; spot checks 17 of 739 same-day. **In that table stat variance is a month-close figure; weekly counts do not move it.**
  - **What this means (stop-and-tell item):** the "count" the owner means (weekly count moving stat variance) is visible in the Operations Report FOB sheet in December, but NOT in the older qsr_fob history, and I cannot say yet how reliably a posting is detected because the report snapshots only just started accumulating. The implemented rule is correct if the December behavior is the steady state; if stat variance really only settles at month close, the rule degrades safely to "closest report on file" with a "count not posted yet" note. It never invents a count (the weekly count weekday only CONFIRMS a detected change). Re-measure after about 4 weeks of daily snapshots: detected postings vs `inv_count_sessions` Weekly dates.

## The rule (`src/engine/fob-snapshots.js`, `selectFobSnapshot`)

1. A snapshot's as-of (through) date: stored `as_of_date`, else 1st-stamped -> month end, last-day-stamped -> itself, else stamp - 1.
2. Window not inside one calendar month starting on the 1st -> no answer (callers keep their own path).
3. Full month -> the snapshot whose as-of is the month end (`month-close`).
4. Otherwise among that month's snapshots with as-of >= window end, walk forward; the first whose stat variance dollars differ from the previous one by more than max($10, 1bp of sales) is the post-count snapshot (`post-count`). Rows with no sales compare on the raw percent.
5. None shows a count -> the closest snapshot at/after the window end (`closest`, `countPosted:false`, note "count not posted yet", shown on Targets vs Actual's Monthly tab).
6. Nothing within 10 days past the window end -> null.

Replaces the interim "latest report within E..E+2" rule (PR #2552), which would have missed a count posting three or more days later and cannot say when it is guessing. Verified against the owner-reported case (store with stat 0.51% on the Dec 16 upload, 1.17% on Dec 17, window Dec 1-14): returns the Dec 17 report. Ledger `$` (`opsSupplies`) keeps its own closest-coverage rule.

## Schema (not applied; owner runs it)

`supabase/schema-fob-snapshot-history.sql`: adds `as_of_date`, `report_from`, `report_to`, `source`, `uploaded_at` to `fob_rows` plus an index, and backfills FOB-bearing rows only. Key stays `(loc,date)`: a same-day re-upload replaces, an upload on another day never does. `saveFobRows` retries without the new columns if they do not exist yet.

## Readers (see PR body for the full list with reasons)

Changed: `fob-reference.js` (Targets vs Actual, FOB Reference table), `trend-report.js` (Performance Trends email summary), `at-a-glance.js` (`fobRecent`), `features/morning-brief.js`. Left alone, with reasons, in the PR.

## Limits

- Snapshots only exist for days someone uploaded. Gaps are filled by "closest", labeled.
- Same-day re-uploads overwrite; the first upload of that day is not kept.
- `report_from/report_to` are null for anything saved before this change.

## Applied live (2026-12-17, coordinator)
`supabase/schema-fob-snapshot-history.sql` ran through the Management API. Verified after: 1,508 of 1,535 `fob_rows` carry an `as_of_date`;
0 rows with FOB data are left NULL; the 27 left NULL are the 2026-12-15 Purchase-Ledger-only rows (by design). Recent stamps:
2026-12-04 -> 12-03, 12-16 -> 12-15, 12-17 -> 12-16, 11-30 -> 11-30, 11-01 -> 11-16 (mid-month upload), 06-01 -> 06-30.
2026-07-01 rows resolved to 07-12 (14 stores) and 07-17 (13): they were saved mid-July, so a full-July window now finds no
month-close Operations Report row and falls through to the caller's own path (qsr_fob) instead of reading a mid-month snapshot as July's close.
