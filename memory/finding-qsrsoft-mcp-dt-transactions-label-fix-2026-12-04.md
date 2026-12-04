# QSRSoft Native MCP Server: `dt_transactions` label fix + 642-row backfill (2026-12-04)

## What was wrong

`scripts/qsrsoft-mcp-pull.mjs`'s `TIME_SLICE_FIELDS` mapped `dt_transactions` (API field
`dtTransactions`) to the CSV column label `'DT GC'` (singular). That label never appears in a
real `post_queryReport` response — `parseReportCsv`'s header lookup is a strict label match
(`labelToCol = new Map(fieldSpecs.map(([col, , label]) => [label, col]))`), so a column whose
label never matches silently resolves every row's value to `null` forever. No error, no warning
— `qsr_mcp_time_slice_summary.dt_transactions` was `NULL` on **100% of rows (642/642, zero
exceptions)** from the table's first pull through 2026-12-04, confirmed by direct count
(`dt_transactions=not.is.null` → `content-range: */0` before the fix).

The wrong label was a documentation-vs-reality mismatch, not a typo: `post_getReportDetail`'s
`availableColumns` describes `dtTransactions` as `"DT GCs - Drive Thru Guest Count"` (plural,
"DT GCs") — but the server's own duplicate-label disambiguation (two different API fields,
`totalDriveThruTransactions` and `dtTransactions`, both documented as "DT GCs") means the
*actual* CSV header the server renders for `dtTransactions`, when it sits in the same row-group
as `dtAllNetSales`/`dtAvgCheck` ("DT Where Ordered Sales"/"DT Where Ordered Avg Chk"), is **"DT
Where Ordered GCs"** — neither the singular "DT GC" the original script guessed, nor the plain
"DT GCs" `availableColumns` itself documents. The original code comment even called out the
"DT GCs vs DT GC" distinction as a known trap — the distinction was real, but the guessed real
label for the second one was itself wrong, and nothing caught it because the matching failure
mode is silent (a missing column just resolves to `null`, which looks like legitimately absent
data, not a bug).

## How it was caught

Not reasoned about — measured. This session connected QSRSoft's Native MCP Server as a first-
class claude.ai custom connector (owner completed OAuth sign-in 2026-12-04, after some
browser/desktop-app handoff friction unrelated to this finding) and, once live, ran a sanity
check: a real `post_queryReport` call for store 3708 / 2026-12-03 (Time Slice Summary) compared
field-by-field against the corresponding `qsr_mcp_time_slice_summary` row. Every field matched
exactly except one: the live response's `DT Where Ordered GCs` (772) had no counterpart —
`dt_transactions` was `NULL`. Checked the whole table before concluding anything: `0 of 642`
rows had it populated. `qsr_mcp_service_time_stats` was cross-checked the same way and matched
the live server on **every field, no discrepancies** — this is a Time Slice Summary-only bug.

## The fix

- `scripts/qsrsoft-mcp-pull.mjs`: `TIME_SLICE_FIELDS`' `dt_transactions` entry now reads
  `['dt_transactions', 'dtTransactions', 'DT Where Ordered GCs']` — the label copied verbatim
  from a live query, not re-derived from `availableColumns` text. Code comment rewritten to
  record the real observed label and warn against trusting `availableColumns` text alone for
  this field again.
- `src/__tests__/qsrsoft-mcp-pull.test.js`: the one test built on the wrong guess
  (`'correctly distinguishes near-identical labels "DT GCs" vs "DT GC"'`, using a *fabricated*
  CSV fixture with a header that never occurs in reality) replaced with a real capture: a live
  `post_queryReport` call issued with no `dateAggregation` override (matching the script's own
  request shape exactly — the earlier `dateAggregation:'daily'` sanity-check call includes a
  `Date` column the production script's default `'total'` aggregation never requests, so that
  text wouldn't have matched `parseReportCsv`'s `/^Loc,/` header-detection regex). Confirmed:
  `DT Where Ordered GCs = 772` (dtTransactions) vs `DT GCs = 962` (totalDriveThruTransactions)
  for the same store/day — two real, different fields, now both parsed under their real labels.

## Backfill

All 642 existing rows (27 stores × 24 dates, 2026-11-10 through 2026-12-03 — store 44689 only
has 20 of those days, opened partway through the window; confirmed its 4 zero-value days,
2026-11-16 through 2026-11-19, are real zeros from the live server, not missed rows) were
backfilled directly against production Supabase: pulled the real `dtTransactions` value for
every (store, date) pair in one `post_queryReport` call (`dateAggregation:'daily'`,
`locationAggregation:'byLocation'`, the full date range, `fields:'dtTransactions'` only), then
applied as 642 individual `PATCH` requests (`dt_transactions` column only, filtered by exact
`loc`+`dt` — a plain `UPDATE`, not an upsert, so there was no risk of a Postgres
`ON-CONFLICT`-insert-path NOT NULL violation touching unrelated columns) via the service-role
key. Verified after:
- `dt_transactions=not.is.null` count: **642/642**.
- Spot check store 3708 / 2026-12-03: `dt_transactions: 772` (matches the live query exactly).
- Spot check store 44689 / 2026-11-16: `dt_transactions: 0` (confirmed a real zero, not a parse
  failure masquerading as zero).
- Spot check store 3708 / 2026-11-10 (an untouched-by-sanity-check row): every other column
  (`stw_gc`, `all_net_sales`, `total_dt_transactions`, etc.) read back unchanged from before the
  backfill — the targeted `PATCH` didn't disturb anything else in the row.

Nothing in the app currently reads `qsr_mcp_time_slice_summary` yet (per CLAUDE.md — this table
is additive, not wired into any panel), so this fix has no user-visible effect today; it
matters the moment anything does start reading `dt_transactions` from this table, and for the
table's own correctness as a data asset regardless.

## Verification performed

Full suite (984 files / 8973 tests) green, production build clean (748.43 KB eager / 850 KB
budget). The fixed label was independently re-confirmed with a second live MCP call, issued in
the exact request shape the production script uses, before editing the test file — not assumed
from the first sanity-check call alone.
