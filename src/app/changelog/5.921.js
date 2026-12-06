// @ts-nocheck
export default {version:'5.921', date:'2026-12-06', changes:[
  'Time Off (Vacation + PTO) -- real build, owner request 2026-12-05, schema already live. New ' +
  'panel (Test Kitchen, section People & HR) with four surfaces: My Time Off (balances, submit ' +
  'a request, my request list, draft autosave/resume), Approvals (full names, approve/deny), ' +
  'and an Admin tier (Users & Balances, Sync Exceptions, Policies) gated to Time Off Admins ' +
  '(admin/owner, or an explicit time_off_admins grant).',
  'Privacy guardrail enforced server-side, not just in the UI label: the requester sees only a ' +
  'count ("2 teammates already off these dates") via the new time_off_overlap_count() RPC ' +
  '(SECURITY DEFINER, returns an int, never rows); the approver reads full rows -- names ' +
  'included -- by design.',
  'Eligible-roster union (src/engine/time-off.js buildEligibleRoster) sources from BOTH ' +
  'LifeLenz (lifelenz_employee_roster/lifelenz_employee_contact) and the app\'s own org ' +
  'assignments (staff_assignments, resolved via the existing assignment-graph.js -- not re-' +
  'derived), with a per-person provenance badge. lifelenz_employee_roster is wage-gated ' +
  '(Owner/Admin/DO only) by its own RLS, so a non-admin caller legitimately sees fewer ' +
  'LifeLenz-confirmed rows -- documented, not a bug.',
  'Sync Exceptions guardrails: every action (Invite/Dismiss/Mark as transfer/Deactivate) is ' +
  'logged (time_off_audit_log, via a DB trigger for account-status/dismissal changes and an ' +
  'explicit app-side write for the one action -- "mark as transfer" -- neither trigger covers), ' +
  'and nothing is a dead end: a "Recently actioned" section reverses a deactivation or a ' +
  'dismissal in one click.',
  'Found and fixed two real bugs while wiring the schema to real code, both already corrected ' +
  'live in production before this UI shipped: (1) the RLS policies\' `= any((select ' +
  'public.my_locs()))` pattern failed with "operator does not exist: text = text[]" -- fixed to ' +
  'the proven `in (select unnest((select public.my_locs())))` pattern schema-rls-phase2-loc.sql ' +
  'already documents; (2) time_off_requests had no INSERT policy letting an admin award time ' +
  'off to someone else -- added an additive "admin insert" policy alongside the self-insert one.',
  'Deferred to a documented follow-up, not silently dropped: approval-routing mass-edit UI ' +
  '(Policies tab shows the resolved chain read-only today), escalation-timer automation (needs ' +
  'a scheduled job), and a separate mobile layout (this one is responsive instead).',
  'Entry chunk unchanged (1534.3 KB / 457.7 KB gzipped) -- the whole panel is one new lazy-' +
  'loaded chunk (25.5 KB / 7.4 KB gzipped), same lazyPanel() convention as every other panel.',
]};
