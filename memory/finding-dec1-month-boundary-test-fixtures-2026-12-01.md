---
name: finding-dec1-month-boundary-test-fixtures-2026-12-01
description: "Owner reported '5 pre-existing test failures showing up on every PR since Dec 1' as a bug to fix ('Fix Dec-1 month-boundary OEPE/TPPH rollup bug'). Reproduced and traced to the real root cause: three test files' fixtures assumed 'today' or 'the 1st of the current month' always falls inside a report's default window, which breaks specifically on the 1st-5th of any month. Production code (lastClosedBusinessDay, ReportShell defaults, computeTargetsVsActual) was behaving exactly as designed the whole time -- this was a test-only bug, not a live one."
metadata:
  type: finding
---

# Dec-1 month-boundary OEPE/TPPH rollup "bug" (2026-12-01) — was a test-fixture bug, not a production one

## What was reported, and what it actually was

These 5 tests had been failing on every PR since the calendar crossed into December 2026
(#2091-#2096 all hit the same trio, each correctly flagged as pre-existing/unrelated per the
"measure, don't reason" standing rule, and tracked as a separate suggested task,
`task_fcf710fb`). The owner asked for it to actually be fixed rather than kept flagged.
Reproduced each failure directly before touching anything — no guessing from the test names.

**Root cause, confirmed by reading the real resolver/component code, not assumed:**

- `src/components/PanelControls.js`'s date-range presets (used by every report's default view,
  including `ReportShell`'s `defaultPresetId='28d'`) deliberately resolve their end date to
  `lastClosedBusinessDay()` (`src/utils/date.js`) — **never** literal "today." Its own doc
  comment: *"the last CLOSED business day... today's still-filling partial day"* is excluded by
  design, a standing rule (signature #4, `memory/plan-data-integrity-sweep.md`) that's recurred
  and been fixed five times already.
- `lastClosedBusinessDay(now)` is implemented as `businessDate(now) - 1 day`, **unconditionally**
  — it is always "yesterday's business day," regardless of what time of day `now` is. This is
  correct and intentional: today's business day isn't "closed" until the 4am cutover the *next*
  day.
- **The one case this breaks a same-month assumption:** on the 1st of any month, "yesterday's
  business day" is the *last day of the previous month*. Any report view whose default range
  anchors on `lastClosedBusinessDay()` therefore shows the *previous* calendar month on the 1st,
  not the current one.

Two of the three failing test files had fixtures built on the explicit (and, per their own
comments, deliberate) assumption that "the 1st of the current calendar month is safely inside
the MTD window regardless of [lastClosedBusinessDay's] lag." That's true on every day of the
month *except* the 1st — exactly the day it broke on.

The third file (`sweep-data-sourcing-targets-vs-actual-2026-11-17.test.js`) had a different
specific mechanism but the same root bug class: its fixture built "5 complete days" as
`[1,2,3,4,5].filter(d => d !== today.getDate())`. On any day 1-5 of the month, filtering today's
own day number out of `[1,2,3,4,5]` leaves only 4 days, not 5 — the test's hand-computed
expected values hardcode a literal `× 5` multiplier, so the actual Σ/Σ result silently diverged
from the test's expectation the moment the suite ran on the 1st-5th of a month.

**None of this touched production code.** `computeTargetsVsActual`, `metricSumRatio`/`metricRate`,
`dt-oepe-report.js`'s window computation, and `PanelControls.js`'s preset resolution are all
working exactly as documented. Confirmed directly: `targets-vs-actual.js` has exactly one
`new Date()` call, gated behind `range?.e ? ... : new Date()` — every failing test always
supplied an explicit `range.e`, so that fallback never executed; these functions are pure
functions of their explicit arguments, not implicitly coupled to the real wall clock.

## The fixes

- **`src/__tests__/dt-oepe-report-panel.test.js`** and **`src/__tests__/daypart-oepe-report-
  panel.test.js`**: both mount the REAL panel/component with no explicit `range` prop, so the
  component resolves its own default range internally via `lastClosedBusinessDay()`. Fixed by
  importing `lastClosedBusinessDay` from `../utils/date.js` and dating the fixture row at
  exactly that value — tautologically inside every one of the report's windows (MTD/LM/Last30/
  Last45/Last90/YTD, or whichever daypart-window the second report uses), since every window
  ends AT that same anchor, regardless of what day of the month (or year) the suite runs on.
- **`src/__tests__/sweep-data-sourcing-targets-vs-actual-2026-11-17.test.js`**: this file calls
  `computeTargetsVsActual` directly with an explicit `range` object (not through a component's
  own default-range resolution), so there was no need to match any live "today" at all. Replaced
  every `new Date()`/`now.getDate()` reference with a single fixed `NOW = new Date(2026, 5, 15,
  14, 30)` (2026-06-15, safely mid-month) used throughout the file. This removes the whole class
  of day-of-month fragility permanently, rather than patching the specific 1st-5th edge case —
  there's no live-clock dependency left in this file to break again on some *other* day.

## Verification

Reproduced each failure individually before fixing (`npx vitest run <file>` on each of the 3),
then re-ran each individually to confirm green, then ran the full suite: **959/959 test files,
8720/8720 tests passing** — the first fully clean run of the entire session (every prior PR this
session had this exact same trio as its only failures). Build: within payload budget (725.47 KB
/ 850 KB eager gzip).

`task_fcf710fb` (the standing suggested task tracking these as a known pre-existing issue) is now
resolved and dismissed — do not re-create it or re-flag this trio as "pre-existing/unrelated" on
future PRs; if they fail again, it's a real regression.
