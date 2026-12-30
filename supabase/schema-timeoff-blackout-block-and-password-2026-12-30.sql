-- Two owner rules for Time Off go-live (2026-12-30).
-- 1. "Blackouts should block, full stop", and "configurable as to if someone wants to allow overrides and then a precise
--    selection of everyone allowed to override, per blackout period". Each blackout has override_person_ids, empty by default:
--      empty: nobody can request, approve or record time off on it.
--      people picked: it can be requested, and only those people can approve or record it. Overlapping blackouts must all allow them.
--    Who may decide a request at all is unchanged (time_off_requests_authority). requires_level is no longer read by anything.
-- 2. A super admin can require someone to choose a new password: profiles.new_password_required_at, checked at sign-in
--    (AuthGate.js) and cleared by that person once they have saved one.
-- ROLLBACK: drop trigger time_off_requests_c_blackout on public.time_off_requests; the column and functions can stay.
begin;

alter table public.time_off_blackout_dates add column if not exists override_person_ids uuid[] not null default '{}';
comment on column public.time_off_blackout_dates.override_person_ids is 'People allowed to override this blackout. Empty = no overrides.';

-- The first overlapping blackout that stops p_uid (null = one that nobody may override). Reads past row access on purpose: an
-- approver must be stopped by a blackout they cannot see.
create or replace function public.time_off_blackout_reason(p_loc text, p_start date, p_end date, p_uid uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(btrim(b.reason), ''), 'restricted period')
    from public.time_off_blackout_dates b
   where b.start_date <= p_end and b.end_date >= p_start
     and (b.loc is null or ltrim(b.loc, '0') = ltrim(coalesce(p_loc, ''), '0'))
     and (case when p_uid is null then cardinality(b.override_person_ids) = 0 else not p_uid = any (b.override_person_ids) end)
   order by b.start_date limit 1;
$$;
revoke all on function public.time_off_blackout_reason(text, date, date, uuid) from public, anon;
grant execute on function public.time_off_blackout_reason(text, date, date, uuid) to authenticated, service_role;

create or replace function public.time_off_block_blackout()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare why text; asking boolean;
begin
  if not public.time_off_is_client() or NEW.status not in ('pending', 'approved') then return NEW; end if;
  -- Only a new request, an approval, or a change of dates or store. A reopen back to pending is left alone.
  if TG_OP = 'UPDATE'
     and not (NEW.status = 'approved' and OLD.status is distinct from 'approved')
     and NEW.start_date is not distinct from OLD.start_date and NEW.end_date is not distinct from OLD.end_date
     and NEW.loc is not distinct from OLD.loc then
    return NEW;
  end if;
  asking := NEW.status = 'pending' and NEW.person_id = auth.uid();
  why := public.time_off_blackout_reason(NEW.loc, NEW.start_date, NEW.end_date, case when asking then null else auth.uid() end);
  if why is not null then
    raise exception 'These dates are blacked out (%). %', why,
      case when asking then 'Time off can''t be requested on them.' else 'You are not one of the people allowed to override it.' end using errcode = '42501';
  end if;
  return NEW;
end; $$;

drop trigger if exists time_off_requests_c_blackout on public.time_off_requests;
create trigger time_off_requests_c_blackout before insert or update on public.time_off_requests
  for each row execute function public.time_off_block_blackout();

alter table public.profiles add column if not exists new_password_required_at timestamptz;
comment on column public.profiles.new_password_required_at is
  'Set by admin_require_new_password(). The person must save a password at their next sign-in or app open; then cleared. NULL = nothing pending.';
grant select (new_password_required_at) on public.profiles to authenticated;

create or replace function public.admin_require_new_password(target_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.is_time_off_super_admin() then
    raise exception 'Only a Time Off super admin can require a new password' using errcode = '42501';
  end if;
  update public.profiles set new_password_required_at = now() where id = target_user_id;
  if not found then raise exception 'That account was not found'; end if;
end; $$;

create or replace function public.clear_new_password_required()
returns void language sql security definer set search_path = public, pg_temp as $$
  update public.profiles set new_password_required_at = null where id = auth.uid() and new_password_required_at is not null;
$$;
revoke all on function public.admin_require_new_password(uuid), public.clear_new_password_required() from public, anon;
grant execute on function public.admin_require_new_password(uuid), public.clear_new_password_required() to authenticated;

commit;
