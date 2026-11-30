---
name: finding-lifelenz-schedule-watchdog-blind-spot-2026-11-30
description: "Owner, looking at the Scheduling panel: 'Just looked at scheduling, we are genuinely missing data for Lifelenz.' Confirmed real: GitHub's own schedule: cron for lifelenz-pull.yml silently did not fire ONCE on 2026-11-30 (zero runs of any kind before this was found), and ~15 of 28 stores' week-of-Dec-2 schedule was unpulled as a result. Neither of Meridian's two freshness watchdogs ever alarmed, because BOTH keyed staleness off lifelenz_schedule's own forward-looking `date` column, which always has a row dated 'today' regardless of when the pull actually last ran (every successful run re-writes a 30-day forward window). Fixed both to key off `updated_at` instead; manually re-dispatched the missed pull to recover real data."
metadata:
  type: finding
---

# LifeLenz Schedule pull silently missed today, and nothing could have caught it (2026-11-30)

## What was observed

Owner, mid-session, after looking at the Scheduling panel: "Just looked at scheduling, we are
genuinely missing data for Lifelenz." Deliberately phrased "genuinely" — distinguishing this
from the several false alarms already resolved earlier this same session (the LifeLenz
Attendance staleness display bug, the EOM tile/digest bugs) where the underlying data was
actually fine.

## Confirmed real, two layers deep

**1. Today's scheduled pull never ran.** `lifelenz-pull.yml`'s `schedule:` cron (`0 10 * * *`,
10:00 UTC daily) had **zero runs of any kind** — not even a failed one — between 00:00 UTC and
when this was investigated (~19:30 UTC) on 2026-11-30. Confirmed via the GitHub Actions API:
the most recent run before manual intervention was 2026-11-29T18:26:47Z (`event: "schedule"`,
`conclusion: "success"`). This is GitHub's own documented "scheduled triggers are best-effort
and can be silently dropped" behavior — the exact failure mode `scheduled-pull-watchdog.mjs`
(dispatch #210) and `memory/finding-github-schedule-unreliable-external-heartbeat-2026-11-11.md`
already exist to catch.

**2. The real, substantive consequence.** `lifelenz_schedule`'s max(`updated_at`) was stuck at
2026-11-29T18:29:34Z the whole day — no row anywhere in the table had been touched since
yesterday's run. Measured: of the 28 real stores, **15 had a null `sch_vlh`** (scheduled
variable labor hours) for the week of Dec 2–8 — the upcoming week the Scheduling panel's
`OpportunityReport` would be showing right now. (After the recovery pull below, this dropped to
8 — 7 stores had genuinely published their schedule in LifeLenz since Nov 29's pull and that
data was simply never fetched. The remaining 8 are a real, separate operational observation —
managers who haven't built next week's schedule yet — not a software gap.)

## Why neither safety net caught it — the real root cause

Both of Meridian's independent freshness checks for this stream — the client-side Action
Checklist (`src/engine/stream-freshness.js`'s `STREAMS`) and the server-side watchdog
(`scripts/scheduled-pull-watchdog.mjs` + `scripts/lib/scheduled-pull-registry.mjs`) — keyed
staleness off `lifelenz_schedule`'s own `date` column (the schedule date itself), with a
documented `clampToToday`/`<=asOf` clamp specifically added (2026-11-21/22) to handle LifeLenz's
forward-looking schedule.

**That clamp does not do what its own comment claimed.** `scripts/lifelenz-pull.mjs` writes a
`daysFwd=30`-day forward window on **every** successful run — so once the pull has run even
once in the last month, a row dated exactly "today" already exists, written by whichever past
day's run last touched the forward window, not by a run that happened today. Clamping
`order by date desc` to `<=today` only stops the read from drifting into the *future*; it does
nothing to stop that pre-written "today" row from passing the clamp and reading as
`staleDays: 0` / `staleHours: 0`, however long the real pull outage has actually run. Measured
directly: `select date from lifelenz_schedule where date <= '2026-11-30' order by date desc
limit 1` returned `'2026-11-30'` even with zero runs that day — the clamp is structurally
incapable of ever detecting this stream's outage, for any outage length, as long as the pull
ran at least once within the last `daysFwd` days. The 2026-11-21/22 comment that introduced the
clamp ("`_latestDateOf` clamps every stream to <=asOf, which is the fix for that") was simply
wrong about what problem the clamp actually solves.

## Fix

Key both freshness checks off `updated_at` instead — a plain write timestamp the pull script
already sets on every row of every run (`scripts/lifelenz-pull.mjs`'s `buildRows()`), with no
forward-date skew to clamp away:

- `src/engine/stream-freshness.js`'s `lifelenz` STREAMS entry: added `dateField: 'updatedAt'`
  (the field `loadLifeLenzSchedule` already carries through as a plain passthrough, confirmed
  live-used nowhere else — purely additive).
- `scripts/lib/scheduled-pull-registry.mjs`'s `lifelenz` entry: `dateCol` changed from `'date'`
  to `'updated_at'`; `clampToToday: true` removed (meaningless for a write timestamp).

**Found and fixed a second, dormant bug while touching this code.**
`scripts/scheduled-pull-watchdog.mjs`'s `computeStaleness()` unconditionally appended
`T00:00:00Z` to its date input — correct for a plain `'YYYY-MM-DD'` string, but for a full ISO
timestamp (exactly what an `updated_at`-keyed entry returns) it produced an invalid, doubled
datetime string that parsed to `NaN`, which the function treats as maximally stale. Every
*other* `updated_at`-keyed registry entry (`onHand`, `variance`, `inventorySummary`) has also
been `paused: true` since before this function was ever exercised against one — `checkStream`
short-circuits on `paused` before ever reaching `fetchLatest`/`computeStaleness` — so this was
never caught live. Fixed by detecting which shape the input is (a `'T'` in the string means a
full timestamp) and parsing accordingly. This also quietly de-mines the moment any of those
three paused streams is ever unpaused again.

## Recovery

Manually dispatched `lifelenz-pull.yml` via `workflow_dispatch` the moment this was confirmed —
completed successfully, `updated_at` advanced to the dispatch time, and 7 of the 15
previously-null stores picked up their real, already-published Dec 2–8 schedule. The remaining
8 stores have not yet published next week's schedule in LifeLenz as of this writing — a real
business observation worth the owner's own follow-up, not something this fix can close.

## Verification

- Reproduced the exact live incident as a regression test
  (`stream-freshness.test.js`'s new "a stale LifeLenz pull is NOT masked by its own
  forward-schedule row dated 'today'" case): a `schedRows` fixture with rows dated "today" but
  `updatedAt` 10 days old now correctly reads `staleDays: 10` / `severity: 'crit'`, not
  `staleDays: 0`.
- `scheduled-pull-registry.test.js`: pins `PULL_REGISTRY.lifelenz.dateCol === 'updated_at'` and
  `clampToToday` falsy, so a future edit can't silently revert to the broken `date` column.
- `scheduled-pull-watchdog.test.js`: new `computeStaleness` cases for a full ISO timestamp
  input, both fresh and 2+ days stale, confirming it's no longer always-`Infinity`.
- Updated the 3 pre-existing test files that built `schedRows` fixtures assuming the old
  `date`-keyed read (`stream-freshness.test.js`, `at-a-glance-checklist-freshness.test.js`) to
  carry `updatedAt` alongside `date`, matching what `loadLifeLenzSchedule` actually returns.
- Full suite: 951 files / 8675 tests passing. `npm run build` clean; eager payload 724.29 KB
  gzipped (within 850 KB budget, unchanged).
- Live re-measurement after the recovery pull: `lifelenz_schedule`'s max `updated_at` advanced
  to the dispatch time; null-`sch_vlh` count for the week of Dec 2–8 dropped from 15/28 to 8/28
  stores.
