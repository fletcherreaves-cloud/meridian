# Payroll start-date anchor + JTC/Job Title columns (2026-12-14/15)

## Two asks, one dispatch

### Ask 1 — payroll start-date anchor + recent-pay-period dropdown

Owner's verbatim ask: "Need to add to Time Off Settings a payroll start date. Use one payroll
start date range (ask input for one complete 2 week cycle) and populate the dropdown for recent
pay periods based on that. continue to allow the custom start and end entry as well."

This is deliberately the "invent a biweekly anchor" calculator `currentOpenPayPeriod`'s own
header comment (`src/engine/time-off.js`) explicitly said NOT to build, back when the real
QSRSoft-sourced pay-period dropdown first shipped. The owner is now explicitly asking for exactly
that calculator, as a THIRD, universally-available tier alongside (never replacing) the real data
and the manual Start/End inputs.

**Built:**
- `recentPayPeriodsFromAnchor(anchorStart, { count = 6, todayStr = null, periodDays = 14 })`
  (`src/engine/time-off.js`) — pure function. Walks the anchor forward/backward in exact
  `periodDays`-day steps (`anchorStart + periodDays*n` for integer n), returns the `count` most
  recent closed-or-current periods (`period.start <= today`), newest first. All date arithmetic
  runs in UTC milliseconds (explicit `T00:00:00Z` suffix on every `Date` construction, same
  convention `payroll-hours.js` already uses) so there's no DST/timezone drift and every offset
  is an exact multiple of 14 days — tested explicitly as the core correctness property across six
  anchor/today combinations including a leap day and `anchor === today`.
- `policies.payrollStartDate` (`YYYY-MM-DD` string) — a new field on the existing Time Off
  policies object, round-tripped through the same `saveTimeOffPolicies(form)` every other
  Grant & Carryover field already uses. Added to `AdminGrantCarryoverTab`'s "Carryover &
  proration" card as its own small "Payroll" sub-block (a new field, not an existing sub-block —
  nothing there already had a natural "payroll" home), and to the read-only approver summary
  view as a plain formatted-or-"—" line, same convention every other field on that screen
  follows.
- `AdminPayrollEntryTab` wiring: a new `anchorPeriods` memo only computes once the real
  `loadQsrPayPeriods()` load has resolved (`!loadingPeriods`) AND come back empty
  (`!periods.length`) AND `policies.payrollStartDate` is set — so a real load still in flight is
  never pre-empted by the anchor's own guess, and the real data always wins outright when it
  exists. `dropdownPeriods = periods.length ? periods : anchorPeriods` feeds the SAME "Jump to a
  recent pay period" `<select>`/`pickPeriod()` interaction, never a second UI. The informational
  message above the picker is now three-way and names exactly which tier is live (`periodSource`:
  `'real' | 'anchor' | 'none'`) — the old "No real pay-period data visible..." message now only
  shows in the true `'none'` state, and a new message explains the anchor-estimated state when
  that's what's showing.

### Ask 2 — JTC + Job Title columns

Owner's verbatim ask: "add the Job Title Code of the employee (JTC) and Job Title if we know it,
else, list job title for supervisors and above. to Payroll Entry report and other reports as
well."

**Resolved interpretation (the coordinator's call, implemented as given):** for every row, show
JTC + whatever Job Title it maps to via the real benefit-guide table (`GRANT_TABLE_BY_JOB_CODE`,
or the admin-managed `jobCodeTableFromTiers(benefitTiers)` when live — same fallback convention
every other benefit-tier consumer in this file already uses). When the JTC doesn't map (or
there's none on file), Job Title is blank for an ordinary employee — but for anyone whose
`profiles.role` is `area_supervisor`, `om`, `do`, `vp`, `owner`, or `admin`, it falls back to that
role's own `DEFAULT_ROLES` display label (`src/engine/permissions.js`) instead. `gm` is
deliberately **excluded** from this fallback tier, per the owner's own "supervisor and up"
wording — a GM's job title still comes from their real JTC if mapped (GMs do carry real JTCs —
00045/00541/00641, the "GM / Area Supervisor (Dept 30)" tier — so this is rarely a visible gap in
practice), never from the role label.

**One shared helper**, `resolveJobTitleDisplay({ jobTitleCode, jobCodeTable, role })`
(`src/engine/time-off-grants.js`), called from every report below rather than copy-pasting the
fallback rule per report. `roleDisplayLabel(role)` is its own small standalone piece (role id ->
`DEFAULT_ROLES` label), exported separately since a caller that already has a label in hand
doesn't need to re-derive it.

**Reports that got the two columns, on-screen AND export (never disagreeing):**
- **Payroll Entry List** (`AdminPayrollEntryTab`) — the explicit primary target.
- **At Risk of Forfeiture** (`AdminAtRiskTab` / `timeOffAtRiskReportCsvRows`).
- **Detail** (`AdminDetailReportTab` / `timeOffDetailReportCsvRows`).
- **PTO Summary / Comprehensive** (`AdminComprehensiveReportTab` / `timeOffComprehensiveReportRows`).
- **Manager Response Time** (`AdminResponseTimeTab` / `managerResponseTimeReportCsvRows`) —
  resolved for the **approver** (the report's own identity column), not the requester. Included
  deliberately even though it's an aggregate-by-approver report, not a per-employee roster list,
  because it does have one real named-individual identity column per row (the rule's own text:
  "a report that lists individual employees by name... not a pure aggregate/summary with NO
  per-person rows" — this has one).

**Got the columns in its export only, not on-screen:**
- **Balances Report "Balance Detail" export** (`timeOffBalanceDetailRows`). Its on-screen table
  (`AdminReportsTab`'s `balanceDetailGroups` rendering) is a dense, two-row-per-person,
  subtotal-bearing grid (`BAL_DETAIL_COLS`, used across the header row, two body rows per person,
  and two subtotal rows per store) — restructuring that grid's column count and subtotal-row
  blanking logic for two more columns was judged disproportionate blast radius for this pass
  relative to the benefit (the export already carries the real data; the on-screen view is a
  bigger, riskier lift). Flagged as a clean follow-on, not a gap nobody noticed.

**Skipped entirely, documented why (not an oversight):**
- **Overlapping Absences** (`overlappingAbsencesReportCsvRows`) — the row grain is
  `(store, day)`, with a single "Names" cell listing potentially several different people (each
  possibly a different job title). There's no one person per row to attach a title to without
  restructuring the report's whole shape.
- **Audit Log** (`AdminAuditLogTab`) and **Admin Actions** (`AdminActionAuditTab` /
  `timeOffAdminActionReportCsvRows`) — these are event logs, not an employee roster. Each row
  already carries up to TWO distinct identities (actor and subject) with different semantics; the
  ask's own framing ("list individual employees by name") fits a roster report, not an
  accountability log, and bolting one job title column onto a row with two different people would
  be actively misleading about whose title it is.
- **Invite Status** (`inviteAcceptanceReportCsvRows`) — an account-onboarding/lifecycle report,
  already shows an RBAC `Role` column; JTC/Job Title (an employment-classification concept) isn't
  what this report is about.
- **Balances Report "Summary" export** (`timeOffReportCsvRows`, the original 5-column text-dense
  export with its `includeAllEmployees`/`atRisk` sub-sections) — superseded by the Balance Detail
  export above, which already carries the per-person identity rows this ask cares about, in a
  real column shape rather than mashed text cells (`"Vacation: 10"`). Adding two more columns to
  the Summary's own 5-column shape would just duplicate what Balance Detail already does, in a
  worse format.
- **Eligibility Worksheet** (`AdminEligibilityTab`) — already has its own "Job Title" column, but
  through a *different* resolution mechanism (`resolveJobTitleByCode`, `lifelenz-shift-jobs.js`)
  that's integral to its own auto-grant-matching display, predating this dispatch. Left alone
  rather than bolting a second, differently-sourced "JTC" column onto a screen that already shows
  a job title a different way — a real follow-on if the owner wants the two reconciled, not
  silently done here.

## Tests
- `src/__tests__/recent-pay-periods-from-anchor-2026-12-15.test.js` (13 tests) — pure engine
  function: anchor-in-the-past-lands-on-today's-period, a non-trivial number of cycles back,
  `count` honored, the core multiple-of-14-days correctness property across 6 anchor/today
  combinations, a custom `periodDays`, and malformed-input safety.
- `src/__tests__/resolve-job-title-display-2026-12-15.test.js` (18 tests) — the shared resolver
  in isolation: known JTC, unmapped JTC for every ordinary role (including `gm` explicitly
  excluded), unmapped JTC for every supervisor-and-above role, JTC always wins over role, a
  caller-supplied `jobCodeTable`.
- `src/__tests__/dispatch-payroll-start-date-anchor-2026-12-15.test.js` (6 tests, rendered through
  `AdminReportsTab`) — the three-way dropdown state (anchor-populated / manual-only /
  real-data-wins-over-anchor) and JTC/Job Title rendering in `AdminPayrollEntryTab`.
- `src/__tests__/dispatch-payroll-start-date-settings-2026-12-15.test.js` (6 tests) — the new
  Settings field: renders, pre-fills, saves through `saveTimeOffPolicies` alongside every other
  field, and the read-only view.
- `src/__tests__/dispatch-jtc-job-title-other-reports-2026-12-15.test.js` (12 tests) — the four
  fully-wired "other reports" (a/b/c resolution cases + (d) on-screen-vs-export agreement, proven
  by mounting `AdminReportsTab`, clicking the tab, clicking Export CSV, and diffing the mocked
  `exportReportCSV` call's rows against the DOM text) plus `timeOffBalanceDetailRows`'s
  export-only a/b/c coverage and its blank-on-the-paired-PTO-row convention.
- Updated 4 pre-existing test files whose own header/row-shape assertions had to move from the
  old column count to the new one, per this dispatch's own explicit column-adding instruction
  (not a regression): `dispatch-payroll-entry-list-trailing-avg-2026-12-14.test.js`,
  `dispatch-pto-comprehensive-report-2026-12-08.test.js`,
  `dispatch-timeoff-admin-reports-r2-2026-12-13.test.js`,
  `dispatch-timeoff-detail-report-2026-12-07.test.js`,
  `dispatch-timeoff-users-ia-balances-report-2026-12-07.test.js`.

Full suite + build verified before the PR (see the PR body for the exact pass count).
