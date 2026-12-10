-- ── Admin-authored bulletin announcements ───────────────────────────────────────────────────────
-- Owner ask, prompted by a real LifeLenz outage (queued 2026-11-01, built here 2026-12-10):
-- "I will need a way to send out mass communication via a splash screen or popup for future use
-- for when similar things happen and i discover them so i can let the users know it in progress
-- of being updated or fixed. Kind of like a bulletin alert or form." Reference point: LifeLenz's
-- own MFA notice bar -- a dismissible bar, pinned top, with a close button.
--
-- Confirmed by grep (memory/project-backlog.md's 2026-11-01 queue note, re-confirmed here): every
-- banner this app has ever shown (DataErrorBanner/ViewAsBanner/UpdateAvailableBanner in shell.js,
-- DataPolicyBanner in App.js, SessionBanner in features/session.js) is client-side and hardcoded
-- -- fixed copy baked into the component, triggered by local session/data-load state. None of them
-- is admin-AUTHORED or server-driven; there was no way to push new text to users without a code
-- deploy. This table is that mechanism.
--
-- ⚠️ That 2026-11-01 backlog note proposed storing this in a shared `org_config` key instead of a
-- new table ("same admin-write/authenticated-read RLS tier custom_location_groups/
-- eom_digest_config already use -- no new table needed"). Deliberately NOT followed here: this
-- dispatch's own brief asks for a per-user DISMISSAL keyed by an individual announcement id, and
-- for more than one announcement to be live at once (e.g. a critical outage notice and a routine
-- heads-up together) -- both need a stable row identity per message. A single org_config JSON
-- blob can only ever hold one "current" announcement and has no natural per-row id for the
-- client's dismissal-tracking to key off; a real table with one row per announcement (uuid pk)
-- is the direct fit and still costs nothing extra -- same tenant_id + RLS shape every other table
-- in this file already uses.
--
-- Shape: `message`/`severity` are the content; `target_roles`/`target_locs` are OPTIONAL scope
-- narrowing (NULL = every user / every store, same "NULL = broadcast" convention
-- schema-app-notifications.sql's `target_roles` already established for push delivery -- reused
-- here for READ-time filtering instead of push targeting, but the same meaning); `active` is the
-- admin's own on/off switch (turning it off hides it everywhere immediately, no expiry needed for
-- "I fixed it, never mind"); `starts_at`/`expires_at` are an optional pre-scheduled window so a
-- stale "fixing X" notice doesn't outlive the fix if someone forgets to turn it off. Client-side
-- dismissal is per (user device, announcement id) via localStorage -- see src/lib/announcements.js
-- -- so there is deliberately no dismissed-by-user table here; a NEW announcement always reaches
-- everyone regardless of who dismissed an OLD one, which is the whole point of keying by id.

create table if not exists public.app_announcements (
  id               uuid        not null default gen_random_uuid() primary key,
  tenant_id        uuid        not null default '00000000-0000-0000-0000-000000000001',
  message          text        not null,
  severity         text        not null default 'info',   -- 'info' | 'warn' | 'critical'
  target_roles     text[],                                  -- NULL = every role; else profiles.role must be in this list
  target_locs      text[],                                  -- NULL = every store; else unpadded loc must be in this list (matched against the viewer's accessible_locs, client-side)
  active           boolean     not null default true,       -- admin on/off switch, independent of the expiry window
  starts_at        timestamptz not null default now(),
  expires_at       timestamptz,                             -- NULL = no expiry
  created_by       uuid,                                     -- auth.uid() of the admin/owner who authored it, resolved client-side (same denormalization precedent as runtime_error_reports.last_user_id)
  created_by_email text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint app_announcements_severity_chk check (severity in ('info', 'warn', 'critical'))
);

-- The banner's own read is "active rows whose window covers now", so active+expiry lead the index.
create index if not exists app_announcements_active_idx on public.app_announcements (tenant_id, active, expires_at);
create index if not exists app_announcements_created_idx on public.app_announcements (created_at desc);

alter table public.app_announcements enable row level security;

-- Everyone (any authenticated role) reads every announcement for their tenant -- the admin UI's
-- own severity/active/expiry filtering happens client-side (loadAllAnnouncements vs.
-- loadActiveAnnouncements in src/lib/supabase.js), same shape equipment_catalog_settings already
-- uses for its own public-read/admin-write split.
drop policy if exists "app_announcements: tenant read" on public.app_announcements;
create policy "app_announcements: tenant read" on public.app_announcements
  for select to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Admin/owner only can author/edit/deactivate/delete -- matches equipment_catalog_settings'
-- "admin write" policy exactly (get_my_role() in ('admin','owner'), with check pinning tenant_id
-- so a write can never land outside this tenant).
drop policy if exists "app_announcements: admin write" on public.app_announcements;
create policy "app_announcements: admin write" on public.app_announcements
  for all to authenticated
  using (get_my_role() in ('admin', 'owner'))
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

comment on table public.app_announcements is
  'Admin-authored bulletin-style banners (owner ask 2026-12-10, prompted by a real LifeLenz outage) -- a dismissible top bar any admin/owner can push to all or scoped users without a code deploy, same visual family as DataErrorBanner/ViewAsBanner/UpdateAvailableBanner (src/app/shell.js). Authored from the Admin panel''s Announcements tab (src/views/admin.js); rendered by AnnouncementBanner (src/app/shell.js) via useActiveAnnouncements (src/lib/announcements.js).';
comment on column public.app_announcements.target_roles is
  'NULL = every role sees it. Non-null = only profiles.role values in this array see it, checked client-side against the signed-in user''s own role (same convention app_notifications.target_roles already established for push targeting, reused here for read-time scope instead).';
comment on column public.app_announcements.target_locs is
  'NULL = every store. Non-null = only a user whose accessible_locs (profiles.accessible_locs, NULL = unrestricted) intersects this array sees it -- checked client-side, same unpadLoc-normalized comparison every other loc-matching call site in this app uses.';
comment on column public.app_announcements.active is
  'The admin''s own on/off switch. Turning an announcement off hides it everywhere immediately, independent of starts_at/expires_at -- the fast path for "I fixed it, never mind," no expiry edit needed.';
