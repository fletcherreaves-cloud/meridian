-- ── profiles: hire_date / job_title_code / job_title_started_at (owner ask, 2026-12-07) ─────────
-- "From roster, start dates. Job title start dates. Keep track of that in the profiles." Root
-- reason this matters: lifelenz_employee_roster (the only place hire_date/job_title_code have
-- ever lived) is RLS-gated to Owner/Admin/DO only (schema-lifelenz-employee-roster.sql, a
-- wage-adjacent table) -- a Time Off Admin who isn't one of those three roles reads ZERO rows of
-- it (memory/finding-time-off-auto-grants-2026-12-06.md's own measurement), so the auto-grant
-- engine degrades to "no suggestion" for them even though the person's job title and hire date
-- are perfectly well-known facts. profiles has no such gate -- every admin screen already reads
-- it broadly for buildEligibleRoster(). Denormalizing these three fields HERE is the fix; it is
-- not a workaround for lifelenz_employee_roster's wage gate, which stays exactly as restrictive
-- as it is today (this adds a second, independent copy of three narrow fields, not a new hole in
-- the wage table's own RLS).
--
-- job_title_started_at is new: the real 2027 Manager Benefit Guide text says eligibility is
-- granted "the following year of hire OR PROMOTION date" (src/engine/time-off-grants.js's own
-- header), but until this the engine only ever had hire_date to anchor on. It is populated by
-- scripts/lifelenz-pull.mjs's backfillProfilesFromRoster()/resolveJobTitleStartDates(): the most
-- recent job-title-change event ever detected for this person (schema-lifelenz-job-title-change-
-- 2026-12-07.sql's new change_type), or hire_date itself when no change has ever been observed.
-- Honest limitation: job-title-change tracking starts the day that ships, so this is NOT a
-- backfilled promotion history for anyone already promoted before then -- it equals hire_date for
-- every such person until their next real title change is detected going forward.
--
-- Written only by the pull script's service-role key (bypasses RLS, same as every other
-- LifeLenz-sourced field already written onto an app table) -- no new authenticated-write policy
-- needed. Read access follows profiles' own existing RLS unchanged (own row, or role='admin').
alter table public.profiles
  add column if not exists hire_date date,
  add column if not exists job_title_code text,
  add column if not exists job_title_started_at date;

comment on column public.profiles.hire_date is
  'Denormalized from lifelenz_employee_roster.hire_date (wage-gated there) by scripts/lifelenz-pull.mjs''s backfillProfilesFromRoster(), so Time Off eligibility logic works for any admin, not just Owner/Admin/DO. Owner ask 2026-12-07.';
comment on column public.profiles.job_title_code is
  'Denormalized from lifelenz_employee_roster.job_title_code, same reasoning as hire_date above.';
comment on column public.profiles.job_title_started_at is
  'The promotion-date signal for src/engine/time-off-grants.js''s eligibilityAnchorDate(): most recent job_title_change ever detected for this person (see schema-lifelenz-job-title-change-2026-12-07.sql), else equal to hire_date. NOT a backfilled promotion history -- change tracking starts 2026-12-07.';
