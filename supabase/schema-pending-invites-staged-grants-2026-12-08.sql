-- ── Staged grants on pending_invites (owner ask, 2026-12-08: "why can't we front load grants
-- prior to them logging in") ────────────────────────────────────────────────────────────────────
-- time_off_balances.person_id is a foreign key to profiles.id, which is itself a foreign key to
-- auth.users.id (schema-pending-invites-2026-12-08.sql's own header) -- a balance row structurally
-- cannot exist before the recipient's first sign-in creates that auth.users row. That link can't
-- change (profiles.id = auth.users.id is how RLS identifies a person everywhere in this app, not
-- just Time Off).
--
-- But the WINDOW between "staged" and "real account exists" is exactly what pending_invites +
-- handle_new_user() already closed for role/accessible_locs/position_tag (same file, same
-- reasoning) -- an admin stages values now, and the trigger applies them atomically in the SAME
-- transaction that creates the profile, the instant the recipient first logs in. This extends that
-- proven mechanism to the entitlement AMOUNTS too, computed once at STAGE time (in JS, reusing
-- computeAutoGrantEntitlement/autoGrantForRosterRow -- the exact same engine Apply Auto Grants
-- already calls) and stored as plain numbers here, never as a formula the trigger would have to
-- re-derive -- same "don't duplicate entitlement logic in SQL" reasoning this file's sibling
-- migration already gives for why access_type/grant_admin/super_admin stay app-level.
--
-- `staged_grant_year` is the calendar year these three amounts are FOR (computed client-side as
-- computeAutoGrantEntitlement's own asOfYear default -- "now" at staging time), so the trigger
-- knows which year's time_off_balances row to write without any date math of its own.
--
-- All four columns are nullable: a person whose job title/hire date can't yet be resolved at
-- staging time (not on any roster, or roster has no hire date) simply has them left null, and
-- nothing changes from today's behavior -- Apply Auto Grants (or a manual grant) after they log in
-- remains the fallback path, never a regression.
-- `staged_loc` (time_off_balances.loc is `not null` -- "home store at time of grant" -- an empty
-- placeholder would silently hide the row from every loc-scoped admin's RLS-filtered queries, so
-- a real store code is required for ANY balance row to be written, not optional like the other
-- three amounts below). Zero-stripped, same convention loc columns use throughout this schema.
alter table public.pending_invites add column if not exists staged_loc text;
alter table public.pending_invites add column if not exists staged_grant_year int;
alter table public.pending_invites add column if not exists staged_vacation_days numeric;
alter table public.pending_invites add column if not exists staged_pto_days numeric;
alter table public.pending_invites add column if not exists staged_holiday_days numeric;

create or replace function public.handle_new_user()
returns trigger as $$
declare
  pending public.pending_invites%rowtype;
begin
  select * into pending from public.pending_invites
    where lower(email) = lower(new.email) and consumed_at is null
    order by created_at desc limit 1;

  insert into public.profiles (id, email, name, role, accessible_locs, position_tag)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    coalesce(pending.role, 'manager'),
    pending.accessible_locs,
    pending.position_tag
  )
  on conflict (id) do nothing;

  -- Staged entitlement amounts (new, 2026-12-08) -- written in the SAME trigger transaction as the
  -- profile above, so there is no window where the account exists but its balances don't yet.
  -- grant_source='auto' matches applyAutoGrant()'s own convention (src/lib/supabase.js) exactly --
  -- an admin's later manual edit still always wins and is never overwritten (that guard lives in
  -- applyAutoGrant's own check, unaffected by this trigger ever inserting the FIRST row here).
  if pending.email is not null and pending.staged_grant_year is not null and pending.staged_loc is not null then
    if pending.staged_vacation_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'vacation', pending.staged_grant_year, pending.staged_vacation_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_pto_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'pto', pending.staged_grant_year, pending.staged_pto_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_holiday_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'holiday', pending.staged_grant_year, pending.staged_holiday_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
  end if;

  if pending.email is not null then
    update public.pending_invites set consumed_at = now() where email = pending.email;
  end if;

  return new;
end;
$$ language plpgsql security definer;
