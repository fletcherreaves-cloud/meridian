// @ts-nocheck
export default {version:'5.987', date:'2026-12-08', changes:[
  'Added Bulk Import -- a standalone onboarding tool (Admin > Users and Time Off > Users) for ' +
  'inviting dozens of people at once instead of one at a time. Upload or paste a CSV (Name, ' +
  'Email, and optionally Role/Position Tag/Store(s) -- a missing optional column just leaves ' +
  'that field blank, never a hard parse failure); review an editable table with one row per ' +
  'person (Role select, Position tag, per-row Store scope). Every row is checked against both ' +
  'existing profiles and already-staged pending_invites by email -- a match renders as ' +
  '"Existing -- N changes" with the real field-level diff (role/store/tag) and needs an explicit ' +
  '"Apply this change" checkbox before it can be staged; a row with no changes needs no ' +
  'acknowledgment and is skipped, never silently re-staged. "Stage All" writes everyone eligible ' +
  '(new people via the same stagePendingInvite() the 5.985 pending-invites work shipped; an ' +
  'acknowledged change against a REAL existing user writes directly to profiles instead, since ' +
  'staging to pending_invites would be a silent no-op for someone who already has an account) ' +
  'with ZERO emails sent. A new "Send in waves" section lists everyone staged-but-not-sent ' +
  '(from this tool or any other invite surface -- pending_invites\' own consumed_at is the ' +
  'durable "already sent" marker, no new column needed) with checkboxes and a Send Selected ' +
  'action, separate from an "Already sent" list -- so a handful can go out today and the rest ' +
  'next week. New pure engine/bulk-onboarding.js (CSV parsing, role/store-name matching, the ' +
  'diff logic) plus a new loadPendingInvites() loader; no schema change. 46 new tests ' +
  '(dispatch-bulk-onboarding-import-2026-12-08.test.js). See ' +
  'memory/finding-bulk-onboarding-editor-2026-12-08.md for the design and judgment calls.',
]}
