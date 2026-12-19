drop policy if exists "profiles: time off super admin write" on public.profiles;
drop trigger if exists guard_profile_update_by_non_admin on public.profiles;
drop function if exists public.guard_profile_update_by_non_admin();
drop policy if exists "org_email_directory: time off super admin write" on public.org_email_directory;
drop policy if exists "time_off_approval_steps: super admin all" on public.time_off_approval_steps;
