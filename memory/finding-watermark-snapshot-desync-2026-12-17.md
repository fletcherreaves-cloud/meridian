# Finding: watermark outruns the OPFS snapshot -> device stuck stale forever (2026-12-17, v6.235)

Symptom: owner's phone (build 6.234) At a Glance: "LifeLenz labor/schedule is 26 days old (last good data Nov 21)". Server was healthy
(lifelenz_schedule max(updated_at)=2026-12-17 16:16 UTC, pull succeeded 16:13 UTC). Device `ds.schedRows` newest `updatedAt` ~Nov 21.

## Root cause (read from code; device state itself not inspectable from here)
Every watermark delta stage in App.js's startup loader (`_stLifelenz` and 13 siblings) did, inside its `setDs` updater:
`opfsSaveSoon(next); _commitWatermark(KEY, wm);` -- i.e. it wrote the localStorage watermark right after QUEUEING the snapshot save.
The watermark is a claim "the snapshot holds everything up to here". Since v6.234 (#2571) opfsSaveSoon waits OPFS_SOON_MS = 2500 ms
(+ the stringify/write time) before writing, and the white-screen crashes kill the page inside that window (no pagehide/visibilitychange
runs on an OOM kill). Result: new watermark, old snapshot. Every later open: restore stale snapshot -> `updated_at > watermark` -> empty delta
-> `if (since && !rows.length) return` -> nothing merged, nothing saved, permanent. (Pre-#2571 the window was the duration of one
stringify, much smaller but not zero -- the commit-after-queue ordering was always wrong; #2571 widened it.)
Stages that were never in the snapshot at all (`qsrMcpTimeSliceRows`, `qsrMcpServiceTimeStatsRows` -- not in opfsSave's v7 blob) have the same
shape permanently: watermark set, cache empty on every load, so only the delta is ever shown. Same fix covers them (empty cache under a watermark = behind).

## Fix
1. `db/index.js`: `opfsSave`/`opfsSaveSoon` now resolve TRUE only after the write closed, FALSE on failure; a superseded soon-save's waiters settle with the superseding write (previously resolved early).
2. `App.js` `_commitWatermark(key, value, saved)`: commits only when `saved` resolves true. All 16 call sites (14 stages) pass the opfsSaveSoon promise. A killed page never resolves it -> watermark stays behind.
3. Self-heal for devices already desynced: `startup-tiers.js` `snapshotBehindWatermark(rows, since, stampKey)` (cache newest stamp trails the watermark by > 24 h, or empty array under a watermark; null/undefined = unknown = false). `App.js` `_snapshotBehind` (awaits the ds seed, reads last committed ds) runs in every delta stage and refetches that stream with `since:null` when behind. qsrAct's existing frozen-rollup heal gets the same check on `refreshedAt`.
Tests: `src/__tests__/dispatch-watermark-snapshot-desync-2026-12-17.test.js` (13 of 15 fail on the pre-fix code, incl. the kill-before-flush case).

## Streams affected (all share the pattern)
schedRows, jobHours, lifelenzAttendanceRows (pulledAt), scheduleVarianceRows, complianceAuditRows, employeePerformanceRows, payrollReadinessRows,
lifelenzDarRows, hmeDtRows, squadleChecklistRows, qsrActSummaryRows (refreshedAt), glimpseRows, cashRows, salesLedgerRows, plus the two QSR MCP streams (never snapshotted).

## Known residual / not done
- Seed-timeout path: if the ds seed gate times out (15 s) the delta merges into an EMPTY shell and the snapshot is then overwritten with shell+delta; snapshot max(updatedAt) == watermark so the detector cannot see that partial data. Separate hazard, not addressed here.
- QSR MCP streams will now do a full-window fetch on every load (their cache is never restored from the snapshot). Correct data, more egress; adding them to opfsSave's blob would restore the delta saving.
- Device-side evidence (OPFS snapshot / localStorage watermark on the phone) was not inspected; the diagnosis is from code + server measurements.

## Owner on-device recovery
After the build with this fix is live: reopen the app (fully close and reopen so the new bundle loads); the LifeLenz stream reloads in full on that open and the banner clears once the load settles. Data Manager "Sync" only fixes the open session (it replaces ds.schedRows in memory via STREAM_RELOADERS, does not touch snapshot or watermark). Do not use "clear all stored data" in the app: it wipes IDB/OPFS but not the watermarks, which makes this worse on 6.234.
