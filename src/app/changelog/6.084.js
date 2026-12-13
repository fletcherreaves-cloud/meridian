// @ts-nocheck
export default {version:'6.084', date:'2026-12-13', changes:[
  'Time Off > Reports: new **Overlapping Absences** tab -- the cheap half of the store-level '
  + 'coverage-risk report Rowan pitched (owner asked to see the plan first before deciding; '
  + 'approved after review). Flags any store/day with 2+ people APPROVED off at once, forward-'
  + 'looking (today..+90 days by default, overridable), using only time_off_requests data the app '
  + 'already loads -- no LifeLenz schedule join. Named "Overlapping Absences" rather than '
  + '"Coverage Gaps" to avoid colliding with that existing, unrelated approval-routing concept of '
  + 'the same near-name. Same scope-card/export conventions as every other Reports tab. The '
  + 'bigger, schedule-aware version (real staffing-level check, not just "more than one person is '
  + 'out") stays a follow-on, not built here. New engine functions: overlappingAbsencesReport(), '
  + 'overlappingAbsencesReportCsvRows() (src/engine/time-off.js). 16 new tests '
  + '(src/__tests__/dispatch-overlapping-absences-2026-12-13.test.js). '
  + 'memory/finding-overlapping-absences-report-2026-12-13.md.'
]}
