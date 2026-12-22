---
name: finding-timeoff-jobs-late-github-cron-2026-12-22
description: The new Time Off scheduled jobs (8am summary, Monday coverage email, invite reminders, escalation) relied on GitHub cron, which starts 6-8 hours late here, so the two 8am emails would never have sent. Fixed with the existing pg_cron heartbeat pattern.
metadata:
  node_type: finding
  type: finding
---

# Time Off scheduled jobs never ran on time

**Measured 2026-12-22 (GitHub Actions run list).** Invite reminders, cron 07:13 UTC, started 14:57 UTC; 08:37 started
16:08. Escalation, hourly cron, ran about 4 times a day. The 8am summary (cron 13:05 / 14:05 UTC) had not started by
17:17 UTC.

**Why it matters.** `isSummaryHour` and `isDigestWindow` only send between 8 and 10am Chicago. A run that starts hours
late logs "nothing to do" and succeeds, so nothing failed and nothing alarmed.

**Fix.** `supabase/schema-external-heartbeat-time-off-2026-12-22.sql`: four pg_cron jobs that dispatch the workflows
through pg_net, same as the LifeLenz and MCP pulls. GitHub's own cron stays as a second chance.

**Rule for the next scheduled job.** If it has a time window or anyone waits on it, add a pg_cron heartbeat in the same
PR. A green dry run by hand does not show that the schedule works.

**Also confirmed the same day.** `RESEND_WEBHOOK_SECRET` is set on the Meridian project; one real sign-in email to the
owner went from sent to delivered in `email_log` in about a second, through the signed Resend webhook.
