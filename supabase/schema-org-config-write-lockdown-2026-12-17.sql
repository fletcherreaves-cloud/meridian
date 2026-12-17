-- org_config write lockdown (owner-approved 2026-12-17: "lock app-wide settings to admin and owner only, and let Area
-- Supervisors change only the settings they actually need" -> "yes").
--
-- BEFORE: "config: admin/supervisor write" let admin AND area_supervisor write EVERY key, including org_roles (role
-- permissions) and globally_disabled_panels, so an Area Supervisor could grant themselves more access. "config: tenant
-- write" allowed admin and a legacy 'supervisor' value no profile has. Owner could not write at all.
-- AFTER:
--   admin, owner      -> any key in their tenant
--   area_supervisor   -> only custom_location_groups (saved location groups: Store Dash / Store Analytics / Settings)
--                        and eom_manual_<year>_<month> (Inventory Control > Supervisor Rollup manual entries)
--   gap_target_rules  -> unchanged, its own policy (schema-org-config-gap-target-rules-2026-12-17.sql)
-- Reads are unchanged. Idempotent.
begin;
drop policy if exists "config: admin/supervisor write" on public.org_config;
drop policy if exists "config: tenant write" on public.org_config;
drop policy if exists "config: admin owner write" on public.org_config;
create policy "config: admin owner write" on public.org_config
  for all to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.get_my_role()) in ('admin','owner'))
  with check (tenant_id = (select public.current_tenant_id()) and (select public.get_my_role()) in ('admin','owner'));
drop policy if exists "config: area supervisor scoped write" on public.org_config;
create policy "config: area supervisor scoped write" on public.org_config
  for all to authenticated
  using (tenant_id = (select public.current_tenant_id()) and (select public.get_my_role()) = 'area_supervisor'
         and (key = 'custom_location_groups' or key like 'eom\_manual\_%'))
  with check (tenant_id = (select public.current_tenant_id()) and (select public.get_my_role()) = 'area_supervisor'
         and (key = 'custom_location_groups' or key like 'eom\_manual\_%'));
commit;
