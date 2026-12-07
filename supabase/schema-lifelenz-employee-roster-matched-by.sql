-- DRAFT -- NOT YET RUN (written 2026-12-07, Task 1: job-code-assisted identity matching)
-- ── matched_by: distinguishes a job-code-assisted identity match from a clean exact-name match ──
-- scripts/lifelenz-pull.mjs's resolveRosterPersonKeys() exact-matches a roster CSV row to a real
-- LifeLenz employment id by (loc, normalized name) against lifelenz_shift_assignments' own
-- employee_name. A name that fails that match most commonly means a married/maiden-name change
-- between what the shift system has on file and what the roster CSV now reports -- not a new
-- person -- and until this dispatch the ONLY thing that function could do about it was fall back
-- to a synthetic 'name:<normalized>' key, which silently forks a second identity for someone
-- Meridian already has real history for.
--
-- Task 1 adds a SECOND signal before giving up: does exactly one real employment id at this store
-- share this row's job_title_code (hire_date cross-checked when both sides have one)? If so, the
-- row resolves to that real id instead of a synthetic key -- but it must never be indistinguishable
-- from an actually-confirmed name match, so it is flagged here. NULL (the default, and the value
-- for every row resolved today) = clean exact-name match, unchanged from before this dispatch.
-- 'job_code' = resolved by job title + store, not by name -- the Sync Exceptions UI surfaces this
-- as "please confirm" (src/views/time-off.js's _syncReasonText) rather than treating it as settled.
--
-- Deliberately on THIS wage-gated snapshot table (admin/owner/do only, per that table's own RLS)
-- rather than a new broadly-readable table: it's a per-row annotation of lifelenz_employee_roster's
-- own existing identity-resolution column (person_key), which already lives here. A GM-tier Time
-- Off Admin (who cannot read this table at all) gets a SEPARATE, narrower breadcrumb instead --
-- see schema-lifelenz-roster-status-changes-matched-by.sql's header for why that's a different
-- column on a different table, not a second copy of this one.
--
-- Idempotent -- safe to re-run.
alter table public.lifelenz_employee_roster
  add column if not exists matched_by text check (matched_by is null or matched_by in ('job_code'));

comment on column public.lifelenz_employee_roster.matched_by is
  'null = resolved to person_key by a clean exact (loc, name) match (the pre-Task-1 default). ''job_code'' = resolved by a UNIQUE job_title_code + hire_date match at this store instead, because the roster CSV''s name did not exactly match anyone in lifelenz_shift_assignments (most commonly a married/maiden-name change) -- see scripts/lifelenz-pull.mjs''s resolveRosterPersonKeys() header. Never silently equivalent to a real name match -- Sync Exceptions surfaces it as a confirm-me suggestion, not a settled identity.';
