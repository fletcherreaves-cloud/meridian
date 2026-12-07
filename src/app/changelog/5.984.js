// @ts-nocheck
export default {version:'5.984', date:'2026-12-07', changes:[
  'Time Off: added a standalone "Audit Log" section to Admin -> Reports -- a real, browsable ' +
  '"who changed what, when" screen (time_off_audit_log was previously only ever consumed as a ' +
  'side input to the Denied Requests/Detail reports). Chronological, newest first; filterable by ' +
  'date range, action type (derived live from the real rows, not a hardcoded list), and person ' +
  '(who did it, or who it was about). Each row gets a plain-English one-line summary -- "Alice ' +
  'submitted a Vacation request for Dec 10-12 (3 days)", "Denied Alice\'s request -- \\"blackout ' +
  'period\\"", "Granted Bob Time Off Admin access" -- with a compact before/after fallback plus ' +
  'an expandable raw-detail view for any action type without a one-line phrasing yet. No store/ ' +
  'patch/district scope picker on this section, unlike every other Reports section -- measured ' +
  'against the real schema first: time_off_audit_log has no location column, and most of its ' +
  'real action volume (policy.edit, admin.grant/revoke, balance.adjust, routing.edit) is org- or ' +
  'person-level, not store-level, so a scope picker would hide the common case rather than ' +
  'narrow it. New engine/time-off.js exports (timeOffAuditEntrySummary, auditActionLabel, ' +
  'distinctAuditActions, auditEntrySubjectPersonId, timeOffAuditCompactChange), all pure and ' +
  'unit-tested. See memory/finding-time-off-audit-log-viewer-2026-12-07.md for the live schema/ ' +
  'action-value measurement this was built from.',
]}
