// @ts-nocheck
export default {version:'5.962', date:'2026-12-06', changes:[
  'Time Off: denying a request now prompts for a reason (owner ask: "add a text block to input ' +
  'a reason when denying a request please. needs to be logged and communicated to employee"). ' +
  'One shared DenyReasonModal across all three places a request can be denied -- Approvals, the ' +
  'Team Calendar day drill-down, and the person drill-down\'s request history. The logging and ' +
  'employee notification were already built into decideTimeOffRequest(); no UI ever collected a ' +
  'reason to pass it. Cancel denies nothing; an empty reason is sent as null, not a blank string.',
  'New Admin > Reports > "Denied Requests" sub-section: every denied request, who denied it and ' +
  'why (joined from the audit log, since the reason was never a column on the request itself), ' +
  'with a live count on its tab label. "Undo (reopen)" sends a denial back to Pending for a real ' +
  'second look through the normal approve/deny flow -- never straight to Approved, so blackout ' +
  'and balance-floor checks still run -- and the employee is told it was reopened for review.',
]}
