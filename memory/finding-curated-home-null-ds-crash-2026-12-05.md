---
name: finding-curated-home-null-ds-crash-2026-12-05
description: Fixed a real crash-then-recover on a cold ?panel=curated-home deep link, found incidentally by Osei while verifying v5.918's cloud-data-race fix -- getLatestBriefDate read ds.laborRows/ds.ctrlRows/ds.peaksSvcRows/ds.qsrActSummaryRows directly, with no null guard, even though computeMorningBrief already guards this exact race one function below it.
metadata:
  type: finding
---

# Curated Home null-`ds` crash in `getLatestBriefDate` (2026-12-05)

## What Osei found

While verifying v5.918's Curated Home cloud-data-race fix (PR #2172,
`memory/finding-curated-home-race-fix-2026-12-05.md`), Osei noticed `getLatestBriefDate`
(`src/features/morning-brief.js`) has no null guard on `ds`, unlike its neighbor
`computeMorningBrief` a few lines above, which already guards the identical race (`ds = ds ||
{}`, with a comment explicitly citing Curated Home by name). Flagged as a separate, unrelated-
but-adjacent bug rather than folded into that PR, since it was outside that dispatch's scope.

## Root cause

`CuratedHomePanel` (`src/views/curated-home.js`) calls `getLatestBriefDate(ds)` as its very first
hook — a `useState` initializer (`const [briefDate] = React.useState(() =>
getLatestBriefDate(ds));`) — **before** `computeMorningBrief` ever runs. So on a cold
`?panel=curated-home` deep link, where `ds` is still `null` (the same brief window before
App.js's data hydration finishes that v5.917's inventory.js fix and v5.918's race fix both
already guard against elsewhere), `getLatestBriefDate` throws `Cannot read properties of null
(reading 'laborRows')` before `computeMorningBrief`'s own existing guard ever gets a chance to
protect anything — same class of bug as `src/__tests__/dispatch-inventory-null-ds-crash-2026-12-05.test.js`
(#2171), a React-error-boundary-caught, non-fatal crash-then-recover, not cosmetic.

## The fix

Added the identical `ds = ds || {}` guard to `getLatestBriefDate` itself, matching
`computeMorningBrief`'s existing convention one function above it exactly. No other behavior
change — with `ds` null, every `(ds.xRows||[])` read now sees `[]` instead of throwing, and the
function falls through to its existing `if(!allDates.length) return closed;` branch, returning
`lastClosedBusinessDay()` — the same fallback it already returns for a real `ds` with no rows at
all.

## Verification

New test `src/__tests__/dispatch-curated-home-null-ds-crash-2026-12-05.test.js`:
- Calls the real exported `getLatestBriefDate(null)` directly and asserts it returns a `Date`
  without throwing.
- Mounts the real exported `CuratedHomePanel` with `ds:null` (no mocking of morning-brief.js —
  this exercises the actual call site, not a pure-function unit test of the helper alone, per
  the standing "verification must touch the call site" rule).

Confirmed non-vacuous directly, not assumed: stashed the fix (`git stash push -u -- src/features/morning-brief.js`)
and re-ran the test — it reproduced the exact crash (`Cannot read properties of null (reading
'laborRows')` at `getLatestBriefDate`, thrown during `CuratedHomePanel`'s mount) and failed;
restored the fix and it passed. All 18 morning-brief/curated-home test files (129 tests) and the
full suite/build are clean.

## Scope note

This is the second of two follow-up findings Osei filed while verifying v5.918 (the other,
`task_e506acd9`, is the labor-merge/T3 residual race — a larger, separate fix left for its own
dispatch). This one was small and clear-cut enough to fix directly rather than dispatch.
