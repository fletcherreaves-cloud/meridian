-- DRAFT -- NOT YET RUN (written 2026-12-07, Task 1: job-code-assisted identity matching)
-- Depends on schema-lifelenz-roster-status-changes.sql (✅ LIVE as of 2026-12-06).
--
-- ── matched_by on lifelenz_roster_status_changes: the GM-tier Time Off Admin's copy of the same
-- signal schema-lifelenz-employee-roster-matched-by.sql adds to the wage-gated roster snapshot ──
-- That snapshot table (lifelenz_employee_roster) is RLS-restricted to admin/owner/do -- a GM-tier
-- Time Off Admin reads ZERO rows of it (see lifelenz_roster_status_changes' OWN header comment,
-- "a GM-tier Time Off Admin reads ZERO rows of the wage-gated roster today... and so had no
-- LifeLenz signal at all in Sync Exceptions", which is exactly why this change-log table exists
-- as a separate, non-wage, more-broadly-readable copy of the signals Sync Exceptions needs). A
-- job-code-assisted match (Task 1) is exactly that kind of signal: this column lets a GM-tier
-- Time Off Admin see the SAME "please confirm, matched by job title not name" caveat, without
-- widening their read access to pay rate, termination reason, or anything else wage-sensitive.
--
-- Known, deliberate gap (documented rather than solved, see memory/finding-lifelenz-identity-
-- matching-and-linking-2026-12-07.md): computeRosterStatusChanges() only emits a row when the
-- STATUS actually transitions (status_change) or the person_key is new to this store
-- (first_seen). A job-code match that recurs day after day with an unchanged status writes NO
-- new row at all, so this column's caveat is only visible to a GM-tier Time Off Admin on the day
-- it was FIRST detected -- not every day after, the way the wage-gated roster snapshot's own
-- matched_by column (readable only by admin/owner/do) always is. Closing that gap for every
-- viewer would mean logging a non-transition event on every run, which this dispatch deliberately
-- does not do (see that memory file for why).
--
-- Idempotent -- safe to re-run.
alter table public.lifelenz_roster_status_changes
  add column if not exists matched_by text check (matched_by is null or matched_by in ('job_code'));

comment on column public.lifelenz_roster_status_changes.matched_by is
  'Mirrors lifelenz_employee_roster.matched_by for THIS event''s person_key, where known. null = clean exact-name match. ''job_code'' = resolveRosterPersonKeys() placed this person by job title + store, not by name -- surfaced in Sync Exceptions as a confirm-me suggestion. Known gap: only set on the day a status_change/first_seen event actually fires, not on every unchanged day after -- see this file''s own header.';
