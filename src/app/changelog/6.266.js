// @ts-nocheck
export default {version:'6.266', date:'2026-12-19', headline:'Bulk Import previews the Time Off staging sheet before anything is saved, using the LifeLenz email on file by default.', changes:[
  'Uploading the staging sheet opens a dry run: every person shows as ready or needing attention, with the reason, and nothing is saved until you press Stage. Stage never sends an invite.',
  'The invite email is the LifeLenz email on file when exactly one LifeLenz person matches, otherwise the email in the sheet. Both are shown and each row can be switched. Placeholder LifeLenz addresses are never used, and a blank Email column is fine when LifeLenz has the address.',
  'Roles are mapped only when obvious (GM, AGM, CSM, department managers, AS, DO, OM, Owner); anything else is flagged for you to pick. Store maintenance staff are left out.',
  'Store(s) accepts store numbers or names, ALL, a state, or Assigned Patch from the org chart. Home Store is required for everyone below owner.',
  'Each person\'s allotment for next year is worked out with the same benefit guide rules Apply Auto Grants uses, from job code and hire date (taken from LifeLenz when the sheet leaves them blank), and staged so the balances exist from their first sign-in. A filled override wins. Rows missing a hire date or job code are flagged. People who already have an account are left for Grant & Carryover.',
  'First, second and third approvers are matched by name or email and staged by email. Apply approver routing turns them into real routing once both people have accounts, and can be run again safely. The third approver is escalation only.',
  'Choosing All stores when inviting someone below owner or admin now saves the list of open stores. Before, it saved no stores at all, so those people saw nothing.',
]};
