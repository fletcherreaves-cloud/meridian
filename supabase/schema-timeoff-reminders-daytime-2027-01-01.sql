-- ============================================================================================
-- Time Off invite reminders move to daytime (2027-01-01, owner ask)
--
-- The database timer from schema-external-heartbeat-time-off-2026-12-22.sql, same job name, same request; only the hours
-- change: 7:13 / 8:13 / 10:13 UTC (1 to 4am Central) -> 15:13 / 16:13 / 20:13 UTC (9:13am / 10:13am / 2:13pm Central, an
-- hour later in summer). scripts/timeoff-invite-reminders.mjs also refuses to send outside 8am-7pm Chicago time.
--
-- Safe to run twice.
-- CHECK:    select jobname, schedule, active from cron.job where jobname = 'external-heartbeat-time-off-invite-reminders';
-- ROLLBACK: the same statement with '13 7,8,10 * * *'.
-- ============================================================================================
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'external-heartbeat-time-off-invite-reminders'),
  schedule := '13 15,16,20 * * *'
);
