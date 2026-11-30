---
name: finding-commit-this-week-wrong-monday-2026-11-30
description: "Owner clicked '🔖 Commit this week' (the action I'd just recommended for the 'missing projection commit' checklist item) and got 'Committed 0 store(s)... 28 skipped (no forecast captured yet for this week)' — screenshotted it. That claim was false: 440+ real weekly forecast captures already existed for the real current week. Root cause: projections.js's Commit action reused the grid's own weekStartDay-anchored `weekStart` state as the capture lookup's target_period, but the capture/commit system is deliberately Monday-anchored regardless of weekStartDay."
metadata:
  type: finding
---

# "Commit this week" reported 0/28 committed — real data existed, wrong date was queried (2026-11-30)

## What happened

Having just told the owner that the Action Checklist's "missing this week's projection commit"
item watches `forecast_commits` (empty) rather than the old Lock mechanism he'd used, he clicked
the "🔖 Commit this week" action to clear it. Result: *"Committed 0 store(s) to this week's live
forecast — 28 store(s) skipped (no forecast captured yet for this week, try again after the next
daily capture run)."*

## Why that claim was false (measured, not assumed)

Queried `forecast_rolling_captures` directly for `period_type='weekly'` with `target_period`
between 2026-11-23 and 2026-12-14 (the real calendar range spanning "this week" either way it
might be computed): **440 rows exist for `target_period='2026-11-30'` alone**, across many stores
and many `captured_date`s — the daily capture job has been running correctly and producing real
weekly forecasts for the real current week the whole time. `2026-11-30` is confirmed, by the
system clock itself, to be a real Monday.

## Root cause

`src/features/projections.js`'s `commitWeekForAllStores` (the "🔖 Commit this week" button's
handler) queried `loadRollingCaptures(loc, 'weekly', {fromDate: weekStart, toDate: weekStart})`
and saved the commit under `weekStart` — but `weekStart` is the component's OWN state variable,
deliberately anchored to **`settings.weekStartDay`** (default `3` = Wednesday) for displaying the
projection grid's week navigation (`const diff=(wsd-d.getDay()+7)%7||7`). On 2026-11-30 (a
Monday), that formula resolves `weekStart` to **2026-12-02** — matching exactly what the grid's
own header showed ("Week of Dec 2") in the owner's screenshot.

But `forecast_rolling_captures`/`forecast_commits` are **deliberately keyed by the real ISO
Monday, independent of `weekStartDay`** — the 2026-11-09 design's own explicit words (`src/app/
changelog/5.713.js`): *"weekly commits are keyed by the Monday of the week... deliberately
independent of `settings.weekStartDay`."* So the Commit action was querying
`target_period='2026-12-02'` — a date with **zero** real rows, since every real weekly capture is
keyed to an actual Monday (`2026-11-23`, `2026-11-30`, etc.) — while 440+ real rows sat right next
to it under the correct key. Every one of the 28 stores' lookups came back empty for the same
reason, producing the false "nothing captured yet" message for data that had existed the whole
week.

## Fix

Added `mondayOf(d)` to `src/engine/forecast-drift.js` (the shared pure client-side engine for
this feature) — same definition as `scripts/forecast-rolling-capture.mjs`'s own `mondayOf()`
(verified identical behavior with matching tests), kept as its own copy rather than making the
client-side engine import from a Node script. `projections.js` now computes
`thisWeekMonday = mondayOf(new Date())` once (memoized) and uses it — not `weekStart` — for both
the capture lookup and the `saveCommit` call. `weekStart` itself is untouched and still correctly
drives the grid's own display; only the Commit & Drift feature's date was wrong. `DriftPanel`'s
prop was renamed `weekStart`→`commitWeekMonday` to make the distinction explicit at the call site
and prevent the same mix-up from recurring.

## Verification

- Confirmed `mondayOf(new Date())` on the real system clock (2026-11-30) resolves to `2026-11-30`
  — the exact date with 440 real rows already measured above — not `2026-12-02`.
- New tests in `dispatch-rolling-forecast-capture-2026-11-09.test.js` for the new `mondayOf`
  export, mirroring the script-side version's own exact assertions (same real dates), plus a test
  reproducing the live bug directly: `mondayOf(new Date('2026-11-30T12:00:00'))` resolves to
  itself, explicitly asserted NOT to be `2026-12-02`.
- Full suite + `npm run build` — see commit body.
- `loadDriftRows` (the sibling function that reads back existing commits to compute drift) was
  NOT affected by this bug — it already keys its lookups off `c.targetPeriod`, the value stored
  ON each commit record itself, not off `weekStart`. Once a commit is saved with the corrected
  Monday, drift tracking works correctly for it with no further change.
