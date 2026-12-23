-- Undo schema-timeoff-team-view-2026-12-23.sql: the three read policies as they were before it.
-- The app copes with the functions being gone (it falls back to filtering what it can read).
begin;
drop policy if exists "time_off_requests: self or overseer read" on public.time_off_requests;
create policy "time_off_requests: self or overseer read" on public.time_off_requests for select using (
  person_id = (select auth.uid()) or (select public.my_locs()) is null
  or ltrim(loc, '0') in (select unnest((select public.my_locs())))
  or (select public.is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id)));
drop policy if exists "time_off_balances: self or overseer read" on public.time_off_balances;
create policy "time_off_balances: self or overseer read" on public.time_off_balances for select using (
  person_id = (select auth.uid()) or (select public.my_locs()) is null
  or ltrim(loc, '0') in (select unnest((select public.my_locs()))));
drop policy if exists "profiles: scoped read" on public.profiles;
create policy "profiles: scoped read" on public.profiles for select using (
  id = (select auth.uid())
  or (tenant_id = (select public.current_tenant_id())
      and ((select public.get_my_role()) = any (array['admin', 'owner'])
        or ((select public.my_locs()) is not null
            and (select coalesce(array_agg(ltrim(t.x, '0')), '{}'::text[]) from unnest(coalesce(profiles.accessible_locs, '{}'::text[])) t(x)
                 where t.x <> '__none__') && (select public.my_locs())))));
drop function if exists public.time_off_team_days();
drop function if exists public.time_off_team_names();
drop function if exists public.time_off_is_leader();
commit;
