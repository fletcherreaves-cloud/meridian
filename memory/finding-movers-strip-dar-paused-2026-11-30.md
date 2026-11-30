---
name: finding-movers-strip-dar-paused-2026-11-30
description: "Owner screenshot of the Home panel's 'Today's Movers' strip, mid-session: 'sales & DT speed · as of Nov 17' on 2026-11-30 — 13 days stale. 'Need to update this as well. Old data source i am guessing.' Confirmed: the date is REAL (qsr_daily_activity_rollup's own max(dt) is 2026-11-17), not a computation bug. Root cause: DAR is one of the 32 QSRSoft credential-login pulls paused for compliance since 2026-11-16/17, with no live successor for this strip's exact per-store sales-vs-LY + DT-until-serve shape — unlike qsr_onhand's EOM case (same session, v5.860/5.861), which does have a parallel live pipeline. Fixed by flagging the strip as frozen/paused rather than rewiring to a nonexistent live source."
metadata:
  type: finding
---

# "Today's Movers" quietly showed a 13-day-frozen DAR snapshot as if routine (2026-11-30)

## What was observed

Owner, mid-session: screenshot of the Home panel's "📊 Today's Movers" strip reading "sales &
DT speed · as of Nov 17" on 2026-11-30 (today), with "10 of 25 stores behind LY" and real-looking
per-store movers (Sulphur +41.23%, Ardmore-Broadway +31.84%, etc.). Message: "Need to update this
as well. Old data source i am guessing."

## Confirmed: the date was real, not a bug in the computation

```
node query against qsr_daily_activity_rollup, service-role, 2026-11-30:
  max(dt) = 2026-11-17
```

`moversStrip` (`at-a-glance.js`) computes its "as of" date as the real max date present in
`ds.qsrActSummaryRows` (fed by `qsr_daily_activity_rollup`). That table genuinely has not
received a new row since 2026-11-17 — the component was reporting the truth, just without any
indication that "the truth" meant "frozen the day a pull got paused," not "pulled this morning."

## Root cause

`qsrActSummaryRows` (DAR) is one of the 32 QSRSoft credential-login pulls paused for compliance
since 2026-11-16/17 — see `memory/finding-qsrsoft-security-notice-2026-11-16.md`'s "owner
escalated to an actual pause" section and CLAUDE.md's QSRSoft Operator Security Notice. Confirmed
live: `.github/workflows/qsrsoft-dar-pull.yml`'s `schedule:` block is commented out, exactly as
`src/engine/stream-freshness.js`'s `STREAMS` array already documents (`{ key:'dar', ...,
paused:true, pausedReason: QSR_COMPLIANCE_PAUSE }`).

Unlike `qsr_onhand` (the EOM Scoreboard tile / digest bugs fixed earlier this same session,
v5.860/5.861) — which kept a genuinely fresh parallel pipeline via the local-watcher
email-parse route — **there is no live successor for DAR's specific per-store sales-vs-LY +
DT-until-serve-seconds shape**. The emailed streams (`daily_glimpse_daily`, `sales_ledger_daily`,
`cash_sheet_daily` — none paused) don't carry a year-over-year sales comparison or the
`dt_untilserve`/`dt_trans_cnt` fields this strip's DT-speed ranking needs; confirmed no such
columns in their schema. So this is not the same shape of bug as the EOM tiles — there, a live
source existed and the UI had simply failed to use it; here, the UI was reading the only source
that ever fed this computation, and that source is itself the thing paused.

`moversStrip`'s caption ("sales & DT speed · as of Nov 17 · updated 10:12 AM") read exactly like
a routine daily refresh — nothing distinguished a 1-day-old pull from a 13-day-frozen snapshot
of the exact moment the pause took effect. Same silent-staleness failure class as #171 and the
EOM tiles, just dressed as a *correct* date instead of a *wrong* one — easy to miss precisely
because the date itself checks out.

## Fix

Rather than rewiring to a different source (none carries this shape), flag the strip instead:
`streamByKey(ds,'dar',today)` (same helper the Data Manager freshness table and the #171
`worstAuto` fix already use) is read once per render; when its `severity` is `'paused'`, the
strip swaps its header ("⏸ Movers (frozen)" instead of "📊 Today's Movers"), caption ("frozen as
of Nov 17 — DAR pull paused for compliance, not updating" instead of "as of Nov 17 · updated
10:12 AM"), and color (the same `severityColor('paused')` slate-blue already used elsewhere for
this exact stream) to make the frozen state unmistakable. The underlying mover data itself is
unchanged and still shown — this is a label fix, not a hide; the per-store sales/DT figures
still have diagnostic value even 13 days stale, they just must not be mistaken for today's
numbers.

## Verification

- New test file (`finding-movers-strip-dar-paused-2026-11-30.test.js`) renders the real
  `AtAGlance` call site against the REAL, unmocked `stream-freshness.js` `STREAMS` array (dar:
  `paused:true` in production right now) — proves the fix against the actual live
  configuration, not a simulated one. Includes a sanity-check test asserting the precondition
  itself (`streamByKey(...,'dar').severity === 'paused'`), so a future lift of the pause fails
  this test loudly instead of silently changing what the rest of the file is proving.
- The pre-existing `dispatch-movers-strip-refreshed-at-2026-11-01.test.js` (written before the
  pause existed, testing the healthy "updated <time>" display) now stubs `streamByKey` for
  `'dar'` back to a non-paused verdict, since with the real STREAMS array `'dar'` is
  unconditionally `paused:true` today — that test still exercises the original, still-real code
  path that resumes once the pause lifts.
- Full suite (951 files / 8671 tests) and `npm run build` both clean; eager payload 724.27 KB
  gzipped (within the 850 KB budget, unchanged — pure logic/display change).
