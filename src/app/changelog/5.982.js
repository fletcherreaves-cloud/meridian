// @ts-nocheck
export default {version:'5.982', date:'2026-12-07', changes:[
  'Time Off: new "vacation requests are admin-managed" setting (default off). When on, employees ' +
  'see their vacation balance but the app directs them to contact their supervisor instead of ' +
  'submitting -- vacations are now committed ahead of the year and added to the record by an ' +
  'admin (Molly). PTO is never affected, whatever this setting is set to. New Admin Settings > ' +
  'Grant & Carryover toggle; new time_off_policies.vacation_self_service_locked column.',
  'Time Off: added a "? Help" entry point in the panel header, reachable from every tab including ' +
  'the real "Time Off only" lockdown. Simple request form (Bug / Question / Feature idea / Access ' +
  'issue + a short description) -- no SAGE wiring. Submits into the existing feature_requests ' +
  'table, tagged "Time Off · <category>" so it reads as its own filter chip in Feature Requests.',
]}
