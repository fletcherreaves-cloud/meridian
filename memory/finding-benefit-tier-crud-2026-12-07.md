# Time Off: benefit-guide category CRUD (owner ask, 2026-12-07)

## The ask

Off a screenshot of the existing read-only "Per-title benefit guide" table in Settings > Grant &
Carryover: *"let's not mess with overall structure, but let's add ability to manage and create or
edit and remove categories. include all options you have now."*

## What existed before this

The benefit-guide table (Job title / Vacation / PTO-per-yr, grouped by tier) was real and already
live -- `src/engine/time-off-grants.js`'s `GRANT_TABLE_BY_JOB_CODE` constant, wired into Users &
Balances' "Apply Auto Grants" -- but it was a hardcoded JS object. An admin could read it but had
no way to add a new title, correct a PTO number, or retire a stale one without a code change and a
deploy.

## What shipped

A new Supabase table, `time_off_benefit_tiers` (`supabase/schema-time-off-benefit-tiers-2026-12-07.sql`,
run live via the Management API and verified), with the exact same shape the UI already displayed:
`label`, `job_title_codes` (text array -- a category can cover more than one JTC, e.g. the Salaried
Assistant Manager tier's 00845/00846/00847), `vacation_schedule` (jsonb array of `{afterYears,
weeks}` steps -- most tiers have one step, Salaried Assistant Manager has two), `pto_days_per_year`.
Public read (`using (true)`, same as `time_off_policies`/`time_off_blackout_dates`), admin-gated
write via `public.is_time_off_admin()`. Seeded with the real 4 tiers from `GRANT_TABLE_BY_JOB_CODE`
(same grouping `grantTableSummary()` already produced) -- verified by reading the seeded rows back
before touching any code.

**The hardcoded constant stays in place as the fallback**, not removed -- `GRANT_TABLE_BY_JOB_CODE`
is still exported and still the default for every existing caller. The new engine helpers
(`time-off-grants.js`) bridge the two sources to one lookup shape:
- `scheduleTextOf(vacationSchedule)` -- the human-readable rendering ("1 wk after 1 yr, then 2 wks
  after 5 yrs"), pulled out of `grantTableSummary()` so both sources render identically.
- `jobCodeTableFromTiers(tiers)` -- turns admin-managed tier rows into the SAME `{code: {label,
  vacationSchedule, ptoDaysPerYear}}` shape `GRANT_TABLE_BY_JOB_CODE` has.
- `benefitTierSummaryRows(tiers)` -- the DB-backed equivalent of `grantTableSummary()`'s display
  rows (no grouping needed -- each DB row already IS one tier/category).
- `computeAutoGrantEntitlement`/`autoGrantForRosterRow` both gained an optional `jobCodeTable`
  param, defaulting to `GRANT_TABLE_BY_JOB_CODE` -- **zero behavior change for every existing call
  site that doesn't pass it**, verified by running the full existing suite unchanged after the
  edit (513 pre-existing time-off tests passed with no modifications).

`src/views/time-off.js`'s `TimeOffPanel` loads `time_off_benefit_tiers` (public read, not
admin-gated, same as `policies`) alongside everything else in `loadAll()`'s `Promise.all`, and
threads `benefitTiers` down to `AdminUsersTab`, `AdminEligibilityTab` (via `AdminReportsTab`), and
`AdminGrantCarryoverTab` (via `AdminSettingsTab`). Each consumer computes its own
`jobCodeTable = benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE`
-- so "Apply Auto Grants" (Users & Balances and the Eligibility Worksheet) and the Settings display
all read from the SAME source, and an empty/not-yet-migrated `benefitTiers` falls back to the exact
prior behavior rather than breaking.

**The CRUD UI** (`AdminGrantCarryoverTab`) keeps the existing card's look (Job title / Vacation /
PTO-per-yr columns, same stripe/border styling) and adds a fixed-width (not `auto` -- see the
Users & Balances column-alignment fix from earlier the same day, same CSS Grid trap) trailing
Edit/Remove actions column, plus a new "Add / edit category" card below it mirroring the existing
Blackout Dates admin tab's add-form-above/table-below pattern:
- Vacation schedule is a small repeatable step editor (years + weeks pairs), "+ Add vacation step"
  for a tiered title like Salaried Assistant Manager.
- Job title codes are entered as one comma/space-separated text field, parsed into the array on
  save.
- Editing a row sourced from the hardcoded fallback (no `id`) stays in "add" mode -- there's
  nothing in the DB yet to call this an edit of; saving creates that category's first real row.
  Remove is disabled (not hidden) for the same reason, with a tooltip explaining why.

## Tests

`src/__tests__/dispatch-timeoff-benefit-tier-crud-2026-12-07.test.js` (21 tests): the engine
bridge functions (`scheduleTextOf`, `jobCodeTableFromTiers`, `benefitTierSummaryRows`, and
`computeAutoGrantEntitlement` with a custom `jobCodeTable` -- including a code that only exists in
the custom table, and an admin override of a real existing code's numbers), plus the CRUD UI
(source switch between DB-backed and fallback rows, add/edit/remove, the disabled-Remove-on-
fallback-row case, validation refusing an empty job-title-code list).

## Deferred / not done

- No bulk "promote all 4 fallback rows into real DB rows at once" action -- editing/saving one at a
  time is how a fallback category becomes a real row; not asked for, not built.
- No reordering/`sort_order` column -- rows stay alphabetically sorted by label, same as the
  hardcoded constant's display order, matching "don't mess with overall structure."
