-- ── profiles.position_tag + pending_invites (owner ask, 2026-12-08) ─────────────────────────────
-- Two closely-related asks from the same conversation:
--
-- 1. position_tag: an admin-set free-form label (GM/AM/Office Staff/etc.), independent of `role`
--    (which drives permission templates) and of `job_title_code` (LifeLenz-roster-driven,
--    hourly-employee-scoped, auto-synced -- see that column's own comment in
--    schema-profiles-roster-dates-2026-12-07.sql). Purpose: let the owner batch-grant panel
--    access later by tag ("turn on Labor Tools for everyone tagged GM") without touching role or
--    re-deriving it from a field that serves a different, already-committed purpose.
--
-- 2. pending_invites + an updated handle_new_user(): closes a real, measured gap. profiles.id is
--    a foreign key to auth.users.id, so a profile row cannot exist before the recipient's auth
--    user does -- supabase.auth.signInWithOtp() creates that auth user (and this trigger fires)
--    the INSTANT an admin clicks Send, not when the recipient opens the email. Before this, every
--    invite surface in the app (Admin > Users' quick invite, Time Off's AddUserManuallyModal/
--    RosterInviteModal/AdminSyncTab) left role/accessible_locs at their column defaults
--    ('manager' / null -- null means UNRESTRICTED, every store, per this table's own comment)
--    until an admin separately, manually fixed the row afterward -- a real, standing exposure
--    window on every single invite, not a hypothetical one.
--
--    pending_invites lets an admin stage role/accessible_locs/position_tag keyed by email BEFORE
--    calling signInWithOtp. handle_new_user() now looks up a matching row (by lower(email), not
--    yet consumed) and uses it directly in the SAME insert that creates the profile -- one atomic
--    trigger transaction, not a client-side poll-then-UPDATE race. This closes the window
--    completely for the two RLS-governed, data-scope-critical fields (role, accessible_locs).
--
--    access_type/grant_admin/super_admin are staged here too but are NOT applied by this trigger:
--    they drive panel_access_overrides (Time Off lockdown) and time_off_admins (admin grant),
--    whose panel-id/table knowledge lives in src/app/panel-registry.js and application code, not
--    SQL -- replicating that list inside a trigger would be exactly the kind of drift-prone
--    duplication this codebase's standing rules warn against (see CLAUDE.md's "check whether a
--    helper exists" / "regenerate the loader field map" rules for the same reasoning applied
--    elsewhere). Those two stay a short client-side poll-then-write after signInWithOtp, same as
--    before -- a UI-visibility concern, not a cross-store DATA-scope one, so the stakes are lower
--    and the brief window is an accepted tradeoff, not an oversight.
--
-- Verified live, end-to-end, before this file was written: staged a throwaway pending_invites row
-- (role='do', accessible_locs=['0003708','0005183'], position_tag='DO'), inserted a matching
-- auth.users row directly, and confirmed the resulting profiles row carried exactly those staged
-- values -- then deleted all three test rows.

alter table public.profiles add column if not exists position_tag text;
comment on column public.profiles.position_tag is
  'Admin-set free-form position/job tag (GM, AM, Office Staff, etc.), independent of role/accessible_locs and of job_title_code (LifeLenz-roster-driven, hourly-employee scoped). Purpose: batch panel-access decisions later by tag without changing role. Owner ask 2026-12-08.';

create table if not exists public.pending_invites (
  email            text primary key,
  role             text,
  accessible_locs  text[],
  position_tag     text,
  access_type      text default 'full' check (access_type in ('full','timeoff_only')),
  grant_admin      boolean not null default false,
  super_admin      boolean not null default false,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now(),
  consumed_at      timestamptz
);
comment on table public.pending_invites is
  'Staged role/accessible_locs/position_tag for an email BEFORE the recipient ever has an auth.users row. handle_new_user() consumes a matching row atomically in the same trigger transaction that creates profiles, so there is no window where a newly-invited user is unrestricted while an admin manually catches up. access_type/grant_admin/super_admin are read by application code right after signInWithOtp succeeds (panel_access_overrides/time_off_admins are app-level writes, not something this trigger touches -- see this file''s own header comment). Owner ask 2026-12-08.';

alter table public.pending_invites enable row level security;
drop policy if exists "pending_invites: admin all" on public.pending_invites;
create policy "pending_invites: admin all" on public.pending_invites for all
  using (public.get_my_role() in ('admin','owner')) with check (public.get_my_role() in ('admin','owner'));

-- Replaces the original handle_new_user() (this file's header comment above has the full why).
-- The INSERT's own column list/defaults are unchanged for anyone with no matching pending_invites
-- row (role still defaults to 'manager', accessible_locs/position_tag still null) -- this is a
-- strict superset of the original behavior, not a change to it.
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

  if pending.email is not null then
    update public.pending_invites set consumed_at = now() where email = pending.email;
  end if;

  return new;
end;
$$ language plpgsql security definer;
