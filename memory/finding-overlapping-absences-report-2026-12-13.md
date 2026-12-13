# Overlapping Absences report (2026-12-13)

## Background

Rowan's reports-scoping pitch (2026-12-13) included a store-level "coverage-risk" idea: who's
out + no coverage assigned. The owner's first response read as deferring it ("Let's beer the
plan" -- a typo for "let's SEE the plan"); he clarified he wanted to see a concrete plan before
deciding, not defer the decision. The plan presented two options:

1. **Cheap version**: flag a (store, day) where 2+ people are APPROVED off at once, using only
   `time_off_requests` data the app already loads. No LifeLenz integration, no new query.
2. **Bigger, schedule-aware version**: does the store actually have ENOUGH people scheduled that
   day (not just "more than one person is out") -- needs a LifeLenz schedule join.

Recommended building option 1 first. Owner approved ("yes to the time off report"). This is that
build.

## Why "Overlapping Absences", not "Coverage Gaps"

`storeCoverageStatus`/`computeCoverageGaps` in `src/engine/time-off.js` already own the name
"Coverage Gaps" for an unrelated, pre-existing concept: whether a store has a live
approval-routing chain assigned (can anyone actually approve/deny a request for this store),
not staffing. Reusing that name for a staffing-overlap report would have been confusing inside
the same file. New, distinct name for a new, distinct concept.

## What was built

- **`overlappingAbsencesReport()`** (`src/engine/time-off.js`): groups approved requests by
  `(loc, date)` within a window, flags any combo with `minOverlap` (default 2) or more people.
  Forward-looking by default (today..+90 days) since a planning tool about overlaps that already
  happened isn't actionable. `dateFrom`/`dateTo` override the window the same way
  `timeOffAdminActionReport`'s do. Only `'approved'` status counts -- pending isn't a confirmed
  absence yet. `scopePersonId` returns an empty report (one person can't overlap with only
  themselves) rather than erroring, so the shared scope-card wiring in `AdminReportsTab` needs no
  special case.
- **`overlappingAbsencesReportCsvRows()`**: flat export, one row per flagged day.
- **`AdminCoverageRiskTab`** (`src/views/time-off.js`): new "Overlapping Absences" tab under
  Reports, following the same scope-card + From/To date-range + CSV/PDF export pattern every
  other Reports tab uses (`AdminActionAuditTab`'s date-range UI copied directly). Shows a
  by-store summary (flagged-day count + max overlap) above the flat day-by-day list. When
  Individual tier is selected, shows an explanatory message instead of an empty table.

## What was deliberately NOT built

The bigger, schedule-aware version (real staffing-level check against LifeLenz schedule data) --
this is the cheap half only, as scoped and approved. A genuine "is this store actually
short-staffed that day" report is a real follow-on if this one proves useful, not built here.

## Tests

`src/__tests__/dispatch-overlapping-absences-2026-12-13.test.js` -- 16 tests: pure engine logic
(overlap detection, status filtering, window defaults/overrides, multi-day clamping, 3-way
overlap dedup, minOverlap threshold, scopeLocs/scopePersonId behavior, byStore summary sort) plus
2 rendered checks that `AdminReportsTab` actually wires the new tab in and exports correctly.
