---
name: finding-at-a-glance-worstauto-stale-deps-2026-11-30
description: "Owner (back at his Mac, hard-refreshed, still saw it): 'LifeLenz Attendance is 9 days old — auto-sync may be down' in the Action Checklist. Real backend confirmed fresh (2 days old). Root cause: the #171 fix's worstAuto useMemo in at-a-glance.js hand-listed the 10 STREAMS dsFields that existed at the time it was written — STREAMS has grown to 29+ entries since, none of the new ones were ever added to that list, so the memo never re-runs when one of THEM changes. Same bug class as #171, reintroduced by omission every time a stream was added without updating this list. Also investigated the separate 'missing this week's projection commit' report (not a bug — a real workflow gap between two parallel systems)."
metadata:
  type: finding
---

# "LifeLenz Attendance is 9 days old" survives a hard refresh — the #171 bug, reintroduced by omission (2026-11-30)

## What was observed

Owner, back at his Mac, after a genuine hard refresh: Action Checklist still showed "LifeLenz
Attendance is 9 days old — auto-sync may be down." The "Loaded Data" strip right below it showed
"People: Oct 8 – Nov 29 (37,500 rows, 28 stores)" — i.e. the real loaded data's own max date was
Nov 29, one day old, directly contradicting the checklist's "9 days." Surviving a hard refresh
ruled out stale client cache as the explanation.

## Root cause (measured, not assumed)

Confirmed the backend was never the problem: `lifelenz_attendance_summary`'s freshest
`period_end` is 2026-11-28 (2 days old), and the real GitHub Action
(`lifelenz-attendance-pull.yml`) ran successfully the day before (2026-11-29, 1:23pm CT),
saving real per-store employee/absence counts for all 28 stores — read directly from that run's
own logs, not inferred.

The bug is in `at-a-glance.js`'s `worstAuto` — a `React.useMemo(()=>worstStream(ds,today), [...])`
that both the Action Checklist (`autoItems`) and the district-state comment (`ruleComment`) read
from, per the #171 fix's own design (one shared memo instead of two independently-drifting dep
lists). That fix's dependency array hand-listed the 10 `STREAMS` dsFields that existed when it was
written:

```
[ds?.qsrActSummaryRows?.length, ds?.qsrFobRows?.length, ds?.glimpseRows?.length,
 ds?.cashRows?.length, ds?.salesLedgerRows?.length, ds?.opsCashRows?.length,
 ds?.opsLaborRows?.length, ds?.opsServiceRows?.length, ds?.opsSalesMixRows?.length,
 ds?.schedRows?.length]
```

`src/engine/stream-freshness.js`'s `STREAMS` array has grown to **29+ entries** since, across
many later sessions — `lifelenzAttendance` (`dsField: 'lifelenzAttendanceRows'`),
`scheduleVariance`, `complianceAudit`, `employeePerformance`, `lifelenzDar`, `forecastWeekCache`,
`hmeDt`, `squadle`, `securityEvents`, and more — **none of which were ever added to this
hand-maintained list.** `worstStream(ds, today)` itself correctly checks every unpaused stream
in `STREAMS` (it has no knowledge of this list), but React only re-invokes the memo's function
when a tracked dep changes — if `ds.lifelenzAttendanceRows` goes from not-yet-loaded to loaded
(or its content updates) without any of the 10 *tracked* fields also changing in the same
render, `worstAuto` keeps returning whatever verdict it computed the LAST time a tracked field
changed, however stale that snapshot now is. This is the exact #171 failure mode ("the checklist
alert computed once... and never revisited"), reintroduced by every stream added to `STREAMS`
since without updating this list — the same class of bug the surrounding comment already
describes being fixed once, just not kept in sync as the app grew.

## Fix

Derive the deps from `STREAMS` itself instead of a hand-maintained literal:

```js
const worstAuto = React.useMemo(() => worstStream(ds, today),
  STREAMS.map(s => ds?.[s.dsField]?.length));
```

`STREAMS` is a module-level constant, so this array is the same length on every render (satisfies
React's dependency-array-shape expectations) and automatically covers any stream added to
`STREAMS` in the future — this bug class cannot recur a third time from the same cause. The
deliberate exclusion of manual `laborRows` (a stale device-local upload must never mask an auto
stream going dark — the #171 fix's own explicit design) is preserved for free, since `laborRows`
was never a `STREAMS` entry to begin with.

## Verification

- **Reproduced the exact bug with a regression test** before fixing: a two-render test where
  `lifelenzAttendanceRows` goes from entirely absent to loaded-but-9-days-stale, with every one of
  the OLD 10 tracked fields held fresh and unchanged across both renders. Ran it against the
  pre-fix code (temporarily stashed the fix) — **failed**, exactly as predicted: the checklist
  never surfaced the stale stream at all. Ran it against the fixed code — **passed**.
- Full suite: see commit body. `npm run build` clean, payload unchanged (pure logic change, no
  new imports beyond the already-exported `STREAMS`).
- A real gotcha hit while writing the test: this file's two pre-existing tests don't pin the
  system clock, relying instead on every `freshDs()` stream being equally stale against the real
  (uncontrolled) wall clock and comparing relative staleness between streams. My new test needed
  every untouched stream to read genuinely fresh, so it pins `vi.setSystemTime(TODAY)` for the
  duration of that one test (restored via `finally { vi.useRealTimers(); }`) rather than
  following the existing tests' looser convention.

## Separate, NOT a bug: "1 store missing this week's projection commit" persisting after a lock

Owner also reported: "I locked projections through 12/9, still see this message as well."
Checked directly — this is accurate, not a bug. Since the 2026-11-09 Rolling Forecast (Commit &
Drift) change (`src/app/changelog/5.713.js`), this specific checklist item was **deliberately
re-pointed from the old `lockedProjections` blob to the new `forecast_commits` table**
(`period_type='weekly'`, keyed by the Monday of the week) — "same slot, same checklist shape,
Lock→Commit label only," per that changelog's own words. **Measured `forecast_commits` directly:
0 rows, ever** — nobody has used the new "🔖 Commit this week" action (Projection Workspace →
Commit & Drift card) yet. The OLD Week/Month "Lock" mechanism the owner used is a real, separate,
still-fully-functional system (deliberately left untouched in the same 2026-11-09 change) — it
just isn't what THIS checklist item watches anymore. Not a defect to fix; a real naming/workflow
gap between two parallel systems worth knowing about. Told the owner plainly rather than treating
it as a bug to chase.
