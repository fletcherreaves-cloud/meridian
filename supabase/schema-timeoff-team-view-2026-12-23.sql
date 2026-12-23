-- Team view for crew in Time Off (owner, 2026-12-23): below GM, a coworker shows as a name and approved days off.
--   Everyone: all of their own information, unchanged.
--   GM and above, Time Off admins, and named approvers (for the people they approve): unchanged.
--   Everyone else gets coworkers through the two functions below, limited to their own stores:
--     time_off_team_days()   approved dates, person and store. Pending, denied and cancelled requests are not included.
--     time_off_team_names()  names. For GM-and-above people it also returns role, org key and an inactive flag, because
--                            the request form needs them to show and resolve who approves.
--   time_off_overlap_count() is unchanged, so the "teammates already off" warning still counts everyone.
-- Role ranks come from time_off_role_rank(); a role it does not know counts as crew.
-- Safe to run twice. ROLLBACK: rollback-timeoff-team-view-2026-12-23.sql
begin;

create or replace function public.time_off_is_leader()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.time_off_role_rank(public.get_my_role()) <= 6, false) or public.is_time_off_admin();
$$;
comment on function public.time_off_is_leader() is
  'TRUE for GM-and-above roles and Time Off admins: the people who see full Time Off details for their stores (owner, 2026-12-23).';

create or replace function public.time_off_team_days()
returns table(id uuid, person_id uuid, loc text, start_date date, end_date date)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select p.id, p.tenant_id, coalesce(p.is_test, false) as is_test, coalesce(public.my_locs(), '{}'::text[]) as locs
              from public.profiles p where p.id = auth.uid())
  select r.id, r.person_id, ltrim(r.loc, '0'), r.start_date, r.end_date
  from public.time_off_requests r
  join me on true
  join public.profiles p on p.id = r.person_id and p.tenant_id = me.tenant_id
  where r.status = 'approved'
    and r.person_id <> me.id
    and ltrim(r.loc, '0') = any (me.locs)
    and r.end_date >= current_date - 62
    and p.disabled_at is null and p.merged_into is null
    and (me.is_test or not coalesce(p.is_test, false));
$$;
comment on function public.time_off_team_days() is
  'Approved time off at the caller''s own stores: who and which dates, for the Team Calendar (owner, 2026-12-23).';

create or replace function public.time_off_team_names()
returns table(id uuid, name text, locs text[], role text, person text, inactive boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select p.id, p.tenant_id, coalesce(p.is_test, false) as is_test, coalesce(public.my_locs(), '{}'::text[]) as locs
              from public.profiles p where p.id = auth.uid()),
  team as (
    select p.*, me.is_test as me_test, coalesce(public.time_off_role_rank(p.role) <= 6, false) as leader,
           array(select ltrim(x, '0') from unnest(coalesce(p.accessible_locs, '{}'::text[])) x
                 where x <> '__none__' and ltrim(x, '0') = any (me.locs)) as shared
    from public.profiles p join me on p.tenant_id = me.tenant_id and p.id <> me.id)
  select t.id, coalesce(nullif(trim(t.name), ''), 'Teammate'), t.shared,
         case when t.leader then t.role end, case when t.leader then t.person end,
         (t.disabled_at is not null or t.merged_into is not null)
  from team t
  where cardinality(t.shared) > 0
    and (t.leader or (t.disabled_at is null and t.merged_into is null))
    and (t.me_test or not coalesce(t.is_test, false));
$$;
comment on function public.time_off_team_names() is
  'Names of the people at the caller''s own stores, for the Team Calendar and the "who will review this" line (owner, 2026-12-23).';

revoke all on function public.time_off_is_leader(), public.time_off_team_days(), public.time_off_team_names() from public, anon;
grant execute on function public.time_off_is_leader(), public.time_off_team_days(), public.time_off_team_names() to authenticated, service_role;

drop policy if exists "time_off_requests: self or overseer read" on public.time_off_requests;
create policy "time_off_requests: self or overseer read" on public.time_off_requests for select using (
  person_id = (select auth.uid())
  or ((select public.time_off_is_leader()) and ((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs())))))
  or (select public.is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id)));

drop policy if exists "time_off_balances: self or overseer read" on public.time_off_balances;
create policy "time_off_balances: self or overseer read" on public.time_off_balances for select using (
  person_id = (select auth.uid())
  or (((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))))
      and ((select public.time_off_is_leader()) or (select public.is_active_time_off_approver(time_off_balances.loc, time_off_balances.person_id)))));

drop policy if exists "profiles: scoped read" on public.profiles;
create policy "profiles: scoped read" on public.profiles for select using (
  id = (select auth.uid())
  or (tenant_id = (select public.current_tenant_id())
      and ((select public.get_my_role()) = any (array['admin', 'owner'])
        or ((select public.time_off_is_leader()) and (select public.my_locs()) is not null
            and (select coalesce(array_agg(ltrim(t.x, '0')), '{}'::text[]) from unnest(coalesce(profiles.accessible_locs, '{}'::text[])) t(x)
                 where t.x <> '__none__') && (select public.my_locs())))));
commit;
