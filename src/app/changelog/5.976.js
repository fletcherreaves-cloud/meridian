// @ts-nocheck
export default {version:'5.976', date:'2026-12-07', changes:[
  'Time Off: Role is no longer force-reset to "Manager" when "Time Off only" access is picked in ' +
  '"+ Add User Manually" -- an admin-tier role plus a Time Off lockdown is a real, supported ' +
  'combination (the real DENY-based lockdown holds regardless of role), and the old forced ' +
  'default was blocking it for no reason.',
  'Time Off: fixed a real bug on Admin > Reports > Sync Exceptions -- its "Invite" button never ' +
  'actually sent a sign-in link, only silently dismissed the row. Now sends the real invite (same ' +
  'mechanism every other invite path uses), with the same Account Access Type / Time Off Admin / ' +
  'Super Admin options as "Invite from Employee Roster", settable before clicking Invite.',
]}
