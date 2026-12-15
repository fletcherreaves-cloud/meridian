// @ts-nocheck
export default {version:'6.127', date:'2026-12-15', changes:[
  'Time Off: Payroll start-date anchor (owner ask: "populate the dropdown for recent pay '
  + 'periods" from a single known pay-period date, alongside the real QSRSoft-sourced periods '
  + 'and the plain manual Start/End entry, never replacing either). New pure engine function '
  + '`recentPayPeriodsFromAnchor(anchorStart, {count, todayStr, periodDays})` (src/engine/'
  + 'time-off.js) walks the anchor forward/backward in exact 14-day steps. New `payrollStartDate` '
  + 'field in Time Off Settings > Grant & Carryover (editable admin view + read-only approver '
  + 'summary). Payroll Entry List\'s "Jump to a recent pay period" dropdown is now three-tier: '
  + 'real QSRSoft data wins when it exists; the anchor-computed periods fill in when it\'s empty '
  + 'but a payrollStartDate is set; the plain manual Start/End inputs are the final fallback -- '
  + 'the three states are never conflated, and a visible message always names which one is live.',
  'Time Off: JTC (Job Title Code) + Job Title columns on Payroll Entry List and five other '
  + 'reports that list individuals by name (owner ask: "add the Job Title Code of the employee '
  + '(JTC) and Job Title if we know it, else, list job title for supervisors and above"). One '
  + 'shared resolver, `resolveJobTitleDisplay()` (src/engine/time-off-grants.js): a known JTC '
  + 'resolves to its real benefit-guide label; an unmapped JTC leaves Job Title blank for an '
  + 'ordinary employee, but falls back to the role\'s own display label for '
  + 'area_supervisor/om/do/vp/owner/admin (gm excluded, per the owner\'s own "supervisor and up" '
  + 'wording). Wired into both the on-screen table AND the CSV/PDF export (never disagreeing) '
  + 'for: Payroll Entry List, At Risk of Forfeiture, Detail, PTO Summary (Comprehensive), and '
  + 'Manager Response Time (resolved for the approver). The Balances Report\'s "Balance Detail" '
  + 'export also got the two columns, but export-only -- its on-screen table\'s dense, two-row-'
  + 'per-person subtotal grid was judged too high-blast-radius to touch this pass. Skipped '
  + 'entirely (documented, not an oversight): Overlapping Absences (multiple names per row, no '
  + 'single person to attach a title to), Audit Log/Admin Actions (an event log with two distinct '
  + 'identities per row -- actor and subject -- not an employee roster), Invite Status and the '
  + 'Balances Report Summary export (superseded by the Detail variant that already has the '
  + 'columns). See memory/finding-payroll-anchor-jtc-job-title-2026-12-15.md for the full writeup.',
  '47 new tests across 5 new files (recent-pay-periods-from-anchor-2026-12-15.test.js, '
  + 'resolve-job-title-display-2026-12-15.test.js, dispatch-payroll-start-date-anchor-2026-12-15.'
  + 'test.js, dispatch-payroll-start-date-settings-2026-12-15.test.js, dispatch-jtc-job-title-'
  + 'other-reports-2026-12-15.test.js), plus header-shape updates to 4 pre-existing test files '
  + 'whose own assertions had to move from the old column count to the new one (the dispatch\'s '
  + 'own explicit instruction to add columns, not a regression).',
  'npm run build clean; full suite passing.',
]}
