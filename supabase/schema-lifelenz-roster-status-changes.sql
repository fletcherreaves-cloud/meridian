-- ✅ LIVE -- run against production Supabase 2026-12-06, owner go-ahead. Confirmed directly via
-- the Supabase Management API (not just a clean exit code): `pg_tables` shows the table with
-- `rowsecurity: true`, `pg_policy` shows exactly the 3 policies below ("tenant" permissive, "role"
-- and "loc" restrictive), `information_schema.columns` matches all 11 columns, and a deliberately
-- wrong column name in the same session returned a real `42703`, not a silent empty result (the
-- standing "measure it, don't reason about it" calibration). Row count was 0 at that moment, which
-- is expected -- the daily LifeLenz pull populates it going forward; re-measure before claiming
-- row content. Before this ran, everything that depends on it degraded safely: scripts/lifelenz-
-- pull.mjs logged one warning per run and kept going (pay-rate change detection and the roster
-- upsert were unaffected), and src/lib/supabase.js's loadLifelenzRosterStatusChanges() returned
-- null, which put Admin > Sync Exceptions in its snapshot-only fallback mode
-- (src/engine/time-off.js's detectSyncExceptions()). That fallback path is unchanged and still
-- real -- it now simply isn't the live path anymore.
-- Depends on schema-time-off.sql (already LIVE) for public.is_time_off_admin().
--
-- ── LifeLenz roster status change log (Time Off Sync Exceptions, 2026-12-06) ─────────────────
-- Admin > Sync Exceptions is meant to flag (1) people "new or possibly eligible" in LifeLenz with
-- no Time Off account and (2) people with an account whom LifeLenz now shows inactive. Before this
-- table it could only read ONE current snapshot field (lifelenz_employee_roster.status), which has
-- no history: it cannot say WHEN someone flipped, or whether a person is new since tracking began
-- versus has been on the roster for years. lifelenz_employee_roster.updated_at does not answer that
-- either -- measured live 2026-12-06: the roster pull re-reports anyone with a shift in the last
-- 60 days, so a Terminated person's updated_at keeps refreshing for ~60 days after termination
-- (170 of the 12-05 run's 866 refreshed rows were already non-Active). See
-- src/engine/lifelenz-roster-status.js's header for the full measurement.
--
-- So this is that pull's own append-only diff, written at the SAME read-before-overwrite moment
-- employee_pay_rate_changes (schema-employee-pay-rate-changes.sql, source='lifelenz_roster')
-- already uses for pay_rate -- one prior read feeds both diffs (scripts/lifelenz-pull.mjs's
-- detectAndRecordLifelenzRosterChanges()). Rows:
--   change_type 'status_change' -- prior_status -> new_status (e.g. Active -> Terminated, or a
--                                  rehire Terminated -> Active).
--   change_type 'first_seen'    -- a person_key this store's roster has never held before
--                                  (prior_status null). Never written for a store's very first
--                                  pull (that is a baseline, not an event), and never for a
--                                  person_key that merely churned (synthetic 'name:<x>' <-> real
--                                  employment id) -- matched by normalized name at the same loc.
--
-- Deliberately carries NO pay rate, termination reason, or anything else wage/HR-sensitive: only
-- loc, person_key, name, job title code, and the status strings. That is what lets the read gate
-- below be the Time Off audience (Time Off Admins + admin/owner/do, loc-scoped) rather than
-- lifelenz_employee_roster's wage gate (admin/owner/do only) -- which matters, because a GM-tier
-- Time Off Admin reads ZERO rows of the wage-gated roster today (memory/project-time-off-system.md,
-- "Real constraint found while building this") and so had no LifeLenz signal at all in Sync
-- Exceptions. Name visibility follows CLAUDE.md's standing employee-name rule (role/scope gates,
-- not a stricter separate standard).
create table if not exists public.lifelenz_roster_status_changes (
  id              uuid        not null default gen_random_uuid() primary key,
  tenant_id       uuid        not null default '00000000-0000-0000-0000-000000000001',
  loc             text        not null,               -- 7-char zero-padded NSN, same as lifelenz_employee_roster
  person_key      text        not null,               -- same key space as lifelenz_employee_roster.person_key
  employee_name   text,
  job_title       text,                               -- LifeLenz job title CODE (e.g. '00641'), as on the roster row
  change_type     text        not null check (change_type in ('status_change', 'first_seen')),
  prior_status    text,                               -- null only for change_type 'first_seen'
  new_status      text        not null,
  effective_date  date        not null,               -- the date this run observed the new status
  detected_at     timestamptz not null default now()
);

create index if not exists lifelenz_roster_status_changes_person_idx
  on public.lifelenz_roster_status_changes (loc, person_key, detected_at desc);

alter table public.lifelenz_roster_status_changes enable row level security;

-- Tenant isolation, matching every other operational table.
drop policy if exists "lifelenz_roster_status_changes: tenant" on public.lifelenz_roster_status_changes;
create policy "lifelenz_roster_status_changes: tenant" on public.lifelenz_roster_status_changes
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Audience gate (RESTRICTIVE, ANDed with the tenant policy): Time Off Admins (is_time_off_admin()
-- already includes the admin/owner level-1 bypass) plus 'do', who can already read the full wage-
-- gated roster this log is derived from. Nobody else needs it -- it exists for Sync Exceptions.
drop policy if exists "lifelenz_roster_status_changes: role" on public.lifelenz_roster_status_changes;
create policy "lifelenz_roster_status_changes: role" on public.lifelenz_roster_status_changes
  as restrictive for select to authenticated
  using ( public.is_time_off_admin() or get_my_role() in ('admin', 'owner', 'do') );

-- Per-location restriction -- same my_locs() convention (and the same `in (select unnest(...))`
-- array-membership form, NOT `= any(...)`, per memory/project-time-off-system.md's bug #1) as every
-- other loc-scoped RESTRICTIVE policy; 'admin'/'owner' read my_locs() as NULL (unrestricted).
drop policy if exists "lifelenz_roster_status_changes: loc" on public.lifelenz_roster_status_changes;
create policy "lifelenz_roster_status_changes: loc" on public.lifelenz_roster_status_changes
  as restrictive for select to authenticated
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- Written only by the pull script's service-role key (bypasses RLS, same as every other lifelenz_*
-- mirror table) -- no authenticated-write policy needed or intended. Append-only by convention.

comment on table public.lifelenz_roster_status_changes is
  'Append-only LifeLenz roster status change log (first_seen / status_change), written by scripts/lifelenz-pull.mjs BEFORE its upsert overwrites lifelenz_employee_roster.status -- the same read-before-overwrite moment employee_pay_rate_changes uses for pay_rate. Feeds Time Off Admin > Sync Exceptions. No wage/HR fields; readable by Time Off Admins + admin/owner/do, loc-scoped.';
