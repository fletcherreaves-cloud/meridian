-- ============================================================================================
-- On-time triggers for the Time Off scheduled jobs (2026-12-22)
--
-- WHY: GitHub starts scheduled workflows late or not at all. Measured 2026-12-20..22: the 07:13 UTC reminder job ran at
-- 14:57 UTC, and the hourly escalation job ran about 4 times a day. The 8am summary and the Monday coverage email only
-- send between 8 and 10am Chicago, so a run that starts hours late sends nothing: neither would ever have arrived.
--
-- WHAT: the same pg_cron + pg_net + Vault pattern as schema-external-heartbeat-lifelenz-dar-pull-2026-12-13.sql (426
-- fires in the 3 days before this file, 0 failed, each within 0.3 s). Each job asks GitHub to run the workflow now. The
-- token is read from Vault by name (github_actions_pat) and is never in this file. The workflows' own cron lines stay as
-- a second chance; the scripts guard against sending twice.
--
-- Safe to run twice: cron.schedule replaces a job of the same name.
-- CHECK:    select jobname, schedule, active from cron.job where jobname like 'external-heartbeat-time-off-%';
-- ROLLBACK: select cron.unschedule(jobname) from cron.job where jobname like 'external-heartbeat-time-off-%';
-- ============================================================================================

-- 8am Central admin email summary. Both hours so daylight saving needs no edit: the script sends only between 8 and 10am Chicago, once per 20 hours.
select cron.schedule('external-heartbeat-time-off-comm-summary', '5 13,14 * * *', $job$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/time-off-comm-summary.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_pat'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'meridian-pgcron-heartbeat'
    ),
    timeout_milliseconds := 10000
  );
$job$);

-- Monday 8am Central weekly coverage email. Same two-hour rule; the script never sends one person two within 6 days.
select cron.schedule('external-heartbeat-time-off-coverage-digest', '11 13,14 * * 1', $job$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/time-off-coverage-digest.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_pat'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'meridian-pgcron-heartbeat'
    ),
    timeout_milliseconds := 10000
  );
$job$);

-- Overnight invite reminders. Three passes spread the sends under the sign-in email limit; each reminder is recorded, so a repeat pass does not resend it.
select cron.schedule('external-heartbeat-time-off-invite-reminders', '13 7,8,10 * * *', $job$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/time-off-invite-reminders.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_pat'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'meridian-pgcron-heartbeat'
    ),
    timeout_milliseconds := 10000
  );
$job$);

-- Hourly approval escalation. GitHub was running it about 4 times a day.
select cron.schedule('external-heartbeat-time-off-escalate', '17 * * * *', $job$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/time-off-escalate.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_pat'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'meridian-pgcron-heartbeat'
    ),
    timeout_milliseconds := 10000
  );
$job$);
