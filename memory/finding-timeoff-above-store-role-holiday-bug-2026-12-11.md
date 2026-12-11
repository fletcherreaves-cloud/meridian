---
name: finding-timeoff-above-store-role-holiday-bug-2026-12-11
description: "Above-store roles (area_supervisor/om/do/vp/owner/admin) never got holiday auto-grants because they never carry a LifeLenz job_title_code. Fixed by adding role-based benefit-tier matching (bypasses job code + hire date entirely)."
metadata:
  type: finding
---

# Above-store roles never got a Holiday auto-grant (2026-12-11)

## What was reported

Owner shared a screenshot of the "Review Auto Grants — 2026" practice-mode preview for ZüKarr
Eaves (role `area_supervisor`, District/patch) showing only Vacation: 10 days and PTO: 5 days —
no Holiday line, despite ZüKarr being set up as a supervisor.

## Root cause (measured, not guessed)

- `applyAutoGrantsTo`/the preview modal already fully support a holiday bucket
  (`src/views/time-off.js` ~line 2755, `AutoGrantPreviewModal` ~line 3092) — the mechanism was
  never missing.
- Live `time_off_benefit_tiers` table: only "GM / Area Supervisor (Dept 30)" has
  `holiday_days_per_year > 0` (3). The other three tiers are 0.
- ZüKarr's real `profiles` row: `role: 'area_supervisor'`, `job_title_code: null`,
  `hire_date: null`. A second area_supervisor test account (David Osei) is identical — both
  manually-provisioned accounts, never synced through the LifeLenz roster pull.
- `computeAutoGrantEntitlement` (`src/engine/time-off-grants.js`) resolves a tier purely by
  `jobTitleCode`. With no code, it falls into the `unmapped_job_code` branch, which returns
  `holidaysPerYear: 0` **unconditionally** — the org-wide `fallback` object only ever carries
  `vacationDaysPerYear`/`ptoDaysPerYear` (no holiday equivalent exists at the org-policy level).
  That's why Vacation/PTO showed real numbers (the org-wide default happens to equal the GM/Area
  Supervisor tier's numbers) while Holiday structurally could never appear through that path.
- This was a previously-flagged, deliberately-unresolved judgment call in the engine's own header
  comment: *"OM/DO/VP are NOT independently named anywhere in [the benefit guide document]... If
  they should also be covered, that's a real policy question for the owner to confirm, not
  something to infer."*

## Owner's resolution (live, verbatim)

> "for above store (supervisor and up... do, om, owner, etc.) ... if they are in app or org
> structure chart as supervisor, do, om, owner, etc. they will not [have] a valid job code. If I
> need to go and find start dates, I can, but don't think they are necessary here."

Two decisions in one: (1) extend holiday (and the whole benefit-tier concept) to cover all
above-store roles, not just GM/Area Supervisor by job code; (2) skip hire-date/years-of-service
gating entirely for this path — above-store roles get the tier's full entitlement immediately.

## Fix shipped (v6.068)

- **Schema**: `time_off_benefit_tiers` gained a `roles text[]` column
  (`supabase/schema-time-off-benefit-tier-roles-2026-12-11.sql`), additive, parallel to the
  existing `job_title_codes` column. Run live against production.
- **Engine** (`src/engine/time-off-grants.js`):
  - New `roleTableFromTiers(tiers)` — same shape/semantics as `jobCodeTableFromTiers`, keyed by
    RBAC role id instead of job code.
  - `computeAutoGrantEntitlement` takes new `role`/`roleTable` params, checked **first**, ahead of
    job-code matching. A role match returns `matched:true, eligible:true` unconditionally (no
    hire-date check, no years-of-service curve — the richest step in `vacationSchedule` wins
    outright), `matchedByRole:true`.
  - `autoGrantForRosterRow` threads `role: row.role` + `roleTable` through.
- **UI** (`src/views/time-off.js`, `AdminGrantCarryoverTab`'s tier editor): new "Roles" text input
  alongside "Job title codes," same comma/space-separated convention; a tier now needs *either*
  at least one job code *or* at least one role (previously job code was mandatory). Both call
  sites that compute an auto-grant (`AdminUsersTab`'s `applyAutoGrantsTo`/preview, and
  `AdminEligibilityTab`'s worksheet) now build and pass `roleTable` the same way they already
  build `jobCodeTable`.
- **Data**: the existing "GM / Area Supervisor (Dept 30)" tier's `roles` set to
  `['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']` live in Supabase — the only tier with
  a holiday allotment, reused rather than inventing new numbers nobody specified.
- **Tests**: `src/__tests__/dispatch-timeoff-role-based-benefit-tiers-2026-12-11.test.js` (10
  tests), including a direct repro of the reported bug (ZüKarr-shaped row: role=area_supervisor,
  job_title_code=null, hire_date=null) proving the fix, plus confirming a real GM with a job
  code/hire date is completely unaffected by the new `roleTable` parameter being present.

## Note for later

`admin`/`owner` are excluded from the bulk roster this screen iterates
(`buildEligibleRoster`'s own `ELIGIBLE_ROLES`), so this fix doesn't change what they see on THIS
screen today — it's there for if/when that changes, or for any other surface that calls
`autoGrantForRosterRow` directly for one of those roles.
