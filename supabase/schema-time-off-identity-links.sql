-- ✅ LIVE (applied 2026-12-19, owner go in the Mise chat; real-login check 9/9). Originally written 2026-12-07, Task 2: Sync Exceptions "match to existing user"
-- Depends on schema-time-off.sql (✅ LIVE) for public.is_time_off_admin() and time_off_audit_log.
--
-- ── time_off_identity_links -- "this LifeLenz roster identity is actually this existing person,
-- not a new person" (owner ask, 2026-12-07) ──────────────────────────────────────────────────────
-- Task 1's job-code matching (schema-lifelenz-employee-roster-matched-by.sql) only auto-resolves
-- an UNAMBIGUOUS case. When it can't -- two candidates share a job code, or there's no job-code
-- signal at all -- a LifeLenz-only roster row (someone whose name changed, e.g. married/maiden
-- name) keeps showing up in Sync Exceptions' "New or possibly eligible" list even though the SAME
-- real person already has a Time Off account under their old name. Without a persisted fix, that
-- same false "new person" suggestion resurfaces on every future sync -- exactly the failure mode
-- CLAUDE.md's standing rule warns about ("the same mismatch would otherwise resurface").
--
-- This table is that persisted fix: one row says "LifeLenz identity <lifelenz_person_key> (at
-- <loc>, as of the day it was linked) is the SAME person as Meridian profile <linked_person_id>".
-- src/engine/time-off.js's buildEligibleRoster() reads it as a 4th union source and merges the
-- LifeLenz-only candidate into the EXISTING profile's row instead of listing it separately --
-- which is also what makes the candidate stop appearing in Sync Exceptions at all (it has a
-- personId now, same as any other known account).
--
-- Deliberately keyed on `lifelenz_person_key` (whatever resolveRosterPersonKeys() currently
-- resolved that row to -- a real employment id, or a synthetic 'name:<x>' key when nothing else
-- was available) rather than on a name: a name can keep changing; a specific key, once an admin
-- has confirmed what it means, should keep meaning that from then on. The known trade-off (see
-- memory/finding-lifelenz-identity-matching-and-linking-2026-12-07.md): if a LATER pull resolves
-- the SAME person to a DIFFERENT key (e.g. Task 1's own job-code match upgrades a long-standing
-- synthetic key to a real id), this link simply stops matching anything -- it is never wrong, it
-- just goes quietly stale, and buildEligibleRoster's normal name/profile matching takes back over
-- (not a regression from before this table existed).
--
-- Same reversibility + logging convention as time_off_account_status / time_off_exception_
-- dismissals (schema-time-off.sql): never deleted, undone_at/undone_by record a reversal in
-- place, and a trigger writes time_off_audit_log on every insert/update so this is never a write
-- the app could forget to log.
--
-- Idempotent -- safe to re-run.
create table if not exists public.time_off_identity_links (
  id                 uuid primary key default gen_random_uuid(),
  loc                text not null,  -- zero-stripped, matching time_off_exception_dismissals' own convention
  lifelenz_person_key text not null, -- the LifeLenz-side key being linked (real employment id, or 'name:<x>')
  linked_person_id   uuid not null references public.profiles(id) on delete cascade,  -- the EXISTING Meridian person this identity belongs to
  linked_by          uuid references public.profiles(id),
  linked_at          timestamptz default now(),
  undone_by          uuid references public.profiles(id),
  undone_at          timestamptz,
  unique (loc, lifelenz_person_key)
);
create index if not exists time_off_identity_links_person_idx on public.time_off_identity_links (linked_person_id);
alter table public.time_off_identity_links enable row level security;
drop policy if exists "time_off_identity_links: admin only" on public.time_off_identity_links;
create policy "time_off_identity_links: admin only" on public.time_off_identity_links for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

create or replace function public.log_time_off_identity_link()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    coalesce(NEW.undone_by, NEW.linked_by, auth.uid()),
    case when NEW.undone_at is not null then 'identity_link.undo' else 'identity_link.create' end,
    'time_off_identity_links',
    NEW.id::text,
    case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end,
    to_jsonb(NEW)
  );
  return NEW;
end;
$$;
drop trigger if exists time_off_identity_links_audit on public.time_off_identity_links;
create trigger time_off_identity_links_audit
  after insert or update on public.time_off_identity_links
  for each row execute function public.log_time_off_identity_link();

comment on table public.time_off_identity_links is
  'Admin-confirmed "this LifeLenz identity (loc + lifelenz_person_key) is this existing Meridian person (linked_person_id), not a new one" -- Sync Exceptions "Match to existing user" / "Link LifeLenz identity" actions (2026-12-07). Read by buildEligibleRoster() as a 4th union source. Never deleted; undone_by/undone_at record a reversal in place, same convention as time_off_account_status/time_off_exception_dismissals.';

-- Added at live apply (2026-12-19), matching the live sibling time_off_exception_dismissals:
-- a restrictive store-scope policy, and no table rights for the anonymous key.
drop policy if exists time_off_identity_links_loc_scope on public.time_off_identity_links;
create policy time_off_identity_links_loc_scope on public.time_off_identity_links as restrictive for all
  using ( (select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))) )
  with check ( (select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );
revoke select, insert, update, delete, truncate on public.time_off_identity_links from anon;
