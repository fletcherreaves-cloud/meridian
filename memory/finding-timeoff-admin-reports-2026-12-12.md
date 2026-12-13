# Two Time Off admin reports — built 2026-12-12

Owner asked for these 2026-12-07, during Time Off onboarding. The request fell through a
context-compaction boundary and was never built. A separate scoping pass (Rowan) confirmed both
were cheap, low-risk builds reusing existing infrastructure, not speculative — this dispatch
built them outright, as reports under Time Off > Reports' `AdminReportsTab` (new sub-nav
sections `invites`/`payroll`, same `REPORTS_SECTIONS`/`UnderlineTabs` pattern every other report
tab already uses — not `ReportShell.js`, which is a different, standalone component used by
route-registered reports outside this panel; `AdminReportsTab` has its own established
sub-section pattern (`AdminSyncTab`/`AdminAuditLogTab`/`AdminDenialsTab`) that these two follow
instead).

## Report A — Invite Status

`AdminInviteStatusTab` (src/views/time-off.js), backed by a new pure engine function
`inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now, staleDays })`
(src/engine/time-off.js). No new Supabase query — `pendingInvites` (`loadPendingInvites()`,
already existed for Bulk Import), `profiles`, and `lastLogins` (`loadTimeOffLastLogins()`,
already existed for Users & Balances' "Last login" badge) were all already being loaded by
`TimeOffPanel`; `pendingInvites` just wasn't wired into `loadAll()`'s admin-only batch before
this, and `profiles`/`lastLogins` weren't passed down into `AdminReportsTab`.

Joins pending_invites rows to profiles by `lower(email)` and to lastLogins by profile id.
`pending_invites.consumed_at` IS "accepted/account-created at" — it's set atomically by
`handle_new_user()`'s trigger on the recipient's real first `auth.users` row, so no separate
`auth.users.created_at` read was needed.

Five states, in sort priority: `stale` (invited >7 days ago, still not accepted — the one state
that actually needs a nudge), `pending` (invited, within the window), `not_sent` (staged but
nobody clicked Send), `no_record` (a real profile with NO matching pending_invites row at all —
anyone invited before the staged-invite flow shipped, 2026-12-08, or through a path that
bypassed it — shown explicitly rather than silently dropped or implied-never-invited), `accepted`.
A merged-away duplicate profile (`merged_into` set) is excluded from both the profile-match and
the no-record pass — it isn't a distinct person. Sub-nav label carries a live `stale` count, same
convention as Denied Requests/Sync Exceptions' own labels, computed once in `AdminReportsTab` so
the label and the tab's own rows can never disagree.

## Report B — Payroll Entry List

`AdminPayrollEntryTab` (src/views/time-off.js), backed by two new pure engine functions:
`payrollManualEntryList({ requests, periodStart, periodEnd })` (reuses `timeOffDetailReport`'s
own approve/deny/cancel join — filters to `status:'approved'` and overlap with
`[periodStart, periodEnd]`; a null `periodEnd` is treated as open-ended, since
`qsr_employee_pay_period_history.period_end` is nullable for an in-progress period) and
`currentOpenPayPeriod(periods, todayStr)` (picks the real period whose range covers today, or
the most recent past one on a gap, or the nearest upcoming one if every real period is still in
the future — never computes/guesses a biweekly anchor, per the dispatch's own explicit
instruction).

New loader `loadQsrPayPeriods()` (src/lib/supabase.js) reads `qsr_employee_pay_period_history`'s
real `period_start`/`period_end` columns (narrow select, ordered desc, bounded `limit`, deduped
client-side — PostgREST has no `SELECT DISTINCT`). That table's RLS is wage-gated (Owner/Admin/
DO only, `schema-qsr-employee-pay-history.sql`) — a Time Off admin outside that role legitimately
gets `[]` back; the tab falls back to a plain manual Start/End `<input type=date>` pair instead
of the auto-default picker in that case, so the report still works end-to-end for any Time Off
admin regardless of their `role`, just without the "currently open period" convenience.

List is grouped by store, people A–Z within each group — the same grouping/sort convention
`AdminReportsTab`'s own Balances Report detail (`balanceDetailGroups`) already uses, kept in the
view layer (not the engine) for the same reason that one is: `nameOf`/`storeLabelOf` aren't pure
engine concerns.

Deliberately NOT built: the LifeLenz `time_off_hours` reconciliation stretch Rowan's scoping pass
flagged — that's a separate owner decision gated on measuring identity-link coverage first, out
of scope for this dispatch. No CSV/PDF export either (not asked for); a reasonable follow-on if
Molly wants a printable copy, not built here to keep this a "just the plain approved-list"
report as scoped.

## Tests

`src/__tests__/dispatch-timeoff-admin-reports-2026-12-12.test.js` — 22 tests. Pure-logic coverage
for all three new engine functions (the join, the stale/not-sent/no-record state machine, the
merged-duplicate exclusion, the date-overlap filter including a request that starts before the
period and ends inside it, the period-pick fallbacks for a gap/all-future/empty input), plus a
rendered check that `AdminReportsTab` actually wires both new tabs in (not just that the engine
functions work in isolation — this repo's own "would this verification still pass if the wiring
were deleted?" rule).
