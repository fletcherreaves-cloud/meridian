-- Blackout overrides can name a supervisor before their account exists (owner, 2026-12-30: "add supervisors to list for overrides
-- on blackout dates in case we ever want them to be able to"). Everyone signed in can read the blackout rows, so a waiting person is
-- held there by an opaque id (pending_invites.staged_id), never an email. That id becomes their real one when their account is made,
-- or on the next save if the page was loaded before that. An id that never becomes an account can approve nothing.
-- ROLLBACK: drop both triggers and functions; the column can stay.
begin;

alter table public.pending_invites add column if not exists staged_id uuid not null default gen_random_uuid();
create unique index if not exists pending_invites_staged_id_key on public.pending_invites (staged_id);
comment on column public.pending_invites.staged_id is 'Opaque stand-in for this person until their account exists (time_off_blackout_dates.override_person_ids).';

create or replace function public.time_off_link_staged_overrider()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staged uuid;
begin
  select i.staged_id into v_staged from auth.users u join public.pending_invites i on lower(i.email) = lower(u.email) where u.id = new.id;
  if v_staged is not null then
    update public.time_off_blackout_dates set override_person_ids = array_replace(override_person_ids, v_staged, new.id)
     where v_staged = any (override_person_ids);
  end if;
  return new;
end; $$;
drop trigger if exists time_off_link_staged_overrider on public.profiles;
create trigger time_off_link_staged_overrider after insert on public.profiles
  for each row execute function public.time_off_link_staged_overrider();

create or replace function public.time_off_blackout_resolve_staged()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if cardinality(new.override_person_ids) > 0 then
    new.override_person_ids := (select coalesce(array_agg(distinct coalesce(u.id, x.id)), '{}')
      from unnest(new.override_person_ids) x(id)
      left join public.pending_invites i on i.staged_id = x.id
      left join auth.users u on lower(u.email) = lower(i.email));
  end if;
  return new;
end; $$;
drop trigger if exists time_off_blackout_resolve_staged on public.time_off_blackout_dates;
create trigger time_off_blackout_resolve_staged before insert or update on public.time_off_blackout_dates
  for each row execute function public.time_off_blackout_resolve_staged();

revoke all on function public.time_off_link_staged_overrider(), public.time_off_blackout_resolve_staged() from public, anon, authenticated;

commit;
