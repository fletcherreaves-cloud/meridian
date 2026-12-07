# Time Off: Users tab IA pass + polished Balances Report (2026-12-07)

## Why

Two owner asks, both presentation-only, no feature removed:

1. **`Admin > Users & Balances` reads as a user-management screen, not a balances ledger.** The
   owner's own mental model: this tab is for managing accounts/roles/admin grants -- the balance
   figures are a useful glance, not the thing the eye should land on first. Explicitly **not** a
   request to split it into two tabs ("that would duplicate the same roster list twice") -- a
   layout/weight reorganization of the one existing tab only.
2. **`Admin > Reports > Utilization` should become a "super professional looking" report, pullable
   for any scope.** The real computation (`timeOffUtilizationReport()`) already had everything a
   per-store breakdown needs; what it lacked was presentation polish and a true per-component
   (granted/carried-in/used/adjusted/available) breakdown rather than one blended "granted" number.

## What changed

### 1. `AdminUsersTab` (`src/views/time-off.js`)

- **Renamed "Users & Balances" to "Users"** everywhere it was the tab/section label or a
  user-facing cross-reference: the `visibleTimeOffTabs()` tab definition (`id:'users'`), the
  `Eyebrow`/`PageTitle` header inside `AdminUsersTab` itself, and every in-app message/tooltip
  that named the tab by its old label (invite-flow follow-up notes, the "Apply Auto Grants"
  tooltip, the Sync Exceptions cross-reference, the `buildTimeOffOnlyOverrideRows` audit note).
  Historical code comments and `memory/`/changelog prose that reference the old name as a dated
  record were left alone (not user-visible, and rewriting history is its own hazard per CLAUDE.md's
  "cite anchors, not line numbers" spirit -- don't retrofit the archive).
- **Row grid reordered**: `Name | Status | Vacation | PTO | Actions` became
  `Name | Status | Actions | Vacation | PTO`. The Actions cell (Invite / Adjust / Make admin /
  Role & Stores / Link LifeLenz identity, or Save/Cancel while editing) now sits right after
  Status, bolder (padding `7px 14px`, `fontSize:12`, `fontWeight:700` added to the three buttons
  that didn't already carry it) -- the row's primary visual weight. Vacation/PTO moved after it
  and shrank (`fontSize:13→11.5`, `fontWeight:700→600`, color `var(--text)→var(--text2)`) -- a
  secondary, glance-style pair, never removed or hidden (same `fmtDaysAmount`/`GrantSourceBadge`).
  `COLS` changed from `'2.4fr .9fr .7fr .7fr 270px'` to `'2.3fr .7fr 300px .5fr .5fr'` (the actions
  slot keeps the FIXED-px-width convention the pre-existing header comment already explains -- an
  `'auto'` track in that position still resolves independently between the header's near-empty
  cell and a data row's up-to-4-button cell, just like before the first fix for this).
  **Nothing else changed**: same sort-by-column headers (now just reordered in the header row's
  own markup to match, still bound to the same `sortCol` state), same tier grouping, same
  `openEdit`/`save` Adjust editor, same direct-reports/routing-suggestion sub-row.

### 2. `AdminReportsTab`'s Utilization/Balances report (`src/views/time-off.js`, `src/engine/time-off.js`)

- **Engine (purely additive, zero behavior change for any existing field/caller)**:
  `timeOffUtilizationReport()`'s `byPerson` and `byStore` entries each gained six new raw-component
  fields -- `vacationGrantedRaw`/`vacationCarriedIn`/`vacationAdjusted` and the `pto*` equivalents.
  These are just the three inputs `vacationGranted` (unchanged) already sums
  (`grantedDays+carriedInDays+adjustedDays`), tracked separately so a report can show
  "Granted 10 · Carried-in 2 · Adjusted 0" instead of one blended number. Identity:
  `vacationGrantedRaw + vacationCarriedIn + vacationAdjusted - vacationUsed === vacationAvailable`
  (same math `availableDays()` already uses per balance row). No new query, no new table, no
  change to any pre-existing field's value -- covered by the existing vac/pto-split test suite
  re-run unchanged, plus new assertions in this dispatch's own test file.
- **New engine function `timeOffBalanceDetailRows()`** (`src/engine/time-off.js`, next to
  `timeOffReportCsvRows`) -- a SECOND, separate `{headers, rows}` shape (8 real columns:
  Name/Store/Bucket/Granted/Carried-in/Used/Adjusted/Available) rather than cramming 5 more numbers
  into the existing Summary export's 5-column, text-mashed convention (`"Vacation: 10"` /
  `"2 used / 8 avail"`). One row per person per bucket (Vacation then PTO, same
  name/store-blank-on-the-second-row pairing convention the Summary export already uses), grouped
  and sorted by store, with a per-store **SUBTOTAL** row pair inserted after each store's people --
  but only when `report.byStore.length > 1` (a single-store or Individual scope has nothing to
  subtotal). **`timeOffReportCsvRows()` itself was left completely untouched** -- the original
  Summary CSV/PDF export (by-store bars + TOTAL + at-risk + all-employees) is byte-for-byte the
  same as before this dispatch.
- **View**: the Reports sub-nav tab relabeled `"Utilization"` → `"Balances Report"` (the
  `section` state key stays the literal `'utilization'` -- nothing else in the file keyed off the
  label text, so this was a zero-risk rename). Added a clean header line under the existing
  Eyebrow/PageTitle: `${scopeLabel} · FY${year} · As of ${date}` -- reuses the exact same
  `scopeLabel` the scope-tier picker card above already computes, so the two can never disagree.
  The collapsible "All employees" table (toggle unchanged, same `showAllEmployees` state) was
  rebuilt as **"Per-person balance detail"**: 8 columns (Name/Store/Bucket/Granted/Carried-in/
  Used/Adjusted/Available), two rows per person (Vacation then PTO), plus the same per-store
  Subtotal logic as the export, computed on screen from the identical `balanceDetailGroups`
  derivation so the screen and the downloaded file can never drift apart. Two new export buttons,
  **"⬇ Balance Detail (CSV)"/"(PDF)"**, call `timeOffBalanceDetailRows()` through the exact same
  shared `exportReportCSV`/`exportReportPDF` utilities (`src/utils/report-export.js`) the original
  Summary buttons already use, with their own busy-state (`detailPdfStatus`) so the two PDF
  spinners never fight.

## Why two exports instead of widening the one Summary export

`timeOffReportCsvRows()`'s existing 5-column shape is reused loosely across several different
sub-sections (by-store bars, TOTAL, at-risk, all-employees) -- the SAME 5 header cells mean
something different in each block already (a long-standing, working convention in this file).
Cramming granted/carried-in/used/adjusted/available (5 more numbers) into that same 5 columns would
have meant either breaking the existing exact-string tests that assert `'Vacation: 10'`/`'2 used /
8 avail'` on specific row indices, or text-mashing the new numbers into existing cells in a way that
reads as a worse spreadsheet, not a more professional one. A second, purpose-built 8-column export
keeps the original Summary export's tests and behavior untouched while giving the new breakdown its
own real, Excel-sortable columns -- which is what "super professional looking" actually asks for.

## Tests

`src/__tests__/dispatch-timeoff-users-ia-balances-report-2026-12-07.test.js` (new, 13 tests):
AdminUsersTab shows "Users" not "Users & Balances"; a logged-in row still has every action button
(Adjust/Make admin/Role & Stores/Link LifeLenz identity) AND its balance figure; a no-account row
still has Invite; clicking Adjust still opens the inline Save/Cancel editor; the four sort headers
are all still present. AdminReportsTab: the sub-nav reads "Balances Report"; the header names
scope+FY+as-of-date; the per-person table shows all five breakdown columns for both buckets; a
multi-store scope shows a per-store Subtotal and a single-store scope does not; the new Balance
Detail CSV/PDF export calls the shared utilities with the real 8-column shape and the exact
expected numbers; the ORIGINAL Summary CSV export is confirmed still the unchanged 5-column shape.

Pre-existing tests updated to match the intentional rename/relabel (not a regression):
`dispatch-time-off-admin-ia-reports-2026-12-06.test.js`'s `buildTimeOffOnlyOverrideRows` fixture
note string, and `dispatch-timeoff-utilization-vac-pto-split-2026-12-07.test.js`'s "All employees"
render test (now asserts the new "Per-person balance detail" title and the five breakdown column
headers instead of the old "Vacation granted"/"PTO granted" pair). Every other pre-existing
Time Off test (last-login, Role & Stores, multi-select sweep, demo mode, at-risk PDF export,
tiers/direct-reports, the full `time-off-stress.test.js` volume suite) passes unchanged.

## Scope note

Deliberately did NOT touch `AdminRoutingTab` (Teams), `AdminPoliciesTab`, `AdminSyncTab`'s own
layout, or any other Reports sub-section (Snapshot/Eligibility/Detail/Denials/Sync) -- both tasks
were scoped to exactly the two surfaces named above.
