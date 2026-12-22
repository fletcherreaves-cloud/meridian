-- Rollback for schema-timeoff-comm-console-2026-12-22.sql. DESTROYS the email log, the bounce flags and the settings.
-- Run only if abandoning the communication console; disable the two workflows and the resend webhook first.
drop table if exists public.email_log;
drop table if exists public.email_suppressions;
drop table if exists public.time_off_comm_settings;
alter table public.pending_invites
  drop column if exists reminder_anchor,
  drop column if exists reminder_offsets_sent,
  drop column if exists last_reminder_at,
  drop column if exists reminder_count;
