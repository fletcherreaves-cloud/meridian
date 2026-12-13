# At-A-Glance "LifeLenz labor/schedule is 21 days old" — frozen freshness memo (2026-12-13)

Owner screenshot: At A Glance showed "🚨 Action required — LifeLenz labor/schedule is 21 days
old" at 7:40am. Measured, not assumed (CLAUDE.md's standing rule): the real LifeLenz pull
(`lifelenz-pull.yml`) had run successfully that same morning at 01:44 UTC — confirmed via the
GitHub Actions API run history (`conclusion: "success"`) and the run's own log, which shows
`[lifelenz-pull] per-schedule: 28/28 schedule(s) had at least one row upserted.` So the data was
genuinely fresh server-side; this was a client-side display bug, not a pull failure.

## Root cause

`src/views/at-a-glance.js`'s `worstAuto` memo (feeds the Action Checklist's "auto-sync may be
down" banner) depended on `STREAMS.map(s=>ds?.[s.dsField]?.length)` — the **length** of each
stream's array, not its content.

`_stLifelenz` (App.js's eager-load stage for the LifeLenz schedule) does a watermark delta-sync:
it fetches only rows whose `updated_at` moved since the last sync, then merges them via
`mergeLifelenzScheduleDelta()`. That merge function keys its internal Map by `loc + '|' + date`
— a delta row for a `(loc, date)` pair **already in the cached array replaces it in place**,
it doesn't append. Combined with the merge's sliding 180-day-back/30-day-forward window (one row
ages out the back edge for roughly every one added at the front edge on a normal day), the net
effect is that **`ds.schedRows.length` is typically IDENTICAL before and after a perfectly
healthy daily sync**.

Since the memo's only dependency was that length, and the length normally never changes, the
memo never re-ran — it froze on whatever severity verdict existed at the FIRST render where
`schedRows.length` last happened to differ (apparently ~21 days before the report), and every
real sync since then was invisible to it even though the underlying data was current.

This is the same **bug class** as the 2026-11-30 "LifeLenz Attendance is 9 days old" finding
(a dependency array that can't observe a real change) but a **different root cause** — that one
was a stream missing from a hand-maintained field list; this one is that `.length` is
fundamentally the wrong signal for ANY stream populated by a same-key-replace delta merge,
regardless of how the dependency list is built.

## Scope — this affects every delta-merged stream, not just LifeLenz schedule

Confirmed via `grep -n "mergeLifelenz\|mergeQsrActSummary\|Delta("` in `src/app/App.js`: 12
distinct `merge*Delta()` functions follow this exact same-key-replace-in-sliding-window shape
(`mergeLifelenzScheduleDelta`, `mergeLifelenzDarDelta`, `mergeLifelenzJobHoursDelta`,
`mergeLifelenzScheduleVarianceDelta`, `mergeLifelenzComplianceAuditDelta`,
`mergeLifelenzEmployeePerformanceDelta`, `mergeLifelenzPayrollReadinessDelta`,
`mergeHmeDtDelta`, `mergeQsrMcpDelta`, `mergeSquadleDelta`, `mergeQsrActSummaryDelta`,
`mergeLifelenzAttendanceDelta`). Every STREAMS entry fed by one of these was equally exposed.

## Fix

Changed `worstAuto`'s dependency array from `STREAMS.map(s=>ds?.[s.dsField]?.length)` to
`STREAMS.map(s=>ds?.[s.dsField])` — depend on the array's own **reference**, not a derived
number. `setDs` always constructs a brand-new array for any field it touches (even a delta
merge that replaces rows in place at the same count), so `Object.is` on the reference changes
on every real sync — delta or full-replace, length-changing or not — which is the one signal
that can't go stale this way. This is a generic fix: since it's driven by `STREAMS` itself
(same pattern the 2026-11-30 fix already established), it automatically covers every one of
the 12 delta-merged streams above, not just `schedRows`.

Applied the same fix to the sibling `latestLab`/`dataAge` memo (the "Data: X (Nd ago)" headline
at the top of the panel), whose own hand-listed dep array included `qsrActSummaryRows?.length`
— that field is populated by `mergeQsrActSummaryDelta()` at `App.js:3528`, the same vulnerable
shape. The other four fields in that memo (`laborRows`, `qsrFobRows`, `glimpseRows`, `cashRows`)
are plain full-replace loads with no delta-merge call site touching them, so this half of the
fix is defensive (no live incident measured for it specifically) rather than a second confirmed
regression — but the array-reference dependency is strictly correct for all five regardless, at
no extra cost.

## Verification

New regression test in `src/__tests__/at-a-glance-checklist-freshness.test.js`: renders with a
stale 1-row `schedRows`, then re-renders with a NEW 1-row array (same length) carrying a fresh
`updatedAt`, and asserts the banner clears. Confirmed this test **fails** against the pre-fix
`.length`-based dependency (temporarily reverted to verify, then restored) and **passes** with
the reference-based fix. Full suite (1135 files / 10962 tests) passes. Build clean, eager
payload 805.45 KB gzip (budget 850 KB).
