-- ── supabase_health_checks — real Supabase-reachability heartbeat ──────────────────────────────
-- Built from the 2026-12-11 spend-cap-throttle incident (memory/finding-supabase-spend-cap-
-- outage-and-resilience-2026-12-11.md). src/engine/stream-freshness.js's STREAMS already answer
-- "is the DATA current" per feed; nothing anywhere answered "is Supabase itself reachable for a
-- real query, right now" — the owner's own usage dashboard was the only thing that eventually
-- explained the day's hangs/522s, found by hand during an unrelated investigation. This table is
-- the durable record a scheduled check (scripts/supabase-health-check.mjs,
-- .github/workflows/supabase-health-check.yml) writes to, and the app reads back
-- (loadSupabaseHealthStatus(), src/lib/supabase.js) to surface in the Stream Health panel.
--
-- Deliberately a SINGLETON heartbeat, not a growing log: `id` is a fixed literal ('latest'),
-- and every run upserts the same row rather than inserting a new one. The check already runs
-- every 30 minutes forever; a log table would grow without bound for no benefit this table's
-- one real consumer (a status line showing "reachable as of N minutes ago") actually needs.
-- Same "one row, one column, cheap forever" shape as stream-freshness.js's own onHand/variance/
-- securityEvents freshness probes (src/lib/supabase.js's loadQsrOnHandFreshness et al.).
--
-- Reads are tenant-scoped like every ordinary (non-PII) QSRSoft data table — there is no
-- store/role dimension to this data at all, so no further RLS gate is warranted. Writes are
-- service-role only (the GitHub Actions check), same "no insert/update/delete policy for any
-- role" pattern schema-qsr-security-events.sql already uses for its own backend-only table.

create table if not exists public.supabase_health_checks (
  id          text        not null primary key,              -- fixed 'latest' — singleton row, see header
  tenant_id   uuid        not null default '00000000-0000-0000-0000-000000000001',
  status      text        not null,                            -- 'healthy' | 'degraded' | 'unreachable'
  latency_ms  integer,                                          -- null only when the probe never got a client at all
  probe_table text        not null,                              -- which table the probe actually queried (org_config today) — so a future change in probe target is self-documenting, not a silent mismatch against this comment
  error       text,                                              -- null on success; the classified failure reason otherwise (timeout text, or the real Postgres/PostgREST error message)
  checked_at  timestamptz not null default now(),
  constraint supabase_health_checks_status_chk check (status in ('healthy', 'degraded', 'unreachable'))
);

alter table public.supabase_health_checks enable row level security;

drop policy if exists "supabase_health_checks: tenant read" on public.supabase_health_checks;
create policy "supabase_health_checks: tenant read" on public.supabase_health_checks
  for select to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);
-- No insert/update/delete policy for any authenticated role — writes come only from the
-- scheduled check's service-role key, which bypasses RLS regardless (same pattern
-- qsr_security_events uses for its own backend-only writes).

comment on table public.supabase_health_checks is
  'Singleton heartbeat row (id=''latest'') written every ~30 min by scripts/supabase-health-check.mjs: a real, bounded-timeout query against org_config, classified healthy/degraded/unreachable. Answers "is Supabase itself reachable right now" — a question distinct from, and never pooled with, src/engine/stream-freshness.js''s per-stream data-freshness checks. See memory/finding-supabase-spend-cap-outage-and-resilience-2026-12-11.md for the incident this was built to catch next time.';
comment on column public.supabase_health_checks.checked_at is
  'When this row was last written. If this is itself stale (far older than the ~30 min check cadence), the checker stopped running or could not write its result (e.g. during a real outage, the same upsert this table depends on can itself hang/fail) — treat a stale checked_at as its own warning sign, not just the stored status field.';
