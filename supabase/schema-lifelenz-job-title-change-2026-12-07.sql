-- ── lifelenz_roster_status_changes: add 'job_title_change' + prior_job_title (2026-12-07) ──────
-- Extends the EXISTING change log (schema-lifelenz-roster-status-changes.sql) rather than adding
-- a new table -- one append-only diff log for every roster-row transition this pull detects
-- (status_change / first_seen / now job_title_change), not two pipelines that can drift. Written
-- by src/engine/lifelenz-roster-status.js's new computeJobTitleChanges(), at the SAME
-- read-before-overwrite moment status_change/first_seen and employee_pay_rate_changes already use
-- (scripts/lifelenz-pull.mjs's detectAndRecordLifelenzRosterChanges()).
--
-- `job_title` (pre-existing column) holds the NEW code for a job_title_change row, consistent
-- with every other change_type's own convention (it's always "the code/status as of this
-- detection"); `prior_job_title` (new) holds the OLD code. Both null for status_change/first_seen
-- rows, exactly as prior_status is null for a job_title_change row (no useful status at a title
-- transition that isn't also a status transition -- those are logged separately, by
-- computeRosterStatusChanges, when they both happen on the same run).
--
-- Feeds src/engine/time-off-grants.js's promotion-date signal (job_title_started_at on profiles,
-- via scripts/lifelenz-pull.mjs's resolveJobTitleStartDates()) -- same audience and RLS posture
-- as every other row in this table (Time Off Admins + admin/owner/do, loc-scoped); no new policy
-- needed, this only widens what change_type may be.
alter table public.lifelenz_roster_status_changes
  drop constraint if exists lifelenz_roster_status_changes_change_type_check;
alter table public.lifelenz_roster_status_changes
  add constraint lifelenz_roster_status_changes_change_type_check
  check (change_type in ('status_change', 'first_seen', 'job_title_change'));

alter table public.lifelenz_roster_status_changes
  add column if not exists prior_job_title text;

comment on column public.lifelenz_roster_status_changes.prior_job_title is
  'The job_title_code before a job_title_change event (new change_type, 2026-12-07) -- null for every other change_type. job_title itself holds the NEW code, same convention every other change_type already uses for "the value as of this detection".';
