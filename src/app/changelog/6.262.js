// @ts-nocheck
export default {version:'6.262', date:'2026-12-19', headline:'Time Off-only accounts can now read only Time Off data, enforced by the database itself.', changes:[
  'Switched on a database rule so a Time Off-only account reads its Time Off data, its own profile and Time Off notifications, and nothing operational: no sales, labor, food cost, controls or report files, even if its login is used outside the app.',
  'Everyone else is unchanged: full accounts, admins and owners read the same rows as before. Checked live with real test sign-ins before and after, then the test accounts were removed.',
  'Turned on the saved "match to existing user" links in Sync Exceptions, so a match an admin confirms is kept and logged instead of failing to save.',
]};
