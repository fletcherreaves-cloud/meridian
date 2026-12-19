// @ts-nocheck
export default {version:'6.259', date:'2026-12-19', headline:'Prepared the database-side limit so Time Off-only accounts can read only Time Off data (not switched on yet).', changes:[
  'Drafted a database rule so a Time Off-only account can read Time Off data, its own profile and notifications, and nothing operational, even if its login is used outside the app. It is a reviewed draft only: nothing was applied to the live database and the app behaves exactly as before.',
  'Everyone else is unchanged by the draft: full accounts, admins and owners read the same rows as today. Tested against a copy of the live access rules with simulated sign-ins.',
]};
