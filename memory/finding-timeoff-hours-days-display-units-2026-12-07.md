# Time Off: admin-settable hours-vs-days display units (2026-12-07)

Owner ask, backlog item carried from an earlier session: a Settings option for hours-vs-days
time-off request units. The original framing assumed a conversion rate would come from a
benefits/policy guide document -- checked the repo directly (`find . -iname "*benefit*"` and
variants) and confirmed no such document exists anywhere in this codebase. Owner's follow-up,
same night: "allow for it to be set by admin in settings" -- so this ships as a plain
admin-settable toggle + conversion number, not a document-derived constant.

## What stays in days, always, on purpose

Storage never changes: `time_off_requests.days_requested`, `time_off_balances`' granted/carried/
adjusted/used columns, and every admin-facing EDITING input (`AdminGrantCarryoverTab`'s vacation/
PTO days-per-year and carryover-cap inputs, the Users & Balances "Adjust" grant-override form,
`awardTimeOff`/`applyAutoGrant`) are untouched. The Reports tab's aggregate utilization tiles
("Days granted"/"Days used"/Utilization %) and its CSV export also stay in days deliberately --
that's a payroll-adjacent reporting surface where consistency with an exported number matters
more than reading convenience, and it's an admin audience, not the person whose balance it is.

This is a **read-side formatter only**: a day count already computed from storage is reformatted
for display, nothing upstream of that changes.

## What was built

1. **`time_off_policies.display_unit`/`hours_per_day`** -- two new columns on the existing
   singleton policies row (`supabase/schema-time-off.sql`'s table), added live via the Supabase
   Management API this session (standing authorization, live session with the owner). Defaults
   `'days'`/`8`, so an existing row with neither field set behaves exactly as before.
2. **`src/engine/time-off.js`**: four small pure formatters --
   `displayUnitLabel(policies)` / `toDisplayAmount(days, policies)` (the two split pieces, for a
   layout that styles the number and unit word differently) and `fmtDaysAmount`/`fmtDaysCount`
   (the joined-string convenience wrappers most call sites use). A missing/zero/negative
   `hoursPerDay` falls back to 8 rather than dividing by zero or inverting sign. `policies` being
   null/missing the new fields (a stale cached copy, a caller that never threaded it through)
   defaults to the pre-existing days behavior -- no regression for an un-migrated call site.
3. **`src/views/time-off.js`**: every PERSONAL balance/request-length display now routes through
   these formatters -- `RequestTab` (balance tiles, pending-days footer note, the
   current/after-approval preview, the insufficient-balance error message, the requests list),
   `ApprovalsTab`'s pending list, `PersonDrilldownModal` (both availability cards and request
   history), `TeamBalancesTab`'s per-report availability summary, `AdminUsersTab`'s per-row
   availability column (read-only state only -- the edit-mode grant input stays in days), and
   `AdminDenialsTab`'s denied-request rows. Several of these components didn't receive `policies`
   as a prop before this pass (`PersonDrilldownModal`, `AdminUsersTab`, `TeamBalancesTab`,
   `AdminDenialsTab`) -- threaded through from the top-level `TimeOffPanel`'s already-loaded
   `policies` state at each one's call site, rather than re-fetching.
4. **The Settings control itself**: a new "Display units" section in `AdminGrantCarryoverTab`
   (Admin > Settings > Grant & Carryover) -- a Days/Hours `SegmentedPills` toggle, with an
   "Hours per day" numeric input that only appears in Hours mode, saved through the same
   `saveTimeOffPolicies(form)` call the rest of that tab already uses. Exported
   (`export function AdminGrantCarryoverTab`) so it's directly unit-testable without mounting the
   whole panel tree, matching the mixed-but-more-often-exported convention its sibling tabs
   already use (`AdminUsersTab`/`AdminRoutingTab`/`AdminBlackoutsTab`/`AdminReportsTab` are all
   exported; `AdminSyncTab`/`AdminAdminsListTab`/`AdminSettingsTab`/`AdminDenialsTab` are not).

## Verification

- New `src/__tests__/dispatch-timeoff-display-units-2026-12-07.test.js` (9 tests): the four pure
  formatters across days/hours/custom-hoursPerDay/zero-or-negative-hoursPerDay-fallback/zero-day
  cases, plus a real component mount of `AdminGrantCarryoverTab` confirming the Hours toggle
  reveals the conversion input and that Save persists `displayUnit`/`hoursPerDay` through
  `saveTimeOffPolicies`.
- Full existing Time Off suite (18 files / 383 tests, covering every component this pass touched)
  re-run clean after the change -- no stale assertion needed updating, since every edited display
  call site defaults to the identical pre-existing days-mode string when `policies` is null or
  `displayUnit` is `'days'`.
- Full repo suite + `npm run build` run before commit (see commit body for the exact numbers).

## Deliberately not built this pass

- No input-side conversion exists or is needed: a request's day count is always derived from the
  start/end date pickers (`daysRequested(startDate, endDate)`), never manually typed by the
  requester -- so there is nothing to convert on submission, only on display.
- The Reports tab and every admin grant/carryover-editing input stay in days on purpose (see
  above) -- not an oversight, a deliberate scope boundary to keep payroll-adjacent figures and
  the one source-of-truth editing surface unambiguous.
