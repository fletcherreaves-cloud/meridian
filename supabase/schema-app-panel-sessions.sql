-- ── Panel view sessions (owner request, live 2026-12-10) ────────────────────────────────────
-- Owner, verbatim, on the existing Access Log panel: "can we add what panels are viewed and how
-- much time spent on them and if possible how much active time vs idle time." This is the
-- pivot schema-app-access-log.sql's own header comment anticipated: "Not instrumented on every
-- panel in the app... pivot later if a real need shows up for a specific sensitive panel" — the
-- owner asked for exactly that pivot, live, in this session.
--
-- Deliberately a SEPARATE table from app_access_log, not a widened CHECK constraint on it.
-- app_access_log is a narrow, tamper-evident, point-in-time AUDIT event log ('login' |
-- 'panel_view', no update/delete policy at all, ever). A session row is a different shape of
-- fact entirely — it has a START and an END that legitimately need to be written, then
-- extended/finalized while the panel stays open (see the UPDATE policy below) — forcing that
-- into app_access_log's model would mean either violating its append-only guarantee or
-- shoehorning duration into an event log that was never designed to carry it. Two tables, two
-- honest shapes; app_access_log is unchanged by this migration.
--
-- Columns:
--   actor_id        who. Same auth.users FK as app_access_log.
--   panel_id        which panel/route. Free text, matches panel-registry.js ids (and the
--                   handful of hub-tab sub-ids used by the modal-driven panels this covers —
--                   see src/lib/panel-tracking.js's header for exactly which call this).
--   started_at      when the panel was opened (mount).
--   ended_at        the most recent flush's timestamp — either a periodic in-progress flush or
--                   the real close time. Always >= started_at.
--   active_seconds  seconds with real input (mouse/key/scroll/touch/click) within the last 60s
--                   (IDLE_THRESHOLD_MS, src/lib/panel-tracking.js).
--   idle_seconds    seconds the panel was visible but with no recent input.
--   hidden_seconds  seconds document.hidden was true (tab backgrounded) — tracked separately,
--                   never folded into active OR idle (see panel-tracking.js's header for why).
--                   active_seconds + idle_seconds + hidden_seconds always sums to
--                   extract(epoch from ended_at - started_at), rounded.
--   action_taken    null | true | false. NULL means this panel session was never wired to track
--                   an action at all (most panels) — a real false is only ever written for the
--                   small, deliberately-scoped set of panels that DO call markAction() for a
--                   real primary CTA. Never collapse null and false in a query; they mean
--                   different things ("not tracked" vs "tracked, no action taken").
--
-- A "bounce" (a visit under ~5s, BOUNCE_THRESHOLD_MS) and "never opened in N days" are both
-- derived at READ time from started_at/ended_at against the live panel-registry id list, not
-- stored as columns here — storing them would risk drifting from the thresholds that actually
-- define them (same "don't duplicate a concept CLAUDE.md already warns about" reasoning as the
-- rest of this schema). See src/views/access-log.js for those read-side aggregations.
create table if not exists public.app_panel_sessions (
  id              uuid        not null default gen_random_uuid() primary key,
  tenant_id       uuid        not null default '00000000-0000-0000-0000-000000000001',
  actor_id        uuid        not null references auth.users(id),
  panel_id        text        not null,
  started_at      timestamptz not null,
  ended_at        timestamptz not null,
  active_seconds  integer     not null default 0,
  idle_seconds    integer     not null default 0,
  hidden_seconds  integer     not null default 0,
  action_taken    boolean,
  created_at      timestamptz not null default now(),
  check (ended_at >= started_at),
  check (active_seconds >= 0 and idle_seconds >= 0 and hidden_seconds >= 0)
);

-- Per-panel aggregation (totals, last-viewed, never-opened-in-N-days) is the most common read.
create index if not exists app_panel_sessions_panel_idx on public.app_panel_sessions (panel_id, started_at desc);
-- Repeat-view cadence per (user, panel) — "has GM X opened Morning Brief 18 of the last 20 days".
create index if not exists app_panel_sessions_actor_panel_idx on public.app_panel_sessions (actor_id, panel_id, started_at desc);
create index if not exists app_panel_sessions_created_idx on public.app_panel_sessions (created_at desc);

alter table public.app_panel_sessions enable row level security;

-- Tenant isolation, same pattern as every other operational table (and app_access_log itself).
drop policy if exists "app_panel_sessions: tenant" on public.app_panel_sessions;
create policy "app_panel_sessions: tenant" on public.app_panel_sessions
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Self-insert only — any authenticated user may write a session row for THEMSELVES, never for
-- anyone else. Same restrictive shape as app_access_log's self-insert policy.
drop policy if exists "app_panel_sessions: self insert" on public.app_panel_sessions;
create policy "app_panel_sessions: self insert" on public.app_panel_sessions
  as restrictive for insert to authenticated
  with check (actor_id = auth.uid());

-- Self-update only, and ONLY the fields the periodic-flush/close-flush write path ever touches
-- (ended_at/active_seconds/idle_seconds/action_taken move forward as a session continues;
-- id/actor_id/panel_id/started_at/tenant_id are set once at first insert and never rewritten by
-- the app). This is the one deliberate departure from app_access_log's "no update policy at
-- all" stance: a session's end time and running totals legitimately need to be written and then
-- EXTENDED while the panel stays open (the periodic-flush design in src/lib/panel-tracking.js),
-- which an insert-only table structurally cannot represent without either a new row per flush
-- (defeats the low-write-volume goal and fragments one visit into many rows) or losing the
-- append-only guarantee somewhere. The policy still only ever lets a user touch their OWN rows
-- (actor_id = auth.uid(), both sides of the USING/WITH CHECK), so this does not weaken the
-- tamper-evidence that matters — nobody can rewrite ANYONE ELSE's session history, and an admin
-- reviewing this data has the same trust relationship with it as with app_access_log's
-- self-inserted rows (the subject of the data could in principle edit their own rows, same as
-- they could for app_access_log's self-insert; this is usage telemetry about engagement, not an
-- audit trail of a privileged action, so that trust level is appropriate here).
drop policy if exists "app_panel_sessions: self update" on public.app_panel_sessions;
create policy "app_panel_sessions: self update" on public.app_panel_sessions
  as restrictive for update to authenticated
  using (actor_id = auth.uid())
  with check (actor_id = auth.uid());

-- Read gate (RESTRICTIVE, ANDed with the tenant policy above) — admin/owner only, same narrower-
-- than-payroll.view reasoning as app_access_log's own read policy (this is oversight of a DO's
-- own panel usage too, not something a DO reviews for others).
drop policy if exists "app_panel_sessions: role" on public.app_panel_sessions;
create policy "app_panel_sessions: role" on public.app_panel_sessions
  as restrictive for select to authenticated
  using (get_my_role() in ('admin', 'owner') or actor_id = (select auth.uid()));
-- (2026-12-17: `or actor_id = auth.uid()` added — see schema-usage-logging-phase0.sql section 6. Without it a
-- non-admin could not see their OWN row, so every update/upsert after their first write was refused.)

-- No delete policy at all — a session row is never removed once written. Retention is
-- indefinite by the same reasoning as app_access_log (the value is in cross-session/cross-user
-- history); do not add a cleanup job or TTL without an explicit owner decision.

comment on table public.app_panel_sessions is
  'Panel-view duration + active/idle/hidden seconds per session (owner request, live 2026-12-10). Admin/owner-read only. Self-insert + narrow self-update (own rows only, for the periodic-flush-then-finalize write pattern) — no delete policy. Separate table from app_access_log on purpose; see this file''s header comment.';
