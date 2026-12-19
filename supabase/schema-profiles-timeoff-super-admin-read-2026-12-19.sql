-- Owner ask 2026-12-19: the owner's and the Time Off super admin's logins must see everything in Time Off, including their own rows.
-- A Time Off super admin (time_off_admins.super_admin, or admin/owner) reads every profile in their own tenant.
-- Read only; writes keep their existing admin-only policies. Store-scoped readers are unchanged.
drop policy if exists "profiles: time off super admin read" on public.profiles;
create policy "profiles: time off super admin read" on public.profiles
  for select to authenticated
  using (tenant_id = (select current_tenant_id()) and (select is_time_off_super_admin()));
