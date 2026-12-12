-- Store Support role (owner ask, live, 2026-12-12) — Mario Reeves' dedicated, full-time
-- above-store role: solely responsible for preparing every Oklahoma location for its annual RGR
-- (Running Great Restaurants) graded visit. Owner's own framing: "You can make him simply above
-- store, if you'd like or Store Support" — same conservative baseline as the maintenance/it_tech/
-- people_training roles added the same day (schema-add-maintenance-it-people-roles-2026-12-12.sql):
-- widens `profiles.role`'s CHECK constraint only. Already applied live via the Supabase
-- Management API and confirmed via `pg_get_constraintdef`; this file keeps the live schema and the
-- repo's own schema.sql in sync, per this project's standing convention for every such widening.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff',
                   'maintenance', 'it_tech', 'people_training', 'store_support'));
