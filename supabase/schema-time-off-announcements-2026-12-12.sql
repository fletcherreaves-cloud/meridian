-- ============================================================================================
-- Time Off Announcements -- admin-authored, individual/group/bulk-targeted, forced-ack-on-login
-- messages scoped to Time-Off-eligible employees only (owner ask, live, 2026-12-12, verbatim):
-- "Let's build in an announcement feature for admin only in Time Off. Make it capable for
-- audience, but only eligible employees. This can be used to send out individual, group or bulk
-- messages or reminders to all those employees. I would envision it giving an alert or
-- notification where possible and minimally a splash screen or somehow forced way to show the
-- message when logging in."
--
-- ⚠️ NOT THE SAME FEATURE as supabase/schema-app-announcements-2026-12-10.sql (`app_announcements`
-- / AnnouncementBanner) -- that one is a dismissible, app-wide, role/loc-scoped top bar modeled on
-- a LifeLenz outage notice. This one is deliberately stronger (forced/blocking until acknowledged,
-- not dismissible) and deliberately narrower in population (named individuals/groups down to one
-- specific Time-Off-eligible person, not just role/loc) and in reach (Time Off's own audience
-- pool only, via buildEligibleRoster(), not the whole `profiles` table). Kept as fully separate
-- tables rather than widening `app_announcements`'s schema -- that table's `active`/dismiss model
-- has no concept of "pending until MY acknowledgment," and retrofitting one onto a table built
-- around a single global on/off switch is a worse shape than two tables that each do one job.
--
-- NOT APPLIED BY THIS FILE -- run live via the Supabase Management API in this same session
-- (standing authorization, CLAUDE.md Dev Rules: "in a live session with the owner, run schema/DDL
-- via the Supabase Management API without asking first"), then read back directly to confirm --
-- see the PR description for the exact commands and output. This file is the durable record of
-- what ran, same convention as every other schema-*.sql in this directory.
--
-- time_off_announcements -- one row per sent announcement. `audience_type`/`audience_value`
-- record what was ASKED for, resolved against the real eligible roster at SEND time (not
-- re-resolved later) -- so a person who leaves the roster after the send keeps whatever
-- time_off_announcement_reads row they were already given (reversible via that row's own
-- acknowledged_at, never deleted), and a person who joins the roster afterward is correctly NOT
-- retroactively added to an announcement that already went out. `active` is the standard
-- soft-disable this codebase uses everywhere instead of a hard delete (CLAUDE.md: "never
-- hard-delete, active/soft-disable instead") -- turning an announcement inactive stops the forced
-- splash from blocking anyone NOT YET acknowledged (the pending-check below is active-gated), but
-- never deletes the row or anyone's read history.
-- ============================================================================================

create table if not exists public.time_off_announcements (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  body          text not null,
  audience_type text not null check (audience_type in ('individual', 'group', 'bulk')),
  -- individual: {"personIds": ["<profiles.id>", ...]}
  -- group:      {"roles": ["gm", ...] | null, "locs": ["3708", ...] | null}  -- either or both may
  --             be null/omitted, meaning "no filter on that axis"; at least one of the two should
  --             be set in practice (the UI always sets what it's offering), same "trust the app to
  --             set sane fields" posture time_off_balance_change_requests' own optional-fields
  --             comment already documents for this schema.
  -- bulk:       null
  audience_value jsonb,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  active        boolean not null default true,
  expires_at    timestamptz
);
create index if not exists time_off_announcements_active_idx on public.time_off_announcements(active);
alter table public.time_off_announcements enable row level security;

-- The targeted-read policy (below the time_off_announcement_reads table, created next) references
-- that table in an EXISTS clause, so it is created AFTER that table exists -- see the very end of
-- this file ("time_off_announcements: admin or targeted read").

-- Write (insert/update, including the active toggle): Time Off Admin only. No delete policy at
-- all -- deliberate, same reversibility posture as every other table in this schema; `active`
-- is the only off-switch.
drop policy if exists "time_off_announcements: admin write" on public.time_off_announcements;
create policy "time_off_announcements: admin write" on public.time_off_announcements for insert
  with check ( public.is_time_off_admin() );
drop policy if exists "time_off_announcements: admin update" on public.time_off_announcements;
create policy "time_off_announcements: admin update" on public.time_off_announcements for update
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

comment on table public.time_off_announcements is
  'Admin-authored, individual/group/bulk-targeted Time Off announcement (owner ask, 2026-12-12). See src/lib/supabase.js''s createTimeOffAnnouncement/loadTimeOffAnnouncements and src/engine/time-off-announcements.js''s resolveAnnouncementAudience. NOT the same feature as app_announcements (schema-app-announcements-2026-12-10.sql) -- see this file''s own header.';

-- ============================================================================================
-- time_off_announcement_reads -- per-target delivery + acknowledgment tracking. This is what
-- makes "forced until acknowledged" actually enforceable: an announcement is still PENDING for a
-- person iff a row exists for them with acknowledged_at null. One row is written per resolved
-- target at send time (never lazily created on first login) -- so "how many people were this sent
-- to, and how many have seen it" is answerable from this table alone at any time, not just at the
-- moment someone happens to log in.
-- ============================================================================================

create table if not exists public.time_off_announcement_reads (
  id              uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.time_off_announcements(id) on delete cascade,
  person_id       uuid not null references public.profiles(id) on delete cascade,
  delivered_at    timestamptz not null default now(),
  acknowledged_at timestamptz,
  unique (announcement_id, person_id)
);
-- The forced-login-gate's own query shape: "every row for ME that is still pending" -- partial
-- index on exactly that predicate, since this is read on every single login, for every user, not
-- just an admin-side report.
create index if not exists time_off_announcement_reads_pending_idx
  on public.time_off_announcement_reads(person_id) where acknowledged_at is null;
create index if not exists time_off_announcement_reads_announcement_idx
  on public.time_off_announcement_reads(announcement_id);
alter table public.time_off_announcement_reads enable row level security;

-- Read: the targeted person their own row, or a Time Off Admin (delivery/ack reporting).
drop policy if exists "time_off_announcement_reads: self or admin read" on public.time_off_announcement_reads;
create policy "time_off_announcement_reads: self or admin read" on public.time_off_announcement_reads for select
  using ( person_id = auth.uid() or public.is_time_off_admin() );

-- Insert: Time Off Admin only (the send flow writes one row per resolved target; a person never
-- creates their own "pending" row -- that would let someone dodge delivery bookkeeping).
drop policy if exists "time_off_announcement_reads: admin insert" on public.time_off_announcement_reads;
create policy "time_off_announcement_reads: admin insert" on public.time_off_announcement_reads for insert
  with check ( public.is_time_off_admin() );

-- Update: the targeted person may acknowledge their OWN row; a Time Off Admin may also update
-- (e.g. a support-driven manual clear). The guard trigger below is what actually prevents a
-- person from un-acknowledging their own row or reassigning it to someone else -- RLS alone can't
-- express "acknowledged_at may only move from null to now(), never backward."
drop policy if exists "time_off_announcement_reads: self ack or admin" on public.time_off_announcement_reads;
create policy "time_off_announcement_reads: self ack or admin" on public.time_off_announcement_reads for update
  using ( person_id = auth.uid() or public.is_time_off_admin() )
  with check ( person_id = auth.uid() or public.is_time_off_admin() );

create or replace function public.guard_time_off_announcement_ack()
returns trigger
language plpgsql
as $$
begin
  if NEW.announcement_id is distinct from OLD.announcement_id then
    raise exception 'time_off_announcement_reads.announcement_id is immutable';
  end if;
  if NEW.person_id is distinct from OLD.person_id then
    raise exception 'time_off_announcement_reads.person_id is immutable';
  end if;
  -- Once acknowledged, never un-acknowledged -- the forced splash's whole guarantee ("every
  -- targeted person sees it, at least once, before the app becomes usable") depends on this
  -- being a one-way latch, not a toggle. The non-admin update path (self-ack) can set it from
  -- null to now(); nobody, including an admin, may clear it back to null through this policy.
  if OLD.acknowledged_at is not null and NEW.acknowledged_at is null then
    raise exception 'time_off_announcement_reads.acknowledged_at cannot be cleared once set';
  end if;
  return NEW;
end;
$$;
drop trigger if exists time_off_announcement_reads_ack_guard on public.time_off_announcement_reads;
create trigger time_off_announcement_reads_ack_guard
  before update on public.time_off_announcement_reads
  for each row execute function public.guard_time_off_announcement_ack();

comment on table public.time_off_announcement_reads is
  'Per-target delivery + acknowledgment row for a time_off_announcements send (owner ask, 2026-12-12). A row with acknowledged_at null is PENDING -- the forced-login-splash gate in src/app/App.js blocks the app for that person until every pending row for them is acknowledged. See src/lib/supabase.js''s loadPendingTimeOffAnnouncements/acknowledgeTimeOffAnnouncement.';

-- Read on time_off_announcements, deferred to here because it references the table just above:
-- a Time Off Admin (authoring list, every row), or anyone who has an actual
-- time_off_announcement_reads row for it (a real target, whether or not they've acknowledged yet
-- -- they need to read title/body to RENDER the forced splash, which is the whole point).
drop policy if exists "time_off_announcements: admin or targeted read" on public.time_off_announcements;
create policy "time_off_announcements: admin or targeted read" on public.time_off_announcements for select
  using (
    public.is_time_off_admin()
    or exists (select 1 from public.time_off_announcement_reads r
               where r.announcement_id = time_off_announcements.id and r.person_id = auth.uid())
  );
