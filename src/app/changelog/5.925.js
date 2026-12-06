// @ts-nocheck
export default {version:'5.925', date:'2026-12-06', changes:[
  'Time Off > Admin > Sync Exceptions now runs on a real day-over-day LifeLenz roster diff instead ' +
  'of a single snapshot. Fixes a live bug: "Flagged inactive" could never fire, because it ' +
  'checked for a lowercase "inactive" that real LifeLenz data never uses (it says Active / ' +
  'Terminated / LOA). The same bug let terminated people into the "New or possibly eligible" list. ' +
  'Each row now says why it is listed and when, e.g. "LifeLenz: Active → Terminated 2026-12-04" or ' +
  '"New in LifeLenz 2026-12-05". People who were already on the roster before tracking began ' +
  'are no longer listed as "new". Crew Person, Crew Trainer and Backup Maintenance job codes are ' +
  'never suggested.',
  'The daily LifeLenz pull now records each roster status change (and each first-seen person) at ' +
  'the same read-before-overwrite moment it already uses for pay-rate history. The new table is ' +
  'a DRAFT migration (supabase/schema-lifelenz-roster-status-changes.sql) that has NOT been run ' +
  'yet. Until it is, the pull warns once per run, and Sync Exceptions shows a banner and keeps ' +
  'working from the snapshot alone.',
  'Also fixed: the pull\'s pay-rate change detection and the Time Off roster loaders each read ' +
  'lifelenz_employee_roster unpaged, so they were silently capped at 1000 of its 1924 rows ' +
  '(measured live). The pull\'s read is now scoped per store, and the loaders now page through ' +
  'every row.',
  '28 new tests in src/__tests__/time-off-sync-exceptions.test.js.',
]};
