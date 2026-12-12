// @ts-nocheck
export default {version:'6.081', date:'2026-12-12', changes:[
  'Time Off > Reports: shipped the two admin reports the owner asked for 2026-12-07 during Time '
  + 'Off onboarding -- the request fell through a context-compaction boundary and was never '
  + 'built; a scoping pass confirmed both were cheap, low-risk builds, so this dispatch built '
  + 'them outright. **Invite Status**: per invited person, when they were invited, whether/when '
  + 'they accepted (pending_invites.consumed_at -- a real first sign-in), and their last login '
  + '(the existing time-off-last-logins Edge Function), so the owner/Molly can see who hasn\'t '
  + 'onboarded yet. Flags anyone invited more than 7 days ago with no sign-in as overdue, and '
  + 'shows "no invite record on file" for anyone invited before the staged-invite flow existed '
  + '(2026-12-08) rather than implying they were never invited. Sub-nav label carries a live '
  + 'overdue count, same convention as Denied Requests/Sync Exceptions.',
  'Time Off > Reports: **Payroll Entry List** -- for a chosen pay period, every APPROVED Time '
  + 'Off request overlapping it, the exact list Molly keys into LifeLenz by hand (Time Off isn\'t '
  + 'auto-synced there). Defaults the period picker to whichever QSRSoft pay period '
  + '(qsr_employee_pay_period_history) is currently open, same "default to the open period" UX '
  + 'Deputy\'s own payroll reports use -- never a computed/guessed biweekly anchor. That table is '
  + 'wage-gated RLS (Owner/Admin/DO); an account outside that role still gets the full report via '
  + 'a plain manual Start/End date picker instead of the auto-default. Grouped by store, people '
  + 'A-Z within each, same grouping convention the Balances Report detail already uses. New '
  + 'loader `loadQsrPayPeriods()`; new engine functions `inviteAcceptanceReport`/'
  + '`payrollManualEntryList`/`currentOpenPayPeriod` (src/engine/time-off.js). 22 new tests '
  + '(src/__tests__/dispatch-timeoff-admin-reports-2026-12-12.test.js) -- pure-logic coverage for '
  + 'the join/overlap/period-pick logic plus a rendered check that both tabs actually wire into '
  + 'AdminReportsTab. See memory/finding-timeoff-admin-reports-2026-12-12.md.',
]};
