---
name: finding-cash-os-pct-backfill-and-verification-gate-2026-12-15
description: Backfilled cash_sheet_daily.cash_os_pct for the 4,460 historical rows v6.132's parser fix didn't touch, added a LIVE masked-zero verification check that gates the CRITICAL cash-integrity alert (demotes to WATCH if the signature is still present), found the real reason dar_rows district-total rows kept growing after v6.132's fix (a stale client bundle, not a broken guard), deleted the 45 bad rows with owner sign-off, added a DB constraint as defense-in-depth, and re-verified most of Item 3's stream-freshness gaps were already closed by a parallel same-day dispatch.
metadata:
  type: finding
---

# Cash O/S backfill + verification gate, dar_rows cleanup, Item 3 re-verification (2026-12-15)

This is a follow-up to the Duet production-sweep dispatch relayed the same day as #2426/v6.132.
Every claim below was independently re-measured against live Supabase/GitHub/code before acting,
per CLAUDE.md's "measure it, don't reason about it" rule — several turned out to need correction
from how the original dispatch framed them.

## Item 1 — cash_os_pct

### Confirming which half of the hypothesis was true

The dispatch asked to check whether v6.132's parser fix (derive `cashOSPct = cashOS/allNetSales`
when no real %-column exists) was (a) only applied going forward with no historical backfill, or
(b) itself still broken.

Checked the newest pulled row directly: store 10422, 2026-12-14 — `cash_os = -3144.76`,
`cash_os_pct = -0.28345752634913995`, `all_net_sales = 11094.29`. `-3144.76/11094.29 =
-0.283457526...` — exact match. **The parser fix is real and working on fresh pulls.** (a) was
the correct hypothesis: 4,590 existing rows (grown from 4,563 since v6.132 merged, as the email
pipeline kept running) were never migrated.

### Backfill

```sql
update cash_sheet_daily
set cash_os_pct = cash_os / all_net_sales
where (cash_os_pct is null or cash_os_pct = 0)
  and all_net_sales is not null and all_net_sales > 0;
```

Before: `n_total=4590`, `n_backfillable=4460` (0/null pct with a real nonzero sales denominator),
22 rows with no usable denominator (left alone — no fabricated value). After: 0 rows showing the
masked-zero signature (`cash_os<>0 and cash_os_pct=0`); 76 rows legitimately still 0% (real $0
days, `n_still_masked=0` confirms these are genuine, not masked).

Spot-check: store 5985 / 2026-12-13 → `cash_os_pct = -0.19114551...`, residual against
`cash_os/all_net_sales` = `1.7e-17` (floating-point noise). Matches v6.132's own writeup's
ground-truth figure (-19.11%, from the real downloaded source CSV) exactly.

### What could and couldn't be verified against real QSRSoft

Could NOT reach live QSRSoft Cash Sheet data: the connected QSRSoft MCP server
(`mcp__Myqsrsoft_MCP__post_listReports`) exposes exactly 2 report types — Time Slice Summary and
Service Time Statistics — neither covers Cash Sheet / Cash Over-Short. This matches CLAUDE.md's
own note that the Native MCP Server pulls "its only 2 exposed report types."

Instead cross-validated store 33222 (the store named in the dispatch as "off by more than $1,000
on 20 of the last 30 days") against `daily_glimpse_daily` — an independently-parsed emailed
report, already confirmed correct for `cash_os_pct` back in dispatch #172 (2026-08-27) — for the
same `cash_os` dollar figure, last 30 days:

```sql
select c.date, c.cash_os as csd_cash_os, g.cash_os as glimpse_cash_os, c.cash_os - g.cash_os diff
from cash_sheet_daily c join daily_glimpse_daily g on g.loc=c.loc and g.date=c.date
where c.loc='33222' and c.date >= current_date - 30;
```

Result: **exact match (diff = 0.00) on every single day.** Two independently-parsed QSRSoft
emailed reports agreeing to the penny on a real-world dollar figure rules out a dollar-level
parsing bug for this store. Store 33222's real trailing-30-day average cashOSPct (now correctly
backfilled) is -13.7% on a roughly $8-16k/day sales base — a 0%-vs-~15% gap on that sales base
lands in exactly the "~$1,000+ off" range the dispatch described. **This is consistent with the
originally-reported symptom being the cash_os_PCT bug itself** (the thing already being fixed),
not a separate, still-open dollar-figure discrepancy. Flagged, not asserted as certain, since a
direct QSRSoft login comparison for this specific store/date range was not possible from here.

### The verification gate (owner-approved course correction, mid-dispatch)

The coordinator relayed an explicit instruction mid-task: gate the CRITICAL — CASH INTEGRITY
alert behind an actual verification check, not just "the parser fix shipped." Implemented as a
live, ongoing invariant check, not a one-time migration flag:

- **`cashOSPctMaskedZero(ds, loc, range)`** (`src/engine/metric-source.js`) — walks
  `metricSeriesWithSource(..., 'cashOSPct')`'s per-day resolution; for any day whose resolved
  value is exactly `0` and whose source was NOT `'derived'` (the derive fn already guards
  div-by-zero to `null`, never a false `0`), it re-checks that same day's `cashOSAmt`. A real
  nonzero dollar figure under a stored `0%` is mathematically impossible once sales are real —
  that combination can only mean the row is still un-backfilled or a future regression
  reintroduced the bug.
- Wired into `compute6wk` (`src/engine/forecast.js`) as `r._cashOSMaskedZero`, computed the same
  way `r._cov` already is, over the same window.
- `buildBrief` (`src/engine/pipeline.js`)'s CRITICAL flag now requires `_cov.cashOSPct>=5` (the
  existing v6.132 guard) **AND** `!p._cashOSMaskedZero`. If the masked-zero signature is present,
  the finding demotes to a new `cashOSUnverified` **WATCH** (`WATCH — CASH O/S DATA UNVERIFIED`)
  instead of firing CRITICAL — the number is shown, but not escalated to the highest-priority
  integrity signal until the day in question is confirmed correct.
- Backward compatible: omitting `_cashOSMaskedZero` entirely (every existing caller/test) behaves
  like `false`, so this changes behavior only once compute6wk actually detects the signature.
- Tests: `src/__tests__/metric-source.test.js` (5 new — masked day flagged, genuine $0 day not
  flagged, backfilled day not flagged, a day resolved via `derive()` itself not flagged, empty
  data not flagged) and `src/__tests__/dispatch-cash-os-pct-coverage-guard-2026-12-15.test.js` (4
  new — CRITICAL fires when unverified is false, demotes to WATCH when true, under-threshold never
  fires either way, omitted field behaves like false).

## Item 2 — dar_rows district-total rows

### The real root cause of 43→45 (not a broken guard)

v6.132's `parseDARData` fix (the `_realLoc`/`STORE_NAMES` guard, `src/parsers/index.js`) **is
working correctly** — confirmed by re-running `scripts/qsrsoft-email-parse.mjs`'s workflow live
(dispatched via `workflow_dispatch`) against today's queued `dar-manual` files: `qsr_dar_manual`
for `date='2026-12-15'` afterward contained **zero** `loc='0'`/`'Total'` rows.

But `dar_rows` (the dual-write target) had picked up **two new bad rows that same day**, written
at `14:59:27` and `15:12:06` UTC — both **after** v6.132's merge (`14:29:46` UTC). Traced the
actual writer: `src/app/App.js`'s client-side **"Auto-ingest pending QSRSoft reports"** block
(~line 2604) downloads the same emailed files from `pending_reports`/Storage and re-runs the
identical, shared `parseDARData` + `saveDarRows` **in the browser**, independent of the
server-side cron. The timestamps line up almost to the second with the corresponding
`pending_reports.uploaded_at` rows — far faster than the 30-minute server cron, and consistent
with an already-open browser tab polling and processing files itself.

**This is a client-bundle-staleness issue, not a code defect in the shared parser.** A browser
tab open since before the Vercel deploy of v6.132's fix keeps running the old, unguarded
`parseDARData` indefinitely — the server-side fix landing on `main` does nothing for an
already-loaded SPA tab until it reloads a fresh bundle. `pending_reports.processed` stayed
`false` on these rows, consistent with the client path's own update-after-processing step not
completing (not chased further — out of this dispatch's data-sourcing lane).

### Cleanup (owner sign-off relayed in this dispatch)

```sql
select count(*) from dar_rows where loc='0' or lower(loc)='total';  -- 45 (30 '0' + 15 'Total'),
                                                                     -- up from 29/14 at v6.132
delete from dar_rows where loc='0' or lower(loc)='total';
-- after: 0 remaining
```

### Defense in depth: a DB constraint, since a stale client can't be forced to update

Since the vector here is specifically "a client bundle that cannot be made to pick up the
server-side fix on its own," the one place that protects regardless of which code version wrote
the row is the database itself:

```sql
alter table dar_rows
  add constraint dar_rows_loc_not_district_total
  check (loc <> '0' and lower(loc) <> 'total');
```

Verified live: an INSERT with `loc='0'` and one with `loc='Total'` were both rejected with a real
`23514` check-constraint violation; a normal real-store insert (`loc='3708'`) was unaffected.

Existing parse-time tests already cover the ask for an explicit "rejected at parse time, proven
to fail if removed" test — `src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js`'s
"rejects a district-total row with loc=\"Total\"\"/\"0\"" cases (added same-day as v6.132),
re-run and confirmed passing (24/24).

## Item 3 — stream-freshness/wiring gaps

Mostly already closed by a parallel same-day dispatch (#2430, v6.133→v6.136, already an ancestor
of this PR's base) — re-verified each live rather than trusted from its commit message:

- **`qsr_onhand_item_history` / `inv_count_sessions`**, reported frozen at 2026-11-17: confirmed
  **current** — `max(updated_at) = 2026-12-15 18:02:10 UTC` on both, today. #2430's fix (the
  manual `'onhand'` handler re-deriving the two history tables after every upsert) is live and
  working.
- **`qsr_fob`**: confirmed current, `max(date) = 2026-12-14`. The "No FOB data" tile symptom was
  #2430's `fobDailyTrace()`/`CountFobPulseTile` fix (a fabricated `$0` sales day masking a real
  cost figure) — not independently re-traced in the UI here, but the underlying table and the
  fix's own tests are confirmed in place.
- **`data_completeness_incidents`** silence since 2026-11-19: confirmed **not** a stopped job —
  `data-completeness-check.yml` has run successfully every day through today (`2026-12-15
  10:40 UTC`, `conclusion: success`). The silence is `checkStream()`'s deliberate `pausedKey`
  suppression for the known QSRSoft compliance pause, already covered by
  `dispatch-completeness-paused-coalescing-2026-12-02.test.js` — not a missed incident.
- **`hme_dt_daily`** 24/27-store coverage: confirmed a genuine, permanent **vendor-side** gap,
  not a pull-script bug. Pulled the real `hme-cloud-pull.yml` run log (2026-12-15 08:26 UTC):
  `[hme-cloud-pull] 24 store row(s) in dashboard response` — HME's own `getDashboardData` API
  response itself contains only 24 stores; `scripts/hme-cloud-pull.mjs` has no store list or
  filter of its own, it just maps whatever HME returns. #2430 already added this to
  `check-data-completeness.mjs`'s `STREAMS` as a real, understood, sustained open incident per
  missing store (`0035242`/`0037566`/`0044689`) rather than leaving it unwatched — the right
  treatment given it's a hardware-provisioning gap outside the codebase, not something to hide
  or something a code fix can close.

**Not reproduced in this pass:** "Daily Glimpse freshness reads unknown." Traced
`stream-freshness.js`'s `glimpse` STREAMS entry end to end — `loadGlimpse`'s `date: _mkDate(...)`
mapping, `_latestDateOf`/`_toMs` (handles `Date` objects fine), and `ageLabel`/`staleAgeText`
(the latter's `Infinity`-case bug was already fixed today, for a *different* stream — LifeLenz —
in #2430) — and found no live code path that would currently render a literal "unknown" for this
stream. Data Manager's own "QSRSoft Daily Glimpse" coverage row (`analytics.js`'s `mkQsrCov`)
sources from `pending_reports` (203 rows, newest `2026-12-15 16:10:58`) via a path entirely
independent of `daily_glimpse_daily`'s own dates, so that specific row isn't reading "unknown"
either on this trace. Flagging as a separate, not-fixed-here finding rather than guessing a fix
with no reproduction — needs either a live screenshot/exact panel name, or may be a transient
state that has since cleared.

**Also flagged, not chased here:** the "~20 of 28 stores showing identical CRITICAL — CASH
INTEGRITY text, flickering between loads" symptom. Computed the real trailing-30-day cashOSPct
per store directly from `daily_glimpse_daily` (the confirmed-correct source) — only **10 of 27**
stores actually exceed the 0.5% threshold (33222, 10422, 3708, 5985, 37566, 43701, 43380, 24471,
44689, 33109), well under half, not 20/28. The backfill + verification gate above should sharply
cut false CRITICAL firings regardless of root cause. If the count is still elevated after this
ships, it points to something beyond the data pipeline — e.g. `pipeline.js`'s `buildStore` has a
seeded-random **mock-data fallback branch** that fires whenever `ds.loaded` is false (not
reviewed further here) — worth a UI/render-layer look by whichever station owns that, not a
data-sourcing fix.

## Live SQL run (for the record)

```sql
-- backfill
update cash_sheet_daily set cash_os_pct = cash_os / all_net_sales
where (cash_os_pct is null or cash_os_pct = 0) and all_net_sales is not null and all_net_sales > 0;
-- 4,460 rows affected

-- cleanup
delete from dar_rows where loc='0' or lower(loc)='total';
-- 45 rows deleted

-- defense in depth
alter table dar_rows add constraint dar_rows_loc_not_district_total
  check (loc <> '0' and lower(loc) <> 'total');
```

Before/after:

| Check | Before | After |
|---|---|---|
| `cash_sheet_daily` rows with masked-zero signature | 4,460 | 0 |
| `dar_rows` rows with `loc in ('0','Total')` | 45 | 0 |
| Insert of `loc='0'`/`'Total'` into `dar_rows` | succeeds | rejected (`23514`) |
