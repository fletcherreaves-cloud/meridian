-- Owner ask 2026-12-19: the Time Off super admin can edit too; "super admin should have no restrictions in the time off area".
-- Gives a Time Off super admin the writes Time Off needs that were admin-only, with a guard on accounts so the
-- grant can't be used to take over the app.

-- 1. Accounts: a super admin may update profiles in their tenant ...
drop policy if exists "profiles: time off super admin write" on public.profiles;
create policy "profiles: time off super admin write" on public.profiles
  for update to authenticated
  using (tenant_id = (select current_tenant_id()) and (select is_time_off_super_admin()))
  with check (tenant_id = (select current_tenant_id()) and (select is_time_off_super_admin()));

-- ... but anyone who is not a real admin can't create or touch admin/owner accounts, change their own role,
-- or change developer/tenant/PIN fields. Real admins (and service jobs, no signed-in user) are unaffected.
create or replace function public.guard_profile_update_by_non_admin()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare me uuid := auth.uid();
begin
  if me is null or coalesce((select role from public.profiles where id = me), '') = 'admin' then
    return NEW;
  end if;
  if OLD.role in ('admin','owner') then
    raise exception 'Only an admin can change an admin or owner account' using errcode = '42501';
  end if;
  if NEW.role in ('admin','owner') then
    raise exception 'Only an admin can give someone the % role', NEW.role using errcode = '42501';
  end if;
  if NEW.id = me and NEW.role is distinct from OLD.role then
    raise exception 'You can''t change your own role' using errcode = '42501';
  end if;
  if NEW.id is distinct from OLD.id or NEW.tenant_id is distinct from OLD.tenant_id
     or NEW.is_developer is distinct from OLD.is_developer
     or NEW.timeoff_pin_hash is distinct from OLD.timeoff_pin_hash
     or NEW.timeoff_pin_fail_count is distinct from OLD.timeoff_pin_fail_count
     or NEW.timeoff_pin_locked_until is distinct from OLD.timeoff_pin_locked_until then
    raise exception 'That field can only be changed by an admin' using errcode = '42501';
  end if;
  return NEW;
end;
$function$;
drop trigger if exists guard_profile_update_by_non_admin on public.profiles;
create trigger guard_profile_update_by_non_admin before update on public.profiles
  for each row execute function public.guard_profile_update_by_non_admin();

-- 2. Work email directory (Time Off saves the email it invites with).
drop policy if exists "org_email_directory: time off super admin write" on public.org_email_directory;
create policy "org_email_directory: time off super admin write" on public.org_email_directory
  for all to authenticated using ((select is_time_off_super_admin())) with check ((select is_time_off_super_admin()));

-- 3. Approval steps for any request, not only the super admin's own stores.
drop policy if exists "time_off_approval_steps: super admin all" on public.time_off_approval_steps;
create policy "time_off_approval_steps: super admin all" on public.time_off_approval_steps
  for all to authenticated using ((select is_time_off_super_admin())) with check ((select is_time_off_super_admin()));
