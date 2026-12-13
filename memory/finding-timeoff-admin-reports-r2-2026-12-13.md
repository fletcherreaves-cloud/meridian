# Time Off admin reports, round 2 — built 2026-12-13

PM onboarding dispatch, owner-approved, following up on the two admin reports built 2026-12-12
(`memory/finding-timeoff-admin-reports-2026-12-12.md`). A separate scoping pass (Rowan) proposed
several more report ideas; the owner approved four specific items in his own words. All four
built in `src/views/time-off.js` (`AdminReportsTab` and its sub-tabs) and `src/engine/time-off.js`.

## 1. CSV/PDF export on Invite Status + Payroll Entry List

Both shipped 2026-12-12 with no export at all. Added the same button placement/labels/busy-state
convention every other report tab here already uses (`exportReportCSV`/`exportReportPDF`,
`src/utils/report-export.js`), backed by two new pure CSV-row builders:
`inviteAcceptanceReportCsvRows` and `payrollManualEntryListCsvRows` (engine/time-off.js).
`payrollManualEntryListCsvRows` reuses `fmtDaysCount()` so the exported "Amount" column reads in
whatever unit (days/hours) the org's display settings use, same as the on-screen list.

## 2. At-Risk-of-Forfeiture — promoted to its own report

`timeOffUtilizationReport()` already computed `report.atRisk`/`atRiskCount`/`carryoverRule`/
`carryoverCapDays` (2026-12-07) — it was only ever surfaced as a collapsed banner + "View people"
toggle inside Balances Report. New standalone tab `AdminAtRiskTab`, same scope-tiered pattern
(`REPORT_TIERS`/shared scope card) as its siblings, reusing the exact same `report` object
Balances Report already computes — the two can never disagree on who is at risk. New CSV builder
`timeOffAtRiskReportCsvRows` (near-zero new math, per the dispatch's own framing).

## 3. Admin Actions — admin-initiated-only audit filter

New tab `AdminActionAuditTab`, scoped by location tier + date range (unlike the general Audit Log
tab, which is deliberately unscoped — no location column on most of its rows, see that tab's own
header comment).

**How "admin-initiated" is measured**: `time_off_audit_log` has no actor-ROLE column at all —
every row's `actor_id` is simply `auth.uid()` of whoever called the write path
(`schema-time-off.sql`'s "self insert" policy: `actor_id = auth.uid() or actor_id is null`). So
the only real signal is the ACTION STRING itself, measured directly against every
`writeTimeOffAuditLog()` call site in `src/lib/supabase.js` (plus the two DB triggers that write
`account.*`/`exception.*` rows). Exactly three actions are reachable ONLY from the employee's own
Request form / draft autosave: `request.submit`, `request.draft_save`, `request.draft_expired`
(`_SELF_SERVICE_AUDIT_ACTIONS`, engine/time-off.js). Every other action — approvals, denials,
reopens, both override paths (`request.override_approve`, `request.approve_bucket_override`),
manual balance adjustments (`balance.adjust`), auto-grant applications (`balance.auto_grant`),
holiday/retroactive staged awards (`request.award`), balance-change decisions, admin-access
grants/revokes, account status changes, sync-exception dismissals, and every routing/policy/
blackout/benefit-tier settings edit — is written only from an admin- or approver-only surface,
never the plain employee flow, so it counts as admin-initiated by construction.
`request.cancel` is the one action reachable from EITHER side (My Time Off's own Cancel button,
or an admin cancelling someone else's pending request) — split by actor-vs-subject, same
convention `timeOffDetailReport()`'s own `cancelledBySelf` already uses
(`isAdminInitiatedAuditEntry`).

New engine function `timeOffAdminActionReport({ auditLog, requests, roster, scopeLocs,
scopePersonId, dateFrom, dateTo })` resolves a subject person and a location for action types
whose own before/after payload carries neither (`request.cancel` has no payload at all;
`balance.adjust`/`balance.auto_grant` and `admin.grant`/`revoke`/`account.*` carry a person but no
loc) by joining against the already-loaded `requests`/`roster` arrays — never a new query.
New CSV builder `timeOffAdminActionReportCsvRows`.

Refactored `AdminAuditLogTab`'s per-row rendering into a shared `_auditLogRow()` helper so the
general Audit Log tab and this new tab render an audit row identically (same name-shown ==
name-opened invariant, same plain-English summary + "Details" field-diff expand) rather than two
slightly different implementations drifting apart.

## 4. Manager Response Time — new metric

New tab `AdminResponseTimeTab` + engine function `managerResponseTimeReport({ requests, auditLog,
scopeLocs, scopePersonId, slowHoursThreshold })`. Genuinely new math (not a reformat), but built
directly on `timeOffDetailReport()`'s own already-joined rows (`requestedAt`/`decidedAt`/
`decidedByActorId`) rather than a second request<->audit-log join — so it can never disagree with
Detail/Payroll Entry on who decided what or when. Groups by `decidedByActorId`, excludes
pending/cancelled rows and any row missing either timestamp, computes avg/median/max turnaround
in hours, and flags anything slower than the threshold (default 72h / 3 days). New CSV builder
`managerResponseTimeReportCsvRows`.

Shares the Detail tab's own `detailAuditLog`/`loadingDetailLog` load (widened the triggering
`useEffect` to fire for `section === 'detail' || section === 'responsetime'`) rather than a
second fetch of the identical rows.

## Explicitly not built

A store-level coverage-risk report ("who's out + no coverage assigned") — the owner deferred this
one pending more thought on how it would actually integrate. Not touched at all.

## Tests

27 new tests, `src/__tests__/dispatch-timeoff-admin-reports-r2-2026-12-13.test.js`:
- `isAdminInitiatedAuditEntry` / `timeOffAdminActionReport`: the self-service exclusion, the
  `request.cancel` actor-vs-subject split, location/person scope resolution (including the
  no-payload/no-direct-loc fallback chain), date-range filtering, sort order.
- `managerResponseTimeReport`: turnaround-hours math (exact 4h/100h fixtures), grouping, the
  slow-threshold flag at two different thresholds, agreement with `timeOffDetailReport` on which
  rows count as decided.
- CSV-row-builder shape tests for all five new exporters.
- Rendered checks that all four items actually wire into `AdminReportsTab` (export buttons fire
  the real exporters with the real data; each new tab renders real rows from real fixtures, not
  just that the pure engine functions work in isolation).

Full suite (10,899 tests) and build pass. Eager-payload gzip budget: 804.30 KB vs. an 850 KB
budget (45.70 KB headroom), up from a measured 802.91 KB baseline (same commit, pre-dispatch) —
`time-off.js`'s own lazy chunk grew 263.31 KB → 278.00 KB raw (63.92 KB → 65.98 KB gzipped) but
is not part of the eager modulepreload set, so this dispatch's real cost to initial page load is
negligible.
