-- Add 3 new profiles.role values: maintenance, it_tech, people_training (owner ask, live,
-- 2026-12-12: "I also have company maintenance team, it/tech team, people/training team and
-- office staff") -- same shape office_staff already is (schema-add-office-staff-role-2026-12-06.sql):
-- company-wide utility department teams, outside the store/district/patch operational ladder
-- entirely. Permission template is a straight copy of MANAGER_PERMS for all three, same
-- conservative baseline office_staff got -- see src/engine/permissions.js's own comment on
-- MAINTENANCE_PERMS/IT_TECH_PERMS/PEOPLE_TRAINING_PERMS for the judgment-call flag.
--
-- Deliberately NOT added to staff_assignments_role_check -- same reasoning as office_staff: never
-- a staff_assignments target (no store/district reports-to graph membership for a department
-- team), never a buildDirectReports overseer/report, never in rbac-tier-preset.js's TIER_OF_ROLE
-- map. Idempotent: safe to re-run.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff',
                   'maintenance', 'it_tech', 'people_training'));
