-- Time Off: deactivate / reactivate a person from Users (owner ask 2026-12-19: "when someone quits
-- they can be removed ... deactivate and hide or move to a new section").
--
-- Deactivating never deletes anything: balances, requests and history stay (the payback report
-- for people who leave before their one-year anniversary needs them). It does two things in one
-- step:
--   1. profiles.disabled_at = now(). That is the existing login switch -- AuthGate refuses the
--      session and get_my_role()/my_locs() return nothing for a disabled profile, so RLS denies it
--      too (see schema-profile-merge-2026-12-12.sql).
--   2. time_off_account_status = 'deactivated' with the reason, which drives the Users screen's
--      Deactivated section and the person's own banner, and is audit-logged by its own trigger.
-- Reactivating clears disabled_at (unless the profile was merged into another, which stays
-- disabled) and sets the status back to 'active'.
--
-- Who may call it: a Time Off super admin for anyone; another Time Off admin only for people
-- whose stores are all inside their own. Nobody can deactivate themselves, and only an admin or
-- owner can deactivate an admin or owner account (the profiles guard trigger enforces the same).
--
-- Rollback: drop function public.time_off_set_person_active(uuid, boolean, text);

create or replace function public.time_off_set_person_active(p_person uuid, p_active boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me uuid := auth.uid();
  my_role text;
  t record;
  caller_locs text[];
begin
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_person = me then
    raise exception 'You can''t deactivate your own account' using errcode = '42501';
  end if;
  select role into my_role from public.profiles where id = me;
  select id, role, accessible_locs, merged_into into t from public.profiles where id = p_person;
  if t.id is null then
    raise exception 'That account was not found' using errcode = 'P0002';
  end if;
  if t.role in ('admin','owner') and coalesce(my_role, '') not in ('admin','owner') then
    raise exception 'Only an admin can deactivate an admin or owner account' using errcode = '42501';
  end if;
  if not public.is_time_off_super_admin() then
    if not public.is_time_off_admin() then
      raise exception 'Only a Time Off admin can do that' using errcode = '42501';
    end if;
    caller_locs := public.my_locs();
    if caller_locs is not null and (t.accessible_locs is null or cardinality(t.accessible_locs) = 0
        or not (array(select ltrim(x, '0') from unnest(t.accessible_locs) x) <@ array(select ltrim(y, '0') from unnest(caller_locs) y))) then
      raise exception 'That person works outside your stores' using errcode = '42501';
    end if;
  end if;

  if p_active then
    update public.profiles set disabled_at = null where id = p_person and merged_into is null;
  else
    update public.profiles set disabled_at = coalesce(disabled_at, now()) where id = p_person;
  end if;

  insert into public.time_off_account_status (person_id, status, reason, changed_by, changed_at)
  values (p_person, case when p_active then 'active' else 'deactivated' end, nullif(trim(coalesce(p_reason, '')), ''), me, now())
  on conflict (person_id) do update
    set status = excluded.status, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at;
end;
$$;

revoke all on function public.time_off_set_person_active(uuid, boolean, text) from public, anon;
grant execute on function public.time_off_set_person_active(uuid, boolean, text) to authenticated;
