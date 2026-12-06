// @ts-nocheck
export default {version:'5.953', date:'2026-12-06', changes:[
  'Fixed a real data-leak bug in Time Off\'s Users & Balances table: owner report ("still showed ' +
  'crew people") traced to `buildEligibleRoster()`\'s LifeLenz-only merge branch (src/engine/' +
  'time-off.js) having NO job-title filter at all -- every active LifeLenz roster row that didn\'t ' +
  'already match a Meridian profile or staff_assignment (the roster is ~1400 people, mostly crew, ' +
  'per detectSyncExceptions\' own header comment two sections below) landed in the admin table ' +
  'unconditionally.' +
  '\n\n' +
  '`detectSyncExceptions()` already excludes `NON_MANAGER_JOB_CODES` (Crew Person / Crew Trainer / ' +
  'Backup Maintenance) from its own "new or possibly eligible" list -- but that filter was never ' +
  'applied to the BASE roster Users & Balances itself reads, which is built entirely separately ' +
  'by `buildEligibleRoster()`. Same exclusion now applied there too: an unknown/unmapped job code ' +
  'still gets listed ("possibly eligible," never silently dropped -- the same policy the existing ' +
  'filter\'s own call site already documents), only the three confirmed non-manager codes are ' +
  'excluded. A person already matched via a real profile or staff_assignments row is never ' +
  'affected -- the new check only gates the LifeLenz-only branch, which already skips anyone ' +
  'already found above it.' +
  '\n\n' +
  '3 new tests (src/__tests__/time-off-engine.test.js): a known crew code is excluded entirely, ' +
  'an unknown code is still listed, and a crew code on an already-profile-matched person never ' +
  'suppresses that (correctly separate) row. Full existing suite (142 time-off tests) re-run ' +
  'clean -- no sibling behavior (Sync Exceptions, e2e harness, stress) changed.',
]}
