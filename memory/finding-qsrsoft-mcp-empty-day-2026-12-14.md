---
name: finding-qsrsoft-mcp-empty-day-2026-12-14
description: scripts/qsrsoft-mcp-pull.mjs silently upserted a not-ready-yet MyQSRSoft report day as 25 all-zero placeholder rows (2 stores missing outright) instead of leaving it unwritten for a later retry. Fixed with an empty-row skip, a wider trailing window so an initially-unavailable day self-heals, and a staleness alert; Dec 14 backfilled and verified row-by-row.
metadata:
  type: finding
---

# QSRSoft MCP speed-of-service pull — empty-day trap (2026-12-15)

## What was found

An automated production check on 2026-12-15 flagged that the run at 08:11 UTC that day correctly
refilled Dec 12–13 for all 27 stores but wrote Dec 14 as 25 all-zero placeholder rows (zero
drive-thru cars, no OEPE) with 2 stores (43701, 44689) missing from both tables entirely.

Re-measured live before touching anything (CLAUDE.md's "measure it, don't reason about it"
standing rule):

```sql
select dt, count(*) n, count(*) filter (where total_dt_transactions is null or total_dt_transactions=0) zero_dt
from qsr_mcp_time_slice_summary where dt >= '2026-12-10' group by dt order by dt;
```

```
2026-12-10  27  0
2026-12-11  27  0
2026-12-12  27  0
2026-12-13  27  0
2026-12-14  25  25        <- confirmed
```

43701 and 44689 confirmed missing outright from the Dec 14 rows.

## Root cause

`post_queryReport` can return a real HTTP 200 + a well-formed CSV row for a store/day whose
report simply isn't ready yet on MyQSRSoft's side — every numeric field zero/null, not an error,
not a missing row. The pull script upserted whatever it got, with no check that the row actually
carried real data. Once written, that placeholder never got corrected: `DAYS_BACK` defaulted to
4, so by the time the real data landed upstream (confirmed: re-querying the same report the next
day, 2026-12-15, returned real non-zero data for all 27 stores including 43701/44689), the day had
already aged out of the trailing window the script re-pulls on every run.

## Fix (scripts/qsrsoft-mcp-pull.mjs)

1. `isEmptyReportRow(row)` — skips persisting any store/day whose `total_dt_transactions` is
   0/null. Both Time Slice Summary and Service Time Statistics carry this field, so one check
   covers both reports.
2. `QSRSOFT_MCP_DAYS_BACK` default widened 4 → 7. A day that comes back empty on one run is
   re-pulled and (once real) upserted for real on a later run instead of staying empty forever.
3. `checkStalenessPure()` / `checkStaleness()` — compares the newest `dt` in each table against
   a 2-day-behind-today floor (both reports are completed-days-only, so the newest real date
   should normally be yesterday). Logs `console.error` and fails the run (`process.exit(1)`) if
   either table has fallen behind, so `sync-failure-watch.yml` (QSRSoft MCP Reports Pull is
   already in its watch list) catches a stalled stream instead of it only surfacing later as a
   blank Speed of Service panel.

## Backfill

Ground truth pulled live via `post_queryReport` for both reports, 2026-12-14, all 27 stores
(`segmentBy: 'summary'`), and upserted into `qsr_mcp_time_slice_summary` /
`qsr_mcp_service_time_stats` via the Supabase Management API (schema/DDL-free — a plain
`INSERT ... ON CONFLICT (loc,dt) DO UPDATE`, not a migration). Verified after:

```sql
select 'timeslice' tbl, count(*) n, count(*) filter (where total_dt_transactions is null or total_dt_transactions=0) zero_dt
from qsr_mcp_time_slice_summary where dt='2026-12-14'
union all
select 'servicetime', count(*), count(*) filter (where total_dt_transactions is null or total_dt_transactions=0)
from qsr_mcp_service_time_stats where dt='2026-12-14';
```

→ `timeslice: 27 rows, 0 zero_dt` / `servicetime: 27 rows, 0 zero_dt`. Spot-checked 5985, 43701,
44689 row values directly against the live MCP query result — exact match.

## Tests

`src/__tests__/qsrsoft-mcp-pull.test.js` — new `isEmptyReportRow` and `checkStalenessPure`
describe blocks (10 tests): the exact Dec 14 placeholder shape, a missing row, a real low-but-
nonzero row not being flagged, current/stale/no-rows-at-all staleness cases, and the exact
2-day floor boundary.

## Left alone

- The ~33 existing credential-login scraping pull scripts — untouched, per the standing owner
  decision in CLAUDE.md's QSRSoft Operator Security Notice section.
- No change to `scripts/lib/qsrsoft-mcp-auth.mjs` or `scripts/lib/qsrsoft-mcp-client.mjs` — the
  auth/transport layer was not implicated; this was purely a what-gets-written-when bug.
