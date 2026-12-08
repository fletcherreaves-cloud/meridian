# "Build comprehensive scoped PTO report" -- inventory + what shipped (2026-12-08)

> Overnight follow-on, owner pre-authorized ("make decisions you know I'd approve"). Opened as a
> draft PR for morning review -- not merged by this session.

## The backlog item

A long-pending backlog line, worded only as **"Build comprehensive scoped PTO report"** -- no
further written spec survives from whenever it was first requested (not in `memory/
project-backlog.md`, not in any commit message, not in any `memory/*time-off*`/`*pto*` file).
Per this repo's own standing rule ("never assume a backlog item is still undone without checking
the real code first"), the whole 2026-12-06/07 Time Off Reports push had to be re-measured before
writing any code, since a LOT shipped in that window that could plausibly already satisfy this.

## Inventory: what `AdminReportsTab` (src/views/time-off.js) already ships, scope, and view modes

All eight sub-tabs share the SAME `REPORT_TIERS` scope picker (Organization / Operator / DO / OM
/ Patch / Location / Individual / Custom) and the same `scopeLocs`/`scopePersonId` resolution
(`_reportsScopeLocs`) -- re-verified directly against the live code at the time of this dispatch:

| Tab | Covers | Scope | View modes | Export |
|---|---|---|---|---|
| **Snapshot** | Pending approvals, off-this-week, at-risk count, utilization %, a current-month calendar, by-store bars | shared tier picker | boxes/chart/calendar only | **none** -- no CSV/PDF/print |
| **Eligibility** | Per-title benefit-guide eligibility + bulk auto-grant | shared tier picker | worksheet, group-by-location toggle | print only |
| **Balances Report** (`utilization`) | Current balances (granted/carried-in/used/adjusted/available), both buckets, YTD usage, utilization %, at-risk-of-forfeiture banner + full at-risk list, per-person detail, utilization-by-store | shared tier picker | table | **CSV + PDF** (summary), **CSV + PDF** (full per-person Balance Detail) |
| **Detail** | Every individual request: status, requested/decided dates, who decided/cancelled, deny reason -- filterable by status (pending/approved/denied/cancelled) | shared tier picker | **table / calendar / combo** | CSV + PDF + print (follows active view mode) |
| **Denied Requests** | Every denied request, who denied it, why, with an Undo action | org-wide, no tier picker | list | none |
| **Sync Exceptions** | New/eligible + flagged-inactive roster sync issues | n/a | list | none |
| **Audit Log** | Every `time_off_audit_log` row, filterable by action/person | deliberately no loc scope (see its own header comment -- most actions carry no `loc`) | list | none |

`timeOffUtilizationReport()` (engine) already computes balances + YTD usage + at-risk/forfeiture,
including a `byPerson` extension (every person with a balance in scope, granted/used/available
split by bucket). `timeOffDetailReport()` already computes every request's status, dates, and
decision provenance, filterable by status and scope -- so "upcoming" (approved + future-dated)
and "denial history" (denied) are each answerable TODAY by picking the right status filter on
Detail, and "carryover/forfeiture risk" is already a first-class field on Balances Report.

## The real gap

None of the above puts all five pieces the backlog item's own wording names -- **current balances
(vacation + PTO), YTD usage, upcoming/scheduled time off, denial history, and carryover/
forfeiture-risk flags** -- **on one screen, in one export, for one scope.** Today, answering "where
do we stand on PTO across my patch" (the DO/Operator question this item is actually about) takes
four stops: Balances Report for balances+usage+risk, Detail filtered to `approved` to see who's
upcoming, Detail filtered to `denied` (or the separate Denied Requests tab) for denial history,
and manually cross-referencing the at-risk banner's names against all of it. Snapshot comes
closest to a "one screen" feel but has **no export at all**, no YTD-usage numbers, no denial
count, and no balance breakdown -- it's a quick status glance, not a comprehensive report.

This is a genuine, narrow gap, not a case for building something redundant.

## What shipped

**`src/engine/time-off.js`**: `timeOffComprehensiveReport({balances, policies, requests, year,
scopeLocs, scopePersonId, asOfDate})` and `timeOffComprehensiveReportRows(report, {nameOf,
storeLabelOf, generatedAt})`. Deliberately NOT a fourth parallel aggregation -- every number is
read straight off `timeOffUtilizationReport` (balances/usage/at-risk, reused verbatim) and
`timeOffDetailReport` (requests, scoped/joined the same way Detail already does), so this can
never disagree with either existing report. The function's only real job:

- **Per-person union**: starts from `util.byPerson` (everyone with a balance row in scope) and
  adds anyone who appears in an upcoming/denied request but has no balance on file yet (e.g. a
  brand-new hire awaiting their first grant) -- never silently dropped.
- **Upcoming** = `status==='approved' && endDate >= asOfDate` over `timeOffDetailReport`'s own
  rows -- an occurrence still in progress today counts (someone currently out is exactly what
  "where do we stand" needs), a fully-past approved request doesn't.
- **Denied** = every `status==='denied'` row in scope, year-independent (a denial from last
  month is still live context for "why does this person keep getting denied" -- unlike a
  balance, a denial doesn't reset Jan 1).
- **At-risk** reused directly from `util.atRisk`, plus a new `totalAtRiskDays` sum.

`asOfDate` is injectable (YYYY-MM-DD) purely so tests can pin "today" deterministically; real
callers omit it.

**`src/views/time-off.js`**: new `AdminComprehensiveReportTab`, wired into `AdminReportsTab` as a
new "PTO Summary" sub-tab (between Balances Report and Detail in `REPORTS_SECTIONS`), reusing the
existing shared scope card/`ScopeStructureCard`/tier picker -- no new scoping logic. Renders:
seven KPI tiles (people, days granted, days used YTD, utilization %, upcoming, denied, at-risk),
a one-line action banner naming the number AND the decision (CLAUDE.md's standing voice-by-role
rule -- "X at risk of losing days, Y denials on file -- review before days are forfeited or a
pattern needs addressing"), the existing carryover-rule note, and a per-person table (vacation/
PTO available, at-risk days, upcoming count + next scheduled window, denied count) that opens the
person's record on click, same convention every other Reports table in this file already uses.
CSV + PDF export via the same `exportReportCSV`/`exportReportPDF` utilities and `{headers,rows}`
contract every other report in this panel already produces.

## Tests

`src/__tests__/dispatch-pto-comprehensive-report-2026-12-08.test.js` (13 tests):
- Engine: the union case (balance-only person, request-only person, both), the in-progress-vs-
  already-ended "upcoming" cutoff, denied counting independent of date, `scopeLocs`/
  `scopePersonId` narrowing, `totalAtRiskDays`/`totalGrantedDays` summation, and the
  `unlimited_carryover` zero-risk case.
- CSV rows: header shape, per-person values, the TOTAL row, and the generated-at trailer.
- Render: the new tab appears in the sub-nav, all seven KPI tiles render with real data, CSV/PDF
  export buttons are present, and the shared scope card narrows the table correctly.

Full suite green (`npx vitest run`), `npm run build` clean. No schema/DDL -- this reads data every
other Reports tab already loads (`balances`, `requests`, `policies`), no new Supabase table or
query.

## One incidental fix: a pre-existing test's assertion was too broad

Adding the "PTO Summary" sub-nav label broke one existing test
(`dispatch-timeoff-deny-reason-2026-12-06.test.js`, "shows 'No reason was given.' ... and never
shows the approved request"), which asserted `container.textContent` doesn't contain the bare
substring `'PTO'` as a proxy for "the approved pto-bucket request is never rendered in the Denied
Requests list." `UnderlineTabs` renders every sub-nav label regardless of which section is
active, so the new tab's own label legitimately contains `'PTO'` everywhere in this panel now.
Measured the real intent (what string the Denied Requests row would actually print for that
request, `${nameOf}·${BUCKET_LABEL[bucket]}` = `'Jamie Lee · PTO'`) and narrowed the assertion to
that exact string -- same behavior under test, no longer a false positive from an unrelated
label elsewhere in the shell.
