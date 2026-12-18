-- ── Usage logging, Phase 0 (owner green-light 2026-12-17) ────────────────────────────────────
-- Additive only. RLS on both tables is UNCHANGED (tenant permissive + restrictive self-insert /
-- self-update + restrictive admin/owner-only read); every new column rides those same policies.
-- No PII beyond what these tables already hold: device_id is a random per-browser id, never
-- derived from hardware, IP or location.

-- 1) app_panel_sessions: tags + crash signal ------------------------------------------------
alter table public.app_panel_sessions
  add column if not exists role            text,
  add column if not exists view_as_role    text,
  add column if not exists is_dev_or_test  boolean not null default false,
  add column if not exists scope_level     text,
  add column if not exists store_count     integer,
  add column if not exists device_class    text,
  add column if not exists build_id        text,
  add column if not exists device_id       text,
  add column if not exists heap_peak_mb    integer,
  add column if not exists ended_cleanly   boolean,
  add column if not exists last_seen       timestamptz,
  add column if not exists last_state      text;

alter table public.app_panel_sessions drop constraint if exists app_panel_sessions_scope_level_check;
alter table public.app_panel_sessions add constraint app_panel_sessions_scope_level_check
  check (scope_level is null or scope_level in ('store','patch','district'));
alter table public.app_panel_sessions drop constraint if exists app_panel_sessions_device_class_check;
alter table public.app_panel_sessions add constraint app_panel_sessions_device_class_check
  check (device_class is null or device_class in ('phone','tablet','desktop'));
alter table public.app_panel_sessions drop constraint if exists app_panel_sessions_last_state_check;
alter table public.app_panel_sessions add constraint app_panel_sessions_last_state_check
  check (last_state is null or last_state in ('visible','hidden','ended'));

-- Crash-query support: "latest session per device".
create index if not exists app_panel_sessions_device_idx
  on public.app_panel_sessions (device_id, started_at) where device_id is not null;

-- 2) profiles.is_test: marks the demo/test logins (Maria Chen GM, Priya Nandy OM) ------------
alter table public.profiles add column if not exists is_test boolean not null default false;
update public.profiles set is_test = true where name in ('Maria Chen','Priya Nandy');

-- 3) Backfill: every row recorded before this migration came from the developer account
--    (measured 2026-12-17: 360/360), so mark pre-existing rows as developer/test.
update public.app_panel_sessions s set is_dev_or_test = true
  where exists (select 1 from public.profiles p where p.id = s.actor_id and (p.is_developer or p.is_test));

-- 4) app_access_log: app_open event + same tags ---------------------------------------------
alter table public.app_access_log
  add column if not exists role            text,
  add column if not exists view_as_role    text,
  add column if not exists is_dev_or_test  boolean not null default false,
  add column if not exists build_id        text,
  add column if not exists device_class    text,
  add column if not exists business_date   date;

alter table public.app_access_log drop constraint if exists app_access_log_event_type_check;
alter table public.app_access_log add constraint app_access_log_event_type_check
  check (event_type in ('login', 'panel_view', 'app_open'));

-- One app_open per person per business day (4am-4am, computed client-side with businessDate()).
create unique index if not exists app_access_log_app_open_once_idx
  on public.app_access_log (actor_id, business_date) where event_type = 'app_open';

update public.app_access_log l set is_dev_or_test = true
  where exists (select 1 from public.profiles p where p.id = l.actor_id and (p.is_developer or p.is_test));

-- 5) Probable crashes ------------------------------------------------------------------------
-- A session that never ended cleanly, whose last contact was while VISIBLE (a tab backgrounded
-- and then killed by the OS reads last_state='hidden' and is NOT a probable crash), and whose
-- device opened another session within 5 minutes. security_invoker => the caller's RLS applies
-- (admin/owner only), so this view cannot widen access.
create or replace view public.app_probable_crashes with (security_invoker = true) as
select s.id, s.actor_id, s.role, s.view_as_role, s.is_dev_or_test, s.panel_id, s.device_class,
       s.device_id, s.build_id, s.started_at, s.last_seen, s.heap_peak_mb,
       n.started_at as next_session_started_at,
       round(extract(epoch from (n.started_at - s.last_seen)))::int as gap_seconds
from public.app_panel_sessions s
join lateral (
  select x.started_at from public.app_panel_sessions x
  where x.device_id = s.device_id and x.id <> s.id and x.started_at > s.last_seen
  order by x.started_at limit 1
) n on true
where s.device_id is not null
  and s.last_seen is not null
  and coalesce(s.ended_cleanly, false) = false
  and s.last_state = 'visible'
  and n.started_at - s.last_seen <= interval '5 minutes';

comment on view public.app_probable_crashes is
  'Probable page crashes (usage logging Phase 0, 2026-12-17): no clean end, last seen visible, same device opened a new session within 5 min. Filter is_dev_or_test for real-user crashes.';

-- 6) Own-row visibility on app_panel_sessions ------------------------------------------------
-- MEASURED 2026-12-17 with a throwaway GM login through real RLS: the admin/owner-only restrictive
-- SELECT policy also hid a user's OWN rows from themselves, and Postgres needs SELECT visibility for
-- UPDATE / INSERT..ON CONFLICT DO UPDATE. Result: a non-admin's first write landed, and every later
-- heartbeat / final write (the upsert path) was refused with 42501 — invisible until now because
-- every existing row was an admin's. A user may now read ONLY their own rows; reading anyone
-- else's is still admin/owner only. (app_access_log is insert-only, so its policy is unchanged.)
drop policy if exists "app_panel_sessions: role" on public.app_panel_sessions;
create policy "app_panel_sessions: role" on public.app_panel_sessions
  as restrictive for select to authenticated
  using (get_my_role() in ('admin', 'owner') or actor_id = (select auth.uid()));
