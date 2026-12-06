# Time Off: auto grant-calculation engine + direct-report balance-change proposals + office_staff role (2026-12-06)

Owner asked for three things in one dispatch, built on top of v5.954's tier/direct-reports work:
1. An automatic vacation/PTO grant-calculation engine, from the real 2027 Manager Benefit Guide.
2. A way for a GM+ to propose a balance adjustment for their own direct reports, approved by OM/DO+.
3. A new `office_staff` role, selectable (alongside admin/owner, newly unblocked) in Add User Manually.

## 1. Auto grant-calculation engine

`src/engine/time-off-grants.js` -- pure, no I/O. `GRANT_TABLE_BY_JOB_CODE` maps a LifeLenz
`job_title_code` to a vacation-weeks-by-tenure schedule + a flat PTO days/year number, transcribed
verbatim from the owner's extraction of the real benefits manual. `computeAutoGrantEntitlement({
jobTitleCode, hireDate, asOfYear })` is the core function; `autoGrantForRosterRow()` is a thin
convenience wrapper over a `buildEligibleRoster()` row + a hire-date lookup map.

**Eligibility timing, exactly as stated in the manual:** granted the calendar year FOLLOWING hire
or promotion, full allotment, no proration by month of hire. `yearsOfService = asOfYear - hireYear`;
`< 1` means not yet eligible (0 entitlement -- a real policy answer, not a placeholder). The richest
vacation tier whose `afterYears <= yearsOfService` wins (so a 1wk/1yr + 2wk/5yr code resolves to 2
weeks at year 5+, not both added together).

**JTC confirmation -- measured against live `lifelenz_employee_roster.job_title_code`
(service-role read, 2026-12-06, 1924 rows total, both pages pulled and counted in Python):**

| code | count | in manual's table |
|---|---|---|
| 00650 | 1407 | (crew, not in this table) |
| 00647 | 289 | Certified Shift Manager -- **CONFIRMED** |
| 00648 | 101 | (Crew Trainer, not in this table) |
| NULL | 35 | |
| 00670 | 29 | (Backup Maintenance, not in this table) |
| 00641 | 27 | GM/AS Dept 30 -- **CONFIRMED** (already in JOB_TITLE_CODE_NAMES as General Manager) |
| 00671 | 19 | (real, live, no confirmed name -- not in this table either) |
| 10001 | 11 | Hourly Asst/Dept Manager -- **CONFIRMED** |
| 10002 | 2 | Hourly Asst/Dept Manager -- **CONFIRMED** (matches the background note's "confirmed Dept Manager variant") |
| 20107 | 2 | not in the manual's table at all -- left unmapped |
| 00045 | 1 | GM/AS Dept 30 -- **CONFIRMED** |
| 00846 | 1 | Salaried Asst Mgr (FT/Open Avail) -- **CONFIRMED** |

**00845, 00847, 00541 appear ZERO times in the live sample.** They are still included in
`GRANT_TABLE_BY_JOB_CODE` (flagged `unconfirmedLive: true`) because they are the manual's own
stated codes for the exact same tier a confirmed sibling code already proves real and correctly
parsed (00846 for Salaried Assistant Manager; 00045 for GM/AS Dept 30) -- not fabricated, but also
not independently confirmed to exist in production. Re-measure if this matters before relying on
it; a fresh roster pull could surface them.

**Hire date source -- also measured, not assumed:** `lifelenz_employee_roster.hire_date` is
populated for ALL 1924 rows (100%), real dates (`2018-07-10`, `2026-06-10`, etc.) -- this is the
field the engine uses. `restaurant_start_date` is populated for 1922/1924 but has a data quality
issue: 49 rows carry the exact value `2026-11-11` (likely a pull/migration artifact, not a real
transfer date), so it is NOT used by this engine -- `hire_date` only. This table is RLS-gated to
Owner/Admin/DO (`schema-lifelenz-employee-roster.sql`), so the auto-grant engine's hire-date read
(`loadLifelenzHireDates` in `src/lib/supabase.js`) only produces real suggestions for a session with
one of those roles; any other viewer degrades to "no suggestion" (reason:'no_hire_date'), never a
crash or a guess.

**Pagination caught before it shipped:** `loadLifelenzHireDates()` (`src/lib/supabase.js`) was
first written as a plain unpaged `select`, which would have silently missed roughly the second
half of the 1924-row roster (PostgREST's 1000-row cap) -- exactly the bug already found and fixed
for `loadLifelenzEmployeeRoster()`. Caught on review and fixed to use the same `fetchAll()`
pagination helper before this went out.

**Never-clobber-manual design:** `time_off_balances` gets a new `grant_source` column
(`'auto'|'manual'`, default `'manual'` on the ALTER -- every existing row was already hand-typed).
`saveTimeOffBalance` (the existing admin-edit path) always writes `'manual'`. `applyAutoGrant` (new)
reads the existing row first and only writes when there is none or it's still `'auto'` -- a
`'manual'` row is read and left untouched, unconditionally. "Apply Auto Grants" in Users & Balances
runs this over the currently-filtered roster; each row also shows an Auto/Manual badge.

**Deliberately NOT implemented:** the manual's separate "Hourly managers (unspecified JTC, PTO
policy page) -- 2 PTO" catch-all row. Which codes it's meant to cover isn't answerable from the
extracted text alone; guessing the scope would be exactly the kind of guess this dispatch was told
not to make. Flagged for the owner, not silently dropped.

**Also deliberately NOT implemented (explicitly out of scope per the dispatch):** month-of-hire
proration (the real policy has none) and leave-of-absence proration during the accrual year (the
manual's one real proration case -- smaller, optional, not built here for time).

**Assumption, not measured:** "1 week" of vacation = 5 days (`VACATION_DAYS_PER_WEEK` in
time-off-grants.js), the standard 5-day-workweek reading. The extracted policy text never states a
days-per-week conversion explicitly.

## 2. Direct-report balance-change proposals

New table `time_off_balance_change_requests` (`schema-time-off-balance-change-requests-2026-12-06.sql`,
NOT applied -- see below). A GM+ who is not a Time Off Admin gets a new "My Team" tab
(`TeamBalancesTab`, `src/views/time-off.js`), scoped to exactly their own `buildDirectReports()`
rows -- nothing wider, since they can't see Users & Balances at all. Proposing writes a `pending`
row; it never touches `time_off_balances` directly. An OM/DO (or higher -- VP/Admin/Owner, or a Time
Off Admin) decides it from a new section in the existing `ApprovalsTab` (reused patterns:
Avatar/card/IconButton, not a new UI language). Approving applies the proposed values with
`grant_source:'manual'` (a human decision is exactly as authoritative as a direct admin edit).

Self-approval is closed from day one via a DB trigger (`guard_time_off_balance_change_decision`) --
the proposer can never decide their own proposal, and the subject of the request can never decide it
either, mirroring the fix `schema-fix-time-off-request-self-approval-2026-12-06.sql` had to apply
live to `time_off_requests` after a stress test found the hole. `proposer_id <> target_person_id` is
enforced both at insert and the table's own CHECK constraint.

**Honest limitation, flagged in the schema file's own header:** that `targetPersonId` is actually one
of the proposer's real direct reports is enforced at the APP layer only (the UI only ever offers
this action for a row `buildDirectReports()` already returned under the proposer's own key) -- not
independently re-verified in SQL, same posture `time_off_requests`' own insert policy already has
for its `loc` field.

## 3. office_staff role

Added to `src/engine/permissions.js`'s `DEFAULT_ROLES` (level 7, outside the operational ladder
entirely -- never a `staff_assignments` target, deliberately absent from `rbac-tier-preset.js`'s
`TIER_OF_ROLE` map so the 5-tier preset doesn't touch it) and to `buildEligibleRoster`'s
`ELIGIBLE_ROLES` set in `src/engine/time-off.js` (so office staff get a Time Off balance row like
any other manager-tier person). Permission template is a straight copy of `MANAGER_PERMS` --
**explicitly flagged as a judgment call for the owner to sanity-check**, since the only spec given
was "add roles for admin, owner and office staff" with no detail on what office staff should see
beyond Time Off (which needs no permission key at all -- the `time-off` panel is `perm:null`, open
to every role already).

`AddUserManuallyModal`'s `MANUAL_ROLE_OPTIONS` (`src/views/time-off.js`) no longer filters out
admin/owner -- fixes the dispatch's named gap (an Owner/Operator account could not be created from
this flow, only by hand-editing `profiles.role` afterward). office_staff is now selectable too, in
`DEFAULT_ROLES`' own array order (after `manager`, before nothing else -- it's the last entry).

## Migration SQL to run (coordinator, via Supabase Management API -- NOT applied by this dispatch)

Three files, in any order (no cross-dependencies):
- `supabase/schema-time-off-auto-grants-2026-12-06.sql` -- adds `time_off_balances.grant_source`.
- `supabase/schema-time-off-balance-change-requests-2026-12-06.sql` -- new table + RLS + the
  self-approval guard trigger + `is_time_off_balance_approver()`.
- `supabase/schema-add-office-staff-role-2026-12-06.sql` -- widens `profiles_role_check` to allow
  `'office_staff'`. (`supabase/schema.sql`'s own inline CHECK text was also updated to match, for
  documentation purposes -- running either one against the live DB does the same thing; only one
  needs to actually run.)

## Tests

`src/__tests__/time-off-grants.test.js` (14 tests, the new engine, including the eligibility-timing
example straight from the manual's own quote, the no-proration-by-hire-month check, and the three
`unconfirmedLive` codes). `src/__tests__/time-off-engine.test.js` gets one new case for
`office_staff` being a real eligible roster role. `src/__tests__/permissions.test.js`'s
role-count assertion updated from 9 to 10.
