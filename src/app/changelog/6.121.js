// @ts-nocheck
export default {version:'6.121', date:'2026-12-14', changes:[
  'Payroll Entry List: for HOURLY employees, the day→hours conversion now uses a real measured '
  + '4-pay-period trailing average (owner\'s verbatim ask) instead of the flat admin-set '
  + 'hoursPerDay. Sums Regular+Overtime per pay period from qsr_employee_pay_period_history, '
  + 'takes the 4 most recent CLOSED periods (or fewer for a new hire -- 1-3 closed periods '
  + 'average what exists, never blocked on a fixed count), a REAL per-period week-span '
  + '((end-start+1)/7, never an assumed-biweekly constant), then avgHoursPerWeek/5 for the '
  + 'explicit five-day-week basis. Salaried employees are unaffected -- they keep the flat '
  + 'org-wide number. `src/engine/payroll-hours.js` (trailingAvgHoursForPeriods/'
  + 'avgHoursPerDayByGeid/classifyAndAverage).',
  'Hourly/salaried classification (AskUserQuestion-locked, 2026-12-14): a benefit-tier label '
  + 'containing "Salaried", or the exact "GM / Area Supervisor (Dept 30)" tier, = salaried; '
  + 'everything else (including Certified Shift Manager, and any unmapped job code) = hourly by '
  + 'default. A new per-person override map (`payBasisOverrides`, time_off_policies.'
  + 'pay_basis_overrides jsonb -- see schema-time-off-pay-basis-overrides-2026-12-14.sql, not yet '
  + 'run live) wins unconditionally when present -- plumbing built ahead of the owner\'s actual '
  + 'exception list (a handful of Assistant GMs), no settings UI yet. '
  + 'src/engine/time-off-grants.js\'s classifyPayBasis/tierLabelForJobCode/isTierLabelSalaried.',
  'The real identity-bridge blocker this depended on: qsr_employee_pay_period_history is keyed '
  + 'by QSRSoft\'s geid; Time Off profiles have none, and geid/LifeLenz\'s person_key are two '
  + 'confirmed-separate id systems (short numeric vs. UUID) -- not a config fix. New '
  + 'scripts/lib/geid-match.mjs (pure two-pass matcher: exact (loc, name), then a '
  + '(loc, job_title_code[, hire_date]) fallback -- same shape scripts/lifelenz-pull.mjs\'s own '
  + 'resolveRosterPersonKeys() already uses) wired into '
  + 'scripts/qsrsoft-employee-roster-pull.mjs (runs after its existing qsr_employee_tenure '
  + 'upsert, server-side name read only, never exposed client-side). New qsr_geid_link table '
  + '(schema-qsr-geid-link-2026-12-14.sql, not yet run live) -- same wage-adjacent RLS gate '
  + '(admin/owner/do + accessible_locs) as qsr_employee_pay_period_history itself, no name '
  + 'column at all.',
  'On-screen Payroll Entry List and its CSV/PDF export now resolve through the SAME '
  + 'classifyAndAverage() call (src/engine/payroll-hours.js), so they can never disagree. Reuses '
  + 'fmtDaysCount/toDisplayAmount completely unchanged. A substituted real average is visibly '
  + 'flagged ("(avg)" on-screen, "(trailing avg)" in the CSV/PDF) whenever it actually changes '
  + 'what\'s displayed -- a data-driven figure must name its basis, never look identical to the '
  + 'flat default. Every pre-existing call site that omits the new options behaves byte-identical '
  + 'to before this dispatch.',
  'Scope (owner-locked, decision #3): this real figure applies to the Payroll Entry List only -- '
  + 'Balances Report / Detail Report keep the flat admin-set conversion for now.',
  '44 new tests: payroll-hours-trailing-average-2026-12-14.test.js (the math, isFinal/period-end '
  + 'edge cases, 1-3-period partial history, classification, override plumbing), '
  + 'geid-match-2026-12-14.test.js (both matching passes, ambiguous/unresolved discipline, '
  + 'hire-date cross-check semantics), dispatch-payroll-entry-list-trailing-avg-2026-12-14.'
  + 'test.js (the actual CSV wiring: hourly gets the real average, salaried never does, backward '
  + 'compatibility for every existing call site).',
  'Neither new SQL migration has been applied to production Supabase yet -- see the PR body for '
  + 'exactly what to run and how to verify (memory/plan-payroll-hours-trailing-average-'
  + '2026-12-14.md\'s Status section).',
]}
