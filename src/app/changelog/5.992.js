// @ts-nocheck
export default {version:'5.992', date:'2026-12-08', changes:[
  'Time Off > Admin > Reports: new "PTO Summary" tab -- the comprehensive scoped PTO report ' +
  'from the long-pending backlog item (no surviving written spec beyond its one-line title). ' +
  'Re-measured first against everything the 2026-12-06/07 Reports push already shipped ' +
  '(Balances Report, Detail, Snapshot, Eligibility, Denied Requests, Audit Log, all already ' +
  'scoped via the same Organization/Operator/DO/OM/Patch/Location/Individual/Custom tier ' +
  'picker) -- real gap found: nothing rolled current balances + YTD usage + upcoming/scheduled ' +
  'time off + denial history + carryover/forfeiture risk into ONE screen/export for a scope, ' +
  'so answering "where do we stand on PTO across my patch" took four separate tabs.',
  'New engine function timeOffComprehensiveReport() (src/engine/time-off.js) re-uses ' +
  'timeOffUtilizationReport (balances/usage/at-risk) and timeOffDetailReport (requests) rather ' +
  'than re-deriving any balance or accrual math -- its only job is the per-person union of both ' +
  '(including anyone with an upcoming/denied request but no balance row yet) plus a plain ' +
  'status+date filter for "upcoming" (approved, not yet fully in the past) and "denied" (year-' +
  'independent). New timeOffComprehensiveReportRows() for the CSV/PDF export -- same ' +
  '{headers,rows} shape and exportReportCSV/exportReportPDF utilities every other Reports tab ' +
  'already uses. New AdminComprehensiveReportTab (views/time-off.js): KPI tiles (people, days ' +
  'granted, days used YTD, utilization %, upcoming, denied, at-risk of forfeiture), a one-line ' +
  'action banner (voice-by-role standing rule), and a per-person table -- reuses the existing ' +
  'shared scope card/tier picker, no new scoping logic.',
  '13 new tests (dispatch-pto-comprehensive-report-2026-12-08.test.js): engine-level coverage ' +
  'of the union case, the in-progress-vs-already-ended upcoming cutoff, scope narrowing, ' +
  'carryover-rule sensitivity, and the CSV row shape; render-level coverage that the new tab ' +
  'wires into AdminReportsTab, shows every KPI, offers CSV/PDF export, and narrows with the ' +
  'shared scope card. One pre-existing test (deny-reason-2026-12-06) had a too-broad "container ' +
  'never contains the bare substring PTO" assertion that the new sub-nav label legitimately ' +
  'tripped -- narrowed to the exact row text it was really checking for, same behavior covered. ' +
  'Full suite green, build clean. See ' +
  'memory/finding-pto-comprehensive-report-2026-12-08.md for the full inventory this was built ' +
  'from.',
]}
