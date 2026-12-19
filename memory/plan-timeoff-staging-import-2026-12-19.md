# Time Off staging import (2026-12-19, v6.266)

Owner ask, verbatim: "build the staging import with LifeLenz email default". Earlier the same day: "I believe I
also want to use the LifeLenz email on file in most instances with ability to override for obvious cases" and
"Do not import these yet". Time Off goes live Jan 1; test invites Dec 23. Built by Priya (Brigade), DRAFT PR.
Nothing was imported, no invite or email was sent, no DDL was applied.

## Where it lives

- `src/engine/timeoff-staging.js` - pure logic: sheet parsing (14 columns, "2027 Vacation Overide" accepted),
  role/access/store/home-store/job/date/override resolution, LifeLenz match + email choice, approver matching,
  `buildStagingPreview` (the dry run), `stagingPlanFor` (the write for one row), `planApproverRouting`.
- `src/lib/timeoff-staging-io.js` - Supabase calls, kept out of `supabase.js` so they stay in the lazy chunk.
- `src/views/bulk-import-staging.js` - the review UI. `bulk-import.js` routes a CSV to it when the header has
  any staging-only column (`isStagingSheet`); any other CSV keeps the original Bulk Import review unchanged.
- `src/engine/accessible-locs.js` `allStoresAccessFor(role)` - the shared "All stores" helper (below).
- Tests: `src/__tests__/timeoff-staging-import-2026-12-19.test.js` (synthetic data only).

## Rules (all tested)

- **Email**: LifeLenz contact email (`lifelenz_employee_contact`) when exactly one confident LifeLenz match has a
  real address, else the sheet email. `@noop.lifelenz.net` never used. A blank sheet Email is normal and only a
  blocker when LifeLenz has nothing either. Per-row switch Default / Use LifeLenz / Use sheet.
  - Match: `lifelenz_employee_roster` (non-terminated, via `normalizeLifelenzStatus`) by `normalizePersonName`,
    tiers: name at home store, name anywhere, doubled-letter spelling variant at home store, variant anywhere.
    The first tier with candidates decides, and it must come down to ONE distinct real email (handles the same
    person under two keys/stores). Name-at-another-store counts as confident (labelled so); 15 active names sit
    at 2+ stores, measured live.
  - Job-code fallback (no name match): exactly one active roster row at the home store with the sheet's job code.
    Same idea as `resolveRosterPersonKeys()` in `scripts/lifelenz-pull.mjs` (which cannot be imported into the
    browser bundle) and, like there, never treated as confirmed: shown, sheet email used, admin may switch.
  - Roster read is wage-gated to Owner/Admin/DO; for anyone else the preview says so and uses sheet emails.
- **Role**: aliases only. gm = GM / General Manager*; sm_am_dm = AGM, CSM, KDM, PDM, GDM, Cert. Swing Mgr.,
  Dept Mgr I-III (w/ Crew Punches), Department Manager I-III, Kitchen/People/Guest Service Department Manager
  (owner ruling 2026-12-19); AS, DO, OM, VP, Owner; exact id/label of the operational roles and office_staff.
  Store maintenance titles are excluded (owner: leave them out). The department roles (maintenance, it_tech,
  people_training, store_support) exist live but are never auto-picked: the owner was told to put company
  maintenance/IT under office_staff with the title in Position Tag, so those rows are flagged with both options.
- **Stores**: blank = home store (owner/admin: all); ALL = `allStoresAccessFor`; OK/FL = active stores in that
  state (`INV_ORG_COORDS.state`); "Assigned Patch" = the person's own entry in `supervisorGroups()` /
  `omGroups()` / `doGroups()` / `operatorGroups()` by name (unique only); else store numbers/names (active only).
- **Home Store** -> `pending_invites.staged_loc`; required below owner/admin.
- **Account Access**: Time Off only / Full Access / Time Off only - Super Admin (= timeoff_only + grant_admin +
  super_admin). Blank defaults to Time Off only (noted). Owner/admin rows note that Time Off only does not apply.
- **Confirmations** (new): an owner/admin role or a Time Off admin/super admin grant coming from a spreadsheet needs
  a per-row tick before the row is ready.
- **Approvers**: NOT USED / blank / n/a = none. Name -> exactly one person among accounts, this sheet's rows
  (with each row's final email) and staged invites (email only, they carry no name). Case, accents and a doubled
  letter tolerated only while unique. Ambiguous/unmatched/self = flagged; admin picks or types an email.
- **Job code** -> `staged_job_title_code` (code or exact LifeLenz title; other text is shown, not staged).
  **Hire date** -> `staged_hire_date`.
- **2027 allotment** (scope added mid-build, owner: "can we assign time off allotments before inviting"):
  `computeStagedAllotment` calls the SAME `computeAutoGrantEntitlement` Apply Auto Grants uses, with the live
  benefit tiers (`jobCodeTableFromTiers`/`roleTableFromTiers`) and the Grant & Carryover fallback, for 2027.
  Inputs: the sheet's job code and hire date, else a CONFIDENT LifeLenz match's own job code / hire date
  (`loadLifelenzHireDates`). A filled 2027 PTO / Vacation Override wins for its bucket. Holiday only when the
  tier names holidays. Staged as `staged_grant_year=2027` + three day counts + `staged_loc` (Home Store), and
  `staged_grant_source` = 'auto' (computed only) or 'manual' (any override; one column per invite, so the whole
  set goes manual). Missing hire date / job code = row flagged until fixed or "Stage without allotment" is
  ticked. Hired in 2027 = not yet eligible (noted, nothing staged; a 2026 hire IS eligible for 2027 by the
  guide). No Home Store (owner rows) = not staged. Existing account = nothing staged, "use Grant & Carryover".
  No balance is written by the import; handle_new_user() writes them at account creation.
  Live tiers (measured 2026-12-19): the GM tier also matches area_supervisor/om/do/vp/owner/admin by role;
  maintenance, it_tech and people_training have their own tiers (2 weeks, 0 PTO); **office_staff has no tier**,
  so an office_staff row with no benefit-guide job code gets the Grant & Carryover fallback numbers (or is
  flagged if those are zero). The department-role vs office_staff call therefore changes allotments.

## Stage (writes only pending_invites + time_off_staged_approvers)

Per ready row, by final email: account exists -> invite NOT staged (chain only; role/store changes are noted for
Admin > Users); consumed invite -> never touched (re-read at write time AND `update ... where consumed_at is null`);
open invite -> updated in place; none -> inserted. Re-running the same sheet updates, never duplicates. Chain rows
upsert on (email, step_order); steps the sheet no longer names are deleted from the staged table (applied routing
rows are not deleted).

## The DDL Mise runs (DRAFT, not applied)

`supabase/schema-timeoff-staging-import-2026-12-19.sql` (rollback: `supabase/rollback-timeoff-staging-import-2026-12-19.sql`):
1. `pending_invites` + `staged_hire_date date`, `staged_job_title_code text`, `staged_grant_source text`
   (check auto/manual).
2. `time_off_staged_approvers (email, step_order 1-3, approver_email, created_by, created_at, updated_at,
   pk(email, step_order))`, RLS: admin/owner all (same as pending_invites) + restrictive Time-Off-only read
   guard; anon revoked.
3. `handle_new_user()` = the live definition (read 2026-12-19) + profiles.hire_date/job_title_code from the
   staged columns + `coalesce(staged_grant_source,'auto')` for staged balances. Why: `applyAutoGrant` only
   leaves `grant_source='manual'` alone, so an override staged as 'auto' would be overwritten.

Stage is disabled in the UI until the probe finds both the columns and the table. The preview works without it.

## Apply approver routing

"Check what can be applied" reads `time_off_staged_approvers`, a fresh `profiles` list and the routing table, then
`planApproverRouting` lists writes (both accounts exist), unchanged (identical person-level row already there),
and waiting (who has no account yet). "Apply" writes via the existing `saveTimeOffApprovalRoutingRow` (audit
logged), person-level rows only (loc/patch null), updating an existing (person, step) row in place and keeping
its `escalate_after_hours`. The table's unique key treats NULL loc/patch as distinct, so this duplicate check is
client-side. `is_active_time_off_approver()` is unchanged: steps 1-2 approve, step 3 is escalation only.
Person-level routing also makes a store-less person's requests readable to their approvers
(`time_off_requests` read policy calls `is_active_time_off_approver`).

## "All stores" bug (fixed in this PR)

`my_locs()` returns NULL only for admin/owner; any other role with NULL/empty `accessible_locs` sees no stores
(measured live). Bulk Import, AddUserManuallyModal and the Admin > Users invite wizard saved "All stores" as NULL
for everyone; so did RosterInviteModal and the Sync Exceptions invite in time-off.js (fixed too, same bug).
`allStoresAccessFor(role)` returns `activeStoreLocs()` (closed stores excluded via the store lifecycle; 18213
closed 2026-11-10) below admin/owner, NULL for them. A store opened later is not added automatically.

## Still manual / open

- Time Off admin / super admin from the sheet is staged on the invite and applied by Bulk Import's Send step after
  the account appears (same as Add User Manually). Not re-applied later, so a revoked grant stays revoked.
- Existing accounts: hire date, job code and 2027 overrides are not written (noted per row).
- `RoleStoresEditModal` (time-off.js, editing an existing person) still saves "All" as NULL - same bug class,
  not an invite path, left for its own change.
- `stagePendingInvite()` (supabase.js) upserts on email with `consumed_at: null`, which would reopen a consumed
  row for an email with no profile. The staging import does not use it; other invite paths do.
- A request's store comes from the requester's single accessible store; `staged_loc` only feeds staged balances.
- Department roles vs office_staff, and whether name-at-another-store should count as a confident LifeLenz match,
  are owner calls (see the PR).
