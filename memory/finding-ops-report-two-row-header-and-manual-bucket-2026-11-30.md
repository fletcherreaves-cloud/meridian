---
name: finding-ops-report-two-row-header-and-manual-bucket-2026-11-30
description: "Owner (2026-11-30, driving to Ada): 'let me know when I can upload a current operations report month to date for November listed by date to see if you can actually parse it.' Investigating that unblocked a real, already-stuck backlog of 11 Operations Report uploads (back to 2026-07-02) and surfaced two independent, stacked bugs: a missing HANDLERS entry, and a silent storage-bucket mismatch that also affected other manual-upload report types."
metadata:
  type: finding
---

# Operations Report pipeline: missing handler + manual-upload bucket mismatch + a real header-parsing bug (2026-11-30)

## Why this started

Owner asked (traveling) when he could upload a current Operations Report to test parsing.
Before answering, checked `pending_reports` for `report_type='ops_report'` and found **11 real
files already stuck there, unprocessed, back to 2026-07-02** — he'd already been uploading these
via the in-app Data Manager for months; nothing had ever parsed one. Three separate problems
were found and fixed, in the order they were uncovered:

## 1. `qsrsoft-email-parse.mjs`'s `HANDLERS` had no `'ops_report'` entry

`ingest-report`'s `detectReportType()` already classified these correctly (`if
(fn.includes('operations report')) return 'ops_report';` — pre-existing, not new). But the main
loop's `if (!h) continue;` silently skipped every row with that `report_type`, forever, with no
error anywhere. Fixed by registering `'ops_report': { table: 'ops_rows', parse: ... , map:
mapOpsRows }` plus a special-case second write to `ctrl_rows` (same file's Controls sheet),
mirroring the existing `labor-exceptions` → `labor_exceptions_detail_daily` secondary-write
pattern — one download, two tables.

## 2. A real, pre-existing data-correctness bug in `parseOpsData`/`parseCtrlData`

Testing the existing parsers against the real downloaded file (not assumed — the actual
*"Operations Report 2026-11-25 to 2026-11-28.xlsx"*) showed `parseOpsData` returning
**oepe/park/kvst/kvsu/r2p = 0 for every one of 108 real rows**, and `parseCtrlData` returning 0
for every *split* sub-column (cashOS*/tRed*/posOver*/promo*/disc*/cashRef*/cashlessRef*/
empMeal/mgrMeal) while fields that happen to equal their own group label (drawerOpens, tpph,
spph, avgRate, crewHrs, actHrs, depositAmt, actVsNeed) read correctly — a silent **partial**
zero, not an obvious all-or-nothing break.

**Root cause:** QSRSoft's Operations Report "Service"/"Controls" sheets use a genuine two-row
header — row 0 carries sparse GROUP labels ("Drive Thru", "T-Red Before", each spanning several
blank sub-columns), row 1 carries the actual field names ("OEPE W/O Parked", "T-Red Before
Pct"). `autoHdrRow` finds row 0 (it's the row containing "Loc"), so `parseOpsData`/
`parseCtrlData`'s `fc()`/`findCol()` lookups ran against the sparse group-label row and
returned `-1` → `0` for every field whose real name wasn't *also* the group label.

**This is not new-pipeline-only** — `parseOpsData`/`parseCtrlData` are the SAME functions
`saveOpsRows`/`saveCtrlRows` (client-side, Data Manager drag-drop) call. The in-app manual
upload path has been silently writing zeros (Service) and half-zeros (Controls) for this report
type for as long as QSRSoft has shipped this two-row format — this fix corrects both paths at
once, since both call through the same parser functions.

**Fix:** `mergeSubHeaderRow(raw, hi)` (`src/parsers/index.js`, right after `autoHdrRow`) —
builds an effective header by merging the group-label row with the row below it, preferring the
more specific sub-header name and falling back to the group label only where the sub-header
cell is blank. Detects whether to merge at all by checking whether the row below the header
looks like a sub-header (its loc-column cell isn't a valid store number) rather than real data —
so the legacy single-row-header `OpsData`/`ControlsData` sheets (where the row below the header
IS the first real data row) are untouched; confirmed via the test file's own legacy-format
cases. Wired into both `parseOpsData` and `parseCtrlData` only (not the shared `autoHdrRow`
used by a dozen other parsers) — minimal blast radius.

**Verified against the real file**, not assumed: before the fix, oepe/park/kvst/kvsu/r2p were
all 0 and most Controls split fields were 0; after, every value matches the raw cell exactly
(e.g. store 3708, 2026-11-25: oepe=145, park=0.1821, kvst=54, kvsu=0.5, r2p=158; cashOSAmt=0.81,
tRedBCnt=297, tRedBPct=0.0614 — all read directly off the sheet's own row).

## 3. The storage-bucket mismatch — and it's bigger than ops_report alone

Downloading the real stuck file from `qsr-reports` (the bucket `ingest-report`/
`qsrsoft-email-parse.mjs` normally use) 404'd. The file was actually in a bucket literally named
**`'reports'`**, written by `uploadReportFile()` (`src/lib/supabase.js`) — the in-app Data
Manager drag-drop path, distinct from `ingest-report`'s Gmail-poller/local-watcher path.
`qsrsoft-email-parse.mjs` had a single hardcoded `const BUCKET = 'qsr-reports'`, used
unconditionally for every download.

**Measured scope: this isn't ops_report-specific.** Querying `pending_reports` by `source`
showed **every** `source:'manual'` row across **cash-sheet (3), daily-glimpse (3), labor (5),
sales-ledger (3), ops_report (11)** — 25 files total, back to 2026-07-03 — sat unprocessed for
the identical reason: `source==='manual'` rows' `storage_path` always starts `manual/...` and
always lives in `'reports'`, never `'qsr-reports'` (confirmed: 0 mismatches either direction
across all 1000 sampled `pending_reports` rows). None of these were caught before because the
download failure is swallowed by the per-row `try/catch` and logged as an ordinary download
error — a `--debug`-only, easy-to-miss signal, not a failed run.

**Fix:** `bucketFor(p) = p.source === 'manual' ? 'reports' : 'qsr-reports'`, applied at the one
download call site. Selected `source` (not `report_type` or a filename pattern) as the signal
because it's the field `ingest-report` already sets deliberately per-caller (`'manual'` from
`uploadReportFile`, `'email'`/`'local-watcher'`/`'local-watcher-smoketest'` otherwise) and it
matched the bucket 100% of the time in the sample — it's the field actually encoding which
upload path a row came from, not a derived guess.

## What this unblocks, once the backfill clears it

Running `qsrsoft-email-parse.mjs` with a wide `--days` window (to reach back past the normal
4-day rolling cutoff) against this fix clears the entire 25-file manual-upload backlog in one
pass — not just `ops_report`. Every file is a real report the owner already uploaded; nothing
new needs supplying. Per CLAUDE.md's standing backfill-authorization rule, this was run as part
of landing the fix rather than filed as a follow-up.

## Guard reused, not reinvented

`opsReportIsDaily(wb)` (already existed, already used by the client upload path) is reused
as-is in the new server-side handler — refuses a period-summary export (no Business Date
column) the same way, rather than writing a second guard.

## Tests

- `src/__tests__/dispatch-ops-ctrl-two-row-header-2026-11-30.test.js` — `mergeSubHeaderRow`'s
  effect on `parseOpsData`/`parseCtrlData` via real-shaped two-row-header fixtures (group row +
  sub-header row + real data row), plus two legacy-single-row-header cases proving no
  regression (the row below the header is real data there, never merged).
- `src/__tests__/dispatch-ops-report-manual-bucket-2026-11-30.test.js` — `HANDLERS['ops_report']`
  registration, `mapOpsRows`/`mapCtrlRows` field-for-field against the real `ops_rows`/
  `ctrl_rows` schema columns, and `bucketFor()`'s manual-vs-everything-else routing.

## Verification run

`npm run build` clean, 724.27 KB / 850 KB eager payload (headroom 125.73 KB — the parser fix
lives in `src/parsers/index.js`, already outside the eager chunk, and the new script-side
mapper code lives in `scripts/`, never bundled). Full suite: 949 files / 8655 tests passing.
Real end-to-end dry run against the actual downloaded backlog file (not a fixture) confirmed
correct bucket selection and correct field values before the real backfill write. See the
commit body for the backfill run's own row counts.
