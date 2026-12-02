# LifeLenz DAR: 19-hour silent outage, never alarmed (2026-12-02)

## What the owner saw

Signals → Live Ops → store Lindsay, 8:03am, showed a full day's worth of hourly data (4am
through 3pm+) with the date picker reading `12/01/2026` — i.e. yesterday, not today, with no
visible indicator that it had fallen back.

## Root cause #1 — the LifeLenz DAR pull genuinely stopped firing

`lifelenz_dar` (fed by `lifelenz-dar-pull.yml`, cron `5 * * * *` — hourly) had **zero rows for
2026-12-02** at the time of the report. Its own Actions run history:

| created_at (UTC) | event | conclusion |
|---|---|---|
| 2026-12-01 23:48 | workflow_dispatch (manual) | success |
| 2026-12-01 18:45 | schedule | success |
| 2026-12-01 01:14 | schedule | success |
| 2026-11-30 11:10 | schedule | success |
| 2026-11-30 01:08 | schedule | success |

Gaps of 8–17+ hours between runs, despite an hourly cron — the same "GitHub Actions silently
drops a scheduled cron run" failure mode this repo has already hit and documented multiple
times (`lifelenz_schedule` 2026-11-30, `qsrsoft-sales-quarter-hour-pull` 2026-10-13). As of this
report, the gap since the last SCHEDULED run was **~19 hours**.

Immediate remediation: manually dispatched `lifelenz-dar-pull.yml` with `lookback_hours=24` to
backfill the full gap. *(Verify this landed before trusting Live Ops again — check
`lifelenz_dar` for `dt='2026-12-02'` rows.)*

## Root cause #2 — the freshness watchdog never saw it as a problem

`scheduled-pull-watchdog.mjs` runs every 30 minutes and checked 31 streams at the time of the
report — `lifelenzDar` was among them and was **not** flagged stale, despite the real 19-hour
gap.

Why: `src/engine/stream-freshness.js`'s `STREAMS` entry for `lifelenzDar` —

```js
{ key: 'lifelenzDar', label: 'LifeLenz DAR', dsField: 'lifelenzDarRows', dateField: 'dt', cadenceDays: 1, group: 'sales' },
```

`cadenceDays: 1` — the SAME default every other (genuinely daily) stream in this file uses.
But `lifelenzDar`'s real pull cadence is **hourly**, per its own workflow's comment ("owner
request: hourly for now at say about 5 minutes after each hour completed") — it was added to a
cadence model whose own header comment states "every current stream here is pulled daily," with
no adjustment for being the one exception.

Worse: `WARN_GRACE_DAYS`/`CRIT_GRACE_DAYS` (1 and 3 respectively) are ALSO day-granularity grace
periods added on top of `cadenceDays`. Even setting `cadenceDays` to a small fraction wouldn't
fix this properly — the floor for a WARN is still "cadence + 1 full day," meaning this stream
could go most of a day silent before even a WARN-level alert, let alone the retrigger/escalate
path the watchdog runs on CRIT. That's fundamentally too loose for a stream whose entire purpose
is powering a "Live Ops" / real-time monitoring panel — and the freshness model here has no
hour-granularity concept at all, only days.

## What this means for Live Ops' silent fallback

`LiveOpsTab`'s `fetchRows()` (`src/views/signals.js`) already has fallback-to-yesterday logic
when today's `loadDailyActivity()` call returns zero rows — and it DOES correctly update the
date picker to show which date it actually fell back to (not a lie). But there's no visible
banner/callout explaining *why* — a user glancing at "Live Ops" with no reason to check the
date-picker value closely could easily read day-old data as live. This compounds root cause #1:
the pull outage is invisible system-wide (no alert fires) AND the one place a human might
notice (the panel itself) under-communicates it.

## Still open — needs an owner decision before implementing

The freshness model's day-granularity (`cadenceDays` + day-granularity grace) is the wrong unit
for an hourly stream. Two ways to fix it, not yet chosen:

1. **Add hour-granularity support** (`cadenceHours`, with its own tighter grace) to
   `stream-freshness.js`/`scheduled-pull-watchdog.mjs` — correct long-term, touches a
   cross-cutting system several other panels read (At-A-Glance's freshness strip,
   `groupFreshness()`), real but bounded blast radius.
2. **Narrower, faster fix**: give `lifelenzDar` specifically a much smaller effective threshold
   within the existing day-based model (e.g. treat it as "cadenceDays: 0.17" ≈ 4 hours, if the
   underlying math tolerates a fraction) — doesn't fix the WARN_GRACE_DAYS floor problem above,
   so still not great for a true hourly SLA, but ships faster and may already meaningfully
   shrink the blind window if the grace constants turn out to be more flexible than they look
   at a glance.

Also worth a small, low-risk fix regardless of which path: add a visible "today's data isn't in
yet — showing yesterday (date)" banner to `LiveOpsTab` when it falls back, so this is never
silently confusing again even on a future outage the freshness model still misses.

Not implemented yet — presented to the owner for a decision on the threshold-model approach
before touching cross-cutting freshness code.

## ✅ RESOLVED (same day, v5.880) — Option 1 implemented, do not re-raise

Owner chose **Option 1** (hour-granularity support, the correct long-term fix). Both fixes from
this file shipped together:

- **`src/engine/stream-freshness.js`**: added `WARN_GRACE_HOURS` (1) / `CRIT_GRACE_HOURS` (3) —
  same 1:3 ratio as `WARN_GRACE_DAYS`/`CRIT_GRACE_DAYS`, scaled to hours. `lifelenzDar`'s STREAMS
  entry now carries `cadenceHours: 1, watchdogGraceHours: CRIT_GRACE_HOURS` instead of
  `cadenceDays: 1`. `streamFreshness()` branches on `s.cadenceHours != null` to compute severity
  in hours (effective WARN at 2h, CRIT at 4h) instead of days for this one stream; every other
  stream's day-based path is unchanged.
- **`scripts/scheduled-pull-watchdog.mjs`**: `computeStaleness` now delegates to a shared
  `_staleFromThresholdHours` helper; new `computeStalenessFromHours(latestDateStr, cadenceHours,
  now, graceHours)` export mirrors it in hours. `_computeStreamStaleness(streamMeta, latest, now)`
  picks the hour or day path per the STREAMS entry's own declared cadence unit and threads
  `watchdogGraceHours` through either — `checkStream`/`closeIfRecovered` both call it instead of
  hardcoding `computeStaleness(..., streamMeta.cadenceDays, ...)`. Effective retrigger threshold
  for `lifelenzDar` is now **4h**, not the old 40h (`cadenceDays:1` × 24 + this script's default
  16h grace) — the exact ~19h live incident above would now trip it.
- **`src/views/signals.js`**'s `LiveOpsTab` — the "worth a small fix regardless" item above also
  shipped: a visible amber banner naming which date Live Ops actually requested whenever it falls
  back ("⚠ No data for `<date>` yet — showing `<date>` instead..."), so the panel no longer reads
  as live data with no explanation. Clears automatically once the user picks a different date.

Tested: `src/__tests__/stream-freshness.test.js` (32 tests, new `lifelenzDar — hour-cadence
severity` describe block including the exact 19h-stale scenario), `src/__tests__/scheduled-pull-
watchdog.test.js` (23 tests, new `computeStalenessFromHours — pure math` + `checkStream() —
lifelenzDar hour-cadence end-to-end` blocks proving the 19h case now retriggers and a ~2h-old row
stays `ok`), `src/__tests__/dispatch-liveops-fallback-banner-2026-12-02.test.js` (3 new tests for
the banner). Full suite 964 files / 8752 tests green, build clean (726.30 KB / 850 KB eager
gzip). Immediate remediation (manual `workflow_dispatch` with `lookback_hours=24`) already landed
the missing 2026-12-02 rows before this fix shipped — see Root cause #1 above, confirmed via
`lifelenz_dar` row counts.

**Not re-measured in this pass:** whether `lifelenzDar`'s entry needs similar treatment in
At-A-Glance's own freshness strip / `groupFreshness()` beyond what `stream-freshness.js`'s shared
`streamFreshness()` already provides — those consumers read the same function and should inherit
the fix automatically, but that inheritance itself was not independently exercised end-to-end
through the At-A-Glance UI in this pass.
