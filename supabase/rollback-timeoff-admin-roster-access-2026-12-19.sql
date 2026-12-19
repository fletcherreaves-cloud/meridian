-- Rollback for schema-timeoff-admin-roster-access-2026-12-19.sql
begin;
drop policy if exists "pending_invites: time off admins" on public.pending_invites;
drop policy if exists "org_email_directory: time off admins read" on public.org_email_directory;
drop function if exists public.time_off_roster_directory();
drop policy if exists time_off_exception_dismissals_loc_scope on public.time_off_exception_dismissals;
create policy time_off_exception_dismissals_loc_scope on public.time_off_exception_dismissals
  as restrictive for all to authenticated
  using (((select public.my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select public.my_locs())))))
  with check (((select public.my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select public.my_locs())))));
commit;
