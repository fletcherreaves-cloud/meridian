---
name: plan-duplication-sweep-2026-12-01
description: "First formal run of the weekly self-maintenance sweep's 'duplication' dimension (memory/sweep-dimensions.md). Found and fixed two hand-rolled week-boundary computations that duplicate the shared weekStartOf() helper -- the exact bug class that helper was built to eliminate (changelog 5.059 found '23 distinct week-boundary computations across 13 files, of which 12 hardcoded a day' the last time this was audited). Also documents one look-alike that was investigated and correctly left alone."
metadata:
  type: finding
---

# Duplication sweep (2026-12-01) — hand-rolled week boundaries

## Why this dimension, and how it was picked

`memory/sweep-dimensions.md`'s rotation: `panel-contract` had just run (2026-11-30),
`data-sourcing` (2026-11-17) and `dead-code` (2026-11-28) had both run more recently than
never, and `duplication`/`doc-drift`/`settings-hygiene`/`kb-accuracy` had never run under the
`[sweep:<dimension>]` tag. `duplication` is first among the never-run set in the rotation's own
listed order.

## What was found

`src/utils/date.js`'s `weekStartOf()` carries its own standing warning in its doc comment: *"If
you find yourself computing a week boundary by hand, that is the bug."* It exists specifically
because `changelog 5.059` (an earlier sweep) found 23 independent hand-rolled week-boundary
computations across 13 files, 12 of which hardcoded a day of the week instead of reading the
live `settings.weekStartDay` (default 3 = Wednesday, "McDonald's standard" business week — the
app's `_weekStartDay` module state is wired from `settings.weekStartDay` in `App.js` and read by
`weekStartOf()`). Grepping for the same shape of hand-rolled arithmetic (`getDate() -
...getDay()`, `getDay()-3+7)%7`) found two more that had crept back in since:

1. **`src/views/record-day.js`** (the "Record Day" panel's weekly-record rollup) — hand-anchored
   to **Sunday** (`dt.getDate() - dt.getDay()`), a REAL, live divergence from the rest of the
   app, not just a latent risk. Every other weekly view (Schedule Summary, Smart Targets,
   Projections, Analytics' forecast/actual tables) already groups weeks Wed-Tue via
   `weekStartOf()`. This panel's "Best Week" sales/GC/etc. figures were being summed over a
   *different* 7-day window — not just a different label on the same data, but potentially a
   *different specific week* identified as "the record," and a sum that double-counts or omits
   days relative to how every other weekly report in the app slices the same calendar range.
   **Fixed**: `weekWednesday`-style hand-rolled `ws` replaced with `weekStartOf(dt)` directly
   (import added, one-line change at the rollup's inner loop).

2. **`src/views/scheduling.js`**'s own `weekWednesday()` helper — hardcoded day **3**
   (`(d.getDay()-3+7)%7`) instead of reading the live setting. Currently produces the *identical*
   numeric result to `weekStartOf()` (since the app default is also 3), so there is no visible
   behavior change today — but it would silently stop matching every other weekly view the
   moment `settings.weekStartDay` is ever changed away from Wednesday, the exact drift the
   shared helper exists to prevent. **Fixed**: `weekWednesday` is now `function weekWednesday(d)
   { return weekStartOf(d); }` (and exported, purely so a direct unit test could exercise it
   without rendering the full `SchedulingPanel`). Its 9 existing call sites are unchanged — same
   name, same signature, same return shape (a `Date`), so nothing downstream needed to change.

## What was investigated and correctly left alone

**`scheduling.js`'s OTHER function, `weekBounds(anchor)`**, also hand-rolls a Sunday-anchored
week (`d.getDate() - day`, no setting read) — looked like a third instance of the same bug at
first grep, but reading its only two call sites (`recentWeeks()`, `SyncPanel`) shows it is a
genuinely different concept: it generates a plain **calendar** Sun-Sat range for a human to
copy into a manual LifeLenz sync script's date-range arguments (`node /tmp/lifelenz-sync.mjs
"TOKEN" <start> <end>`), not a business-week grouping key — the code immediately converts the
result back through `weekKey(weekWednesday(sun))` to match against the real business-week keys
when checking "is this week's data already loaded." Changing `weekBounds` to a non-Sunday anchor
would make the displayed sync-range UI (and the command a human copies) show an unfamiliar,
non-calendar-week date range for no benefit — **not fixed, by design**, same category as
`panel-contract.md`'s own documented exceptions (a hand-rolled control that looks like the
pattern but serves a genuinely different purpose).

## Why this is Tier B, not Tier A

Record Day's fix changes real displayed numbers (which week is "the record," what its sum is) —
`sweep-dimensions.md`'s own tier rule: "Tier B — anything that changes visible behavior or
math." Shipped as its own clearly-flagged PR/changelog entry per that rule, not silently batched
with Tier-A noise. Scheduling.js's fix has no CURRENT visible effect (same default), but ships
in the same PR since it's the same root-cause pattern found in the same pass — matches the
established precedent of batching multiple findings from one dimension's sweep into one PR (see
`memory/panel-contract.md`'s 2026-11-02/2026-11-10 entries, which batched 3-13 panel conversions
per pass).

## Tests

- `src/__tests__/dispatch-sweep-duplication-record-day-week-anchor-2026-12-01.test.js` — renders
  the real `RecordDayTab`, feeds a sale on a known real Wednesday (2026-08-19), confirms the
  rendered "Week Of" column shows that Wednesday (not the preceding Sunday, 2026-08-16). Verified
  against the OLD code too (stashed the fix, kept the new test): fails as expected, proving the
  test is not vacuous.
- `src/__tests__/dispatch-sweep-duplication-scheduling-week-anchor-2026-12-01.test.js` — direct
  unit tests on the now-exported `weekWednesday()`: anchors on Wednesday at the default setting,
  anchors on Monday once `setWeekStartDay(1)` is set (impossible for the old hardcoded version),
  and matches `weekStartOf()` exactly for an arbitrary setting, proving it is a pure delegation.

Full suite: see the shipping PR's own stated numbers (per `memory/release-bar.md`'s "measured,
not assumed" rule — do not copy a count from this file forward without re-running it).

## A side-effect bug this fix itself caught: a fragile line-number-keyed test exemption

Adding one import line to `scheduling.js` for the fix above shifted every line below it by one,
which broke `src/__tests__/scroll-table-width.test.js`'s `EXEMPT` map — it was keyed by exact
line number (`'src/views/scheduling.js:178'`), and the shift turned a real, documented exemption
(`StoreScheduleTable`'s table legitimately has no `minWidth` because its columns already carry
per-column widths) into a reported false-positive violation. CLAUDE.md's own standing rule
against citing line numbers ("cite anchors, not line numbers") applies to exactly this failure
mode, just inside a test file instead of a memory doc or comment. Since this was caught directly
by an edit in this same PR, fixed it the same way the standing rule prescribes: the `EXEMPT` key
is now `file#enclosingFunctionName` (resolved by scanning for the innermost `function Name(...)
{ ... }` whose body actually contains the violation site — found and fixed a real bug in that
resolver along the way: `extractBraces` was matching the destructuring brace in
`function Name({ rows }) {`'s own parameter list as if it were the function body, because it
searched for the first `{` from the function keyword rather than starting from the brace the
declaration regex itself had already matched). Verified this survives a line shift the old key
couldn't, since that is the literal failure being fixed.
