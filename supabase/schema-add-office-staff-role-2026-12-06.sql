-- ============================================================================================
-- Add 'office_staff' to profiles.role's CHECK constraint (owner ask, live, 2026-12-06:
-- "when adding user manually, add roles for admin, owner and office staff").
--
-- NOT APPLIED -- written only, per this dispatch's explicit instruction. The coordinator reviews
-- and runs this via the Supabase Management API after reviewing the PR.
--
-- src/engine/permissions.js's DEFAULT_ROLES is this check constraint's real source of truth (see
-- schema.sql's own header comment) -- this migration is the DB-side half of adding the new
-- 'office_staff' role id there. Conservative permission template: a straight copy of MANAGER_PERMS
-- (no elevated operational-data access), flagged as an explicit judgment call in the PR body for
-- the owner to sanity-check, since no exact spec for office-staff access was given beyond "add it
-- to the dropdown."
--
-- staff_assignments.role's own CHECK constraint (schema.sql, staff_assignments_role_check) is
-- DELIBERATELY NOT touched here -- office_staff never oversees a store or another person in the
-- org-assignment graph (it's not part of the store/district hierarchy at all, same as how
-- admin/owner never appear as staff_assignments targets either), so it has no reason to be a
-- valid staff_assignments.role value.
-- ============================================================================================

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff'));
