# Time Off: approvals report, coming-up list, readable Audit Log (v6.359, 2027-01-01)

Owner list, 2027-01-01. What each part rests on, so nobody rebuilds it:

- **Above-store people have no store.** Their requests carry `loc=''`. `inReportScope(loc, scopeLocs)` in `src/engine/time-off.js` counts a
  blank store as the office (`OFFICE_LOC`), and the callers pass `balanceScopeLocs` (which includes it). Filtering on `!!r.loc` drops them
  silently: that is how they were missing from Detail, Snapshot, Response Time and Admin Actions. Overlapping Absences stays store-only.
- **Their decision notice.** `notifyTimeOffEvent` stores a blank store as NULL. An empty string fails the store rule on the notices table
  for an approver limited to a store list, so the insert was refused and nobody was told. Measured: 0 of 5 before, 15 of 15 for people
  with a store.
- **Who approved** exists only in `time_off_audit_log` (`request.approve`, `request.approve_bucket_override`), which only Time Off admins
  can read, so Reports > Approvals is admin-only. `loadTimeOffDecisionLog()` reads only decisions, page by page: the general log is mostly
  balance rows and the database caps a read at 1000.
- **Approval emails.** `time_off_comm_settings.approval_email_ids` (SQL: `supabase/schema-timeoff-approval-emails-2027-01-01.sql`). The
  approver's own session asks `time_off_approval_email_info(request)` after the approval; it leaves out the approver and the person the
  request is for. Email only, no in-app alert, and it can never fail the approval. The setting stays hidden and
  is never written until that column exists (`approvalEmailsReady`), so the app and the SQL can go in either order.
- **Audit Log.** `tidyAuditLog()` folds the database's own echo rows (`db.request.*`, `db.balance.change`) into the entry that caused them
  (same actor, within a minute), the balances of a new person into one line, and a day's draft autosaves into the last one. A row with no
  matching entry always stays: it is a change made outside the app. Measured on the live log: 1,300 rows read as 568 lines. Nothing is
  deleted from the table. `timeOffAuditDetails()` is the "Details" box; no ids, table names or JSON.
- **Calendar.** `CalPill` is the one pill for every Time Off calendar: color = type (`BUCKET_DOT_COLOR`, holiday = `--holiday`), filled with
  a check = approved, dashed = waiting. The printed calendar spells the colors out because a print page has no theme.
- **Approval Flow.** Owners are never listed. `canLeaveOut` marks the Director, admins and super admins for the print/export box.
- **Updates reach open pages.** The Time Off-only frame (`MinimalTimeOffShell`) had no update banner; it now shares `UpdateAvailableBanner`.
  `useIdleRefresh` (`src/lib/update-check.js`) reloads an outdated Time Off page after ten idle minutes, only when `pageIsBusy()` is false
  (no popup, no cursor in a box, nothing typed or ticked still on the page, no live Save/Submit/Record button), once per version. The full
  app keeps banner-only outside Time Off because uploads and long loads run there. A page opened before v6.359 needs one manual refresh.
