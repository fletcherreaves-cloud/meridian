// @ts-nocheck
export default {version:'6.075', date:'2026-12-12', changes:[
  'LifeLenz roster pull: salaried/non-scheduled employees (GMs especially) were silently missing '
  + 'from lifelenz_employee_roster. Root cause confirmed live: the roster pull\'s candidate '
  + 'employee-id list came ONLY from lifelenz_shift_assignments, so anyone with zero shift '
  + 'history there -- a real active GM, confirmed via qsr_employee_tenure -- was never even '
  + 'requested from employee_roster_report. Fix: also pull employmentsInScheduleTimeRange (the '
  + 'same GraphQL call pullShiftAssignments already uses live, daily) for the identical window '
  + 'and union its employment ids/names in. Additive only -- a failure here degrades back to the '
  + 'pre-fix shift-history-only behavior, never drops what shift history already found.',
  'Time Off base roster (buildEligibleRoster): a LifeLenz-only person (no profile, no '
  + 'staff_assignments entry) whose LifeLenz status is Terminated/separated no longer appears in '
  + 'the base Time Off roster -- there was no other reason for them to be listed. Measured 29 '
  + 'real terminated manager-tier people leaking this way live before the fix. A person already '
  + 'matched via profile/staff_assignment is unaffected -- the app\'s own assignment graph still '
  + 'wins over a stale/wrong LifeLenz status for them. LOA and unrecognized status strings are '
  + 'deliberately NOT excluded (never silently assumed inactive).',
]};
