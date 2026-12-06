// @ts-nocheck
export default {version:'5.963', date:'2026-12-06', changes:[
  'Time Off: "Invite from LifeLenz Roster" renamed to "Invite from Employee Roster" (an info ' +
  'icon explains the real sourcing/freshness) -- the picker already drew from LifeLenz + ' +
  'Meridian\'s own org assignments, not just LifeLenz. For every employee with a work-domain ' +
  'email (mcdok.com/emeraldarches.com, sourced from the Organization Structure workbook\'s ' +
  'Operator/Supervisor/GM email columns), that email is now preferred for invites, with the ' +
  'other email on file shown alongside it, never dropped. A candidate with no email at all gets ' +
  'an inline prompt instead of a doomed "Invite" click; the email supplied there is remembered ' +
  '(new org_email_directory table) and the real magic-link invite goes straight to it.',
  'Admin > Reports > Utilization: selecting a scope instance (Operator/DO/OM/Patch/Location) now ' +
  'shows a compact "Structure" card -- the locations in scope and who\'s on the roster there, ' +
  'tier-grouped. DO/OM/Patch add a note that approval authority reaches everyone at those ' +
  'locations, not just the people listed as direct reports.',
]}
