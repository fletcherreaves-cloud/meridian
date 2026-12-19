-- Time Off admins who are not admin/owner (e.g. a Time Off super admin with an office_staff role, or an
-- area supervisor granted Time Off admin) need to see the people they stage and manage.
-- Owner, 2026-12-19: "fix that role permission as she is who is managing this".
-- Part 1 (pending_invites) is LIVE as of 2026-12-19. Parts 2-4 are written to run together.

-- 1) Staged invites. Super admins: every row. Plain Time Off admins: only rows whose store access and home
--    store sit inside their own stores. Nobody but admin/owner can stage an admin or owner invite, because a
--    staged role becomes the person's real role at first sign-in.
begin;
drop policy if exists "pending_invites: time off admins" on public.pending_invites;
create policy "pending_invites: time off admins" on public.pending_invites as permissive for all to authenticated
  using (
    (select public.is_time_off_super_admin())
    or ((select public.is_time_off_admin())
        and accessible_locs is not null and accessible_locs <@ coalesce((select public.my_locs()), '{}'::text[])
        and (staged_loc is null or ltrim(staged_loc,'0') = any(coalesce((select public.my_locs()), '{}'::text[]))))
  )
  with check (
    coalesce(role, '') not in ('admin', 'owner')
    and (
      (select public.is_time_off_super_admin())
      or ((select public.is_time_off_admin())
          and accessible_locs is not null and accessible_locs <@ coalesce((select public.my_locs()), '{}'::text[])
          and (staged_loc is null or ltrim(staged_loc,'0') = any(coalesce((select public.my_locs()), '{}'::text[]))))
    )
  );
commit;

begin;
-- 2) Company email directory (names and work emails only): readable by Time Off admins.
drop policy if exists "org_email_directory: time off admins read" on public.org_email_directory;
create policy "org_email_directory: time off admins read" on public.org_email_directory
  as permissive for select to authenticated using ((select public.is_time_off_admin()));

-- 3) LifeLenz roster without pay: lifelenz_employee_roster keeps its admin/owner/vp/do-only RLS (it holds
--    pay_rate and termination_reason). This function returns only the columns Time Off needs, to Time Off
--    admins and the wage roles, limited to the caller's own stores (admin/owner: all). The app calls it only
--    when the direct table read comes back empty (src/lib/supabase.js, _timeOffRosterDirectory).
create or replace function public.time_off_roster_directory()
returns table (loc text, person_key text, full_name text, job_title_code text, status text,
               matched_by text, hire_date date, restaurant_start_date date)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.loc, r.person_key, r.full_name, r.job_title_code, r.status, r.matched_by, r.hire_date, r.restaurant_start_date
  from public.lifelenz_employee_roster r
  where r.tenant_id = public.current_tenant_id()
    and (public.is_time_off_admin() or public.get_my_role() in ('admin','owner','vp','do'))
    and (not public.is_timeoff_only_user() or public.is_time_off_admin())
    and (public.my_locs() is null or ltrim(r.loc, '0') = any(public.my_locs()))
  order by r.loc, r.person_key;
$$;
revoke all on function public.time_off_roster_directory() from public, anon;
grant execute on function public.time_off_roster_directory() to authenticated;

-- 4) Sync Exceptions dismissals for people with no single store (district-level, loc saved as ''): a store
--    list can never contain '', so the store-scope rule refused every such dismissal from anyone but
--    admin/owner. Super admins may dismiss them; store-scoped rows are unchanged.
drop policy if exists time_off_exception_dismissals_loc_scope on public.time_off_exception_dismissals;
create policy time_off_exception_dismissals_loc_scope on public.time_off_exception_dismissals
  as restrictive for all to authenticated
  using (((select public.my_locs()) is null)
         or (ltrim(loc, '0') in (select unnest((select public.my_locs()))))
         or (loc = '' and (select public.is_time_off_super_admin())))
  with check (((select public.my_locs()) is null)
         or (ltrim(loc, '0') in (select unnest((select public.my_locs()))))
         or (loc = '' and (select public.is_time_off_super_admin())));
commit;
