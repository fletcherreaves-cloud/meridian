-- LifeLenz job-title code -> name lookup table (owner ask, 2026-12-12).
--
-- Static reference data (job_title_code -> official title), same category as
-- LIFELENZ_BUSINESS_ROLES/LIFELENZ_JOB_TITLES in src/engine/lifelenz-shift-jobs.js -- those stay
-- hardcoded JS (per that file's own header: "static config, rarely changes"). This table exists
-- so a raw SQL query against lifelenz_employee_roster (or any future script/Edge Function) can
-- join to a real title without duplicating the JS map, and so the list lives somewhere besides
-- one JS constant. The JS constant (JOB_TITLE_CODE_NAMES) is the one the app actually reads at
-- runtime -- this table is NOT wired into any query path yet, same posture as qsrsoft_kb: a
-- reference lookup, not a live dependency.
--
-- Seeded from the owner's own LifeLenz code table, 2026-12-12 -- not derived or guessed. `tier`
-- only set for the codes whose own name unambiguously says GM/SM/DM; every other real code
-- (crew, maintenance, admin, intern, etc.) stays tier = null ("Unclassified"), matching
-- lifelenz-shift-jobs.js's own "never guessed into a named tier" rule. '00644' (STORE MGR
-- TRAINEE-F) is deliberately left tier = null -- "Store Mgr" vs "Shift Manager Trainee" (00739,
-- tier='sm') is a real distinction this data alone doesn't resolve, and it is not even present in
-- live lifelenz_employee_roster data as of this writing.
create table if not exists public.lifelenz_job_titles (
  code  text primary key,
  title text not null,
  tier  text check (tier is null or tier in ('gm','sm','dm'))
);

alter table public.lifelenz_job_titles enable row level security;

drop policy if exists "lifelenz_job_titles: public read" on public.lifelenz_job_titles;
create policy "lifelenz_job_titles: public read" on public.lifelenz_job_titles
  for select using (true);
-- No public write policy -- only service-role (which bypasses RLS) ever writes this table.

insert into public.lifelenz_job_titles (code, title, tier) values
  ('00045', 'General Manager w/ Mgr Punches', 'gm'),
  ('00541', 'General Manager w/ Crew Punches', 'gm'),
  ('00641', 'General Manager', 'gm'),
  ('00644', 'Store Mgr Trainee-F', null),
  ('00646', 'Floor Supervisor', null),
  ('00647', 'Cert. Swing Mgr.', 'sm'),
  ('00648', 'Crew Trainer', null),
  ('00650', 'Crew Person', null),
  ('00653', 'Manager OJE', null),
  ('00669', 'Security Guard', null),
  ('00670', 'Backup Maintenance Person', null),
  ('00671', 'Primary Main. Person', null),
  ('00679', 'Intern-F', null),
  ('00681', 'Administrative Assistant', null),
  ('00739', 'Shift Manager Trainee', 'sm'),
  ('00800', 'Dedicated OTP Pro (Hourly)', null),
  ('00801', 'Dedicated OTP Pro (Salary)', null),
  ('00845', 'Department Manager I', 'dm'),
  ('00846', 'Department Manager II', 'dm'),
  ('00847', 'Department Manager III', 'dm'),
  ('02103', 'Area Manager - Grill (CA)', null),
  ('02106', 'Guam Inventory Employee', null),
  ('02152', 'Intern - So Cal Region', null),
  ('02168', 'Profit Ctr Admin Assist', null),
  ('02176', 'LSM Coordinator', null),
  ('02647', 'Intern GSW', null),
  ('10001', 'Dept Mgr I w/ Crew Punches', 'dm'),
  ('10002', 'Dept Mgr II w/ Crew Punches', 'dm'),
  ('20107', 'Dept Mgr III w/ Crew Punches', 'dm'),
  ('30026', 'Intern-F', null)
on conflict (code) do update set title = excluded.title, tier = excluded.tier;
