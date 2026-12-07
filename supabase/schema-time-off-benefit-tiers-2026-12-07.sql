-- ── time_off_benefit_tiers (owner ask, 2026-12-07) ──────────────────────────────────────────────
-- "let's add ability to manage and create or edit and remove categories" -- the Settings >
-- Grant & Carryover "Per-title benefit guide" table was, until now, a hardcoded JS constant
-- (src/engine/time-off-grants.js's GRANT_TABLE_BY_JOB_CODE) -- real and already wired into
-- "Apply Auto Grants", but un-editable from the app. This table makes it admin-manageable while
-- GRANT_TABLE_BY_JOB_CODE stays in place as the documented, measured starting point AND the
-- fail-soft fallback for an environment where this table hasn't been seeded yet (a fresh/offline
-- client, or this migration not yet run) -- see jobCodeTableFromTiers' own header in
-- time-off-grants.js for exactly how the two sources compose.
--
-- One row = one category/tier (what the UI calls a "category"): a label, the job-title codes
-- (JTC) it covers, a vacation schedule (a list of {afterYears, weeks} steps -- most tiers have
-- one step, the Salaried Assistant Manager tier has two: 1wk/1yr then 2wk/5yr), and a flat
-- PTO-days/year number. Same shape grantTableSummary()'s grouping already produces, just stored
-- instead of derived.
create table if not exists public.time_off_benefit_tiers (
  id                 uuid primary key default gen_random_uuid(),
  label              text not null,
  job_title_codes    text[] not null default '{}',
  -- [{"afterYears": 1, "weeks": 1}, ...] -- see scheduleTextOf() in time-off-grants.js for the
  -- human-readable rendering every call site (hardcoded or DB-backed) shares.
  vacation_schedule  jsonb not null default '[]',
  pto_days_per_year  numeric not null default 0,
  created_at         timestamptz default now(),
  updated_at         timestamptz default now()
);
alter table public.time_off_benefit_tiers enable row level security;

-- Public read, same as time_off_policies/time_off_blackout_dates above -- this is policy
-- information every viewer's Settings/Reports screens may need to resolve a grant, not a
-- secret. Only WRITE is restricted.
drop policy if exists "time_off_benefit_tiers: public read" on public.time_off_benefit_tiers;
create policy "time_off_benefit_tiers: public read" on public.time_off_benefit_tiers for select using (true);

drop policy if exists "time_off_benefit_tiers: admin write" on public.time_off_benefit_tiers;
create policy "time_off_benefit_tiers: admin write" on public.time_off_benefit_tiers for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

-- Seed from the exact, already-measured GRANT_TABLE_BY_JOB_CODE grouping (time-off-grants.js) --
-- the 4 real tiers from the 2027 Manager Benefit Guide, grouped exactly as grantTableSummary()
-- already groups the hardcoded constant for display. `on conflict do nothing` keyed by label
-- keeps this idempotent if the migration is ever re-run.
insert into public.time_off_benefit_tiers (label, job_title_codes, vacation_schedule, pto_days_per_year)
select * from (values
  ('Certified Shift Manager', array['00647'], '[{"afterYears":1,"weeks":1}]'::jsonb, 2),
  ('Hourly Assistant/Dept Manager', array['10001','10002'], '[{"afterYears":1,"weeks":1}]'::jsonb, 3),
  ('Salaried Assistant Manager (FT/Open Availability)', array['00845','00846','00847'],
    '[{"afterYears":1,"weeks":1},{"afterYears":5,"weeks":2}]'::jsonb, 3),
  ('GM / Area Supervisor (Dept 30)', array['00045','00541','00641'], '[{"afterYears":1,"weeks":2}]'::jsonb, 5)
) as seed(label, job_title_codes, vacation_schedule, pto_days_per_year)
where not exists (select 1 from public.time_off_benefit_tiers t where t.label = seed.label);
