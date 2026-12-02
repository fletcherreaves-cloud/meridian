-- ═══════════════════════════════════════════════════════════════════════════════
-- PULL SCHEDULE CONFIG (owner request, 2026-12-02)
--
-- "Can we build a panel or something in settings that would allow me (and scope it's rbac at
-- admin or higher) where we can dynamically change the pull frequency of any and all data,
-- including the ability to pause any streams as you have done in Data Manager currently?"
--
-- Measured before building this (see memory/project-pull-frequency-control-2026-12-02.md):
-- Data Manager's existing "⏸ PAUSED" badge is read-only -- it reflects stream-freshness.js's
-- hardcoded STREAMS[].paused flags, with no write path anywhere. And GitHub Actions has no
-- "read my own cron from a database" capability -- a workflow's `schedule:` trigger is baked
-- into its YAML at deploy time, full stop. So "live, no deploy" cadence/pause control can only
-- work the way this repo's own org_config-driven self-gating scripts already do (eom-digest-
-- send.mjs, weekly-cycle-digest-send.mjs, spot-check-ruler-digest.mjs): the workflow's cron
-- stays a fixed, frequent "heartbeat", and the script itself reads this table and no-ops if a
-- pause is set or the desired cadence says it isn't due yet. This table is that config, read by
-- scripts/lib/pull-schedule-config.mjs's loadPullScheduleConfig()/isDueToRun() (shared between
-- the browser Settings panel and every pull script wired to check it) and written only through
-- the Settings → 🔄 Data Pulls panel (src/views/management.js).
--
-- One row per stream key (the same `key` stream-freshness.js's STREAMS and scripts/lib/
-- scheduled-pull-registry.mjs's PULL_REGISTRY already use) -- not a single JSON blob, same
-- "real per-row table over an org_config blob" call the weekly_count_day_overrides table
-- (schema-weekly-count-day.sql) already made for the same reason: this is per-stream data,
-- queryable/joinable like any other per-stream override.
--
-- ⚠️ Run this once in the Supabase SQL editor (idempotent) -- this session has no DDL execution
-- path (no DATABASE_URL/direct Postgres connection, no exec_sql-style RPC), same situation
-- every other supabase/schema-*.sql file in this repo is already in.
-- ═══════════════════════════════════════════════════════════════════════════════

create table if not exists public.pull_schedule_config (
  key              text        primary key,       -- same key as STREAMS/PULL_REGISTRY, e.g. 'lifelenzDar'
  cadence_minutes  int,                            -- desired cadence in minutes; null = use the stream's own coded default
  paused           boolean     not null default false,
  paused_reason    text,                           -- free text, shown in the panel when paused=true
  tenant_id        uuid        not null default '00000000-0000-0000-0000-000000000001',
  updated_at       timestamptz default now(),
  updated_by       uuid references public.profiles(id)
);

alter table public.pull_schedule_config enable row level security;

-- Tenant-scoped read for anyone authenticated (the Settings panel needs to show current state
-- to anyone who can open Settings, even though only admin/owner can open the Data Pulls tab at
-- all -- the app-side gate is belt; this is suspenders) -- and because every pull script reads
-- this as the service role anyway, which bypasses RLS regardless.
drop policy if exists "pull_schedule_config: tenant read" on public.pull_schedule_config;
create policy "pull_schedule_config: tenant read" on public.pull_schedule_config
  for select to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Write restricted to admin/owner at the RLS layer too, not just the app-side tab gate --
-- misconfiguring a live pull's cadence or pause state is a real operational control, same
-- admin/owner-write pattern equipment_catalog_settings already uses via get_my_role().
drop policy if exists "pull_schedule_config: admin write" on public.pull_schedule_config;
create policy "pull_schedule_config: admin write" on public.pull_schedule_config
  for all to authenticated
  using (get_my_role() in ('admin', 'owner'))
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

comment on table public.pull_schedule_config is
  'Per-stream pause + desired-cadence override for automated data pulls (2026-12-02). A null cadence_minutes means "use the stream''s own coded default cadence". Read by scripts/lib/pull-schedule-config.mjs (service role, every wired pull script) and the Settings → Data Pulls panel; written only through that panel, admin/owner only.';
