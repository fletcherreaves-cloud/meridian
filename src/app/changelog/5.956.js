// @ts-nocheck
export default {version:'5.956', date:'2026-12-06', changes:[
  'Time Off > Admin > Policies: blackout dates can now be edited, not just added/removed (owner ' +
  'ask). `saveTimeOffBlackoutDate` was always an upsert-by-id at the data layer; the admin form ' +
  'just never offered a way to load an existing row back into it, so fixing a typo or a wrong ' +
  'date meant delete-and-re-add -- which also threw away the row\'s real id and its audit-log ' +
  'history under a fresh one. Each row now has an Edit button alongside Remove: it loads that ' +
  'row\'s real dates, reason, scope and override level back into the form (a store-scoped row\'s ' +
  'loc is unpadded to match the store picker), the form switches to "Edit blackout window" / ' +
  '"Save Changes", and a "Cancel edit" link returns to Add mode without saving. Saving now ' +
  'passes that row\'s real id through to the existing upsert instead of always inserting a new ' +
  'row.',
  'Fixed "Invite from LifeLenz Roster" silently dropping GMs (owner report). A `!r.personId` ' +
  'filter was written as "show who still needs an invite", but most GMs already have an account ' +
  'by now, so they were simply missing from the list rather than shown as already set up. Every ' +
  'manager-level+ roster row now shows regardless of account status; a row that already has an ' +
  'account gets a disabled "Already has an account" pill in place of the active Invite button.',
]}
