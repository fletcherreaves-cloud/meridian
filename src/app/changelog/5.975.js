// @ts-nocheck
export default {version:'5.975', date:'2026-12-07', changes:[
  'Time Off: Super Admin can now actually be granted from the UI -- previously the column and ' +
  'display existed but nothing could set it. New checkbox at "+ Add User Manually" invite time, ' +
  'plus a promote/demote control on existing admins (Settings > Time Off Admins).',
  'Time Off: "Invite from Employee Roster" can now apply the real "Time Off only" lockdown and ' +
  'grant Time Off Admin, the same mechanism "+ Add User Manually" already had -- previously this ' +
  'modal had no access-type or admin-grant option at all, so an invite sent from there always ' +
  'landed as a fully vanilla, un-locked-down profile. Defaults to Full Meridian access (same as ' +
  'the manual-entry form) so existing invite workflows are unaffected unless explicitly switched.',
]}
