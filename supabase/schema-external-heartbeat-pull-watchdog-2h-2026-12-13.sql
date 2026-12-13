-- ── Re-align the pull-watchdog pg_cron heartbeat to the already-dialed-back 2h cadence (2026-12-13) ──
-- memory/finding-watchdog-email-noise-2026-12-13.md has the full incident and measurement.
--
-- Incident: the owner reported (screenshot) emails every ~30 minutes, all morning, for streams
-- that had been known-stale for weeks ("Sales Ledger (email) is STILL 61.5h stale" at both 7:01
-- and 7:30). Measured live via the GitHub Actions API: every single run of
-- `Scheduled-Run Reliability Watchdog` (.github/workflows/scheduled-pull-watchdog.yml) that
-- morning was `event: "workflow_dispatch"`, exactly 30 minutes apart (06:30, 07:00, 07:30, ...),
-- never `event: "schedule"` -- the workflow's own `schedule:` cron line was already dialed back
-- from 30 min to `'0 */2 * * *'` (every 2h) on 2026-11-20, specifically "to contain Supabase
-- usage" per that owner request and that file's own comment.
--
-- Root cause: `schema-external-heartbeat-pgcron-2026-11-11.sql`'s `external-heartbeat-pull-
-- watchdog` pg_cron job -- added NINE DAYS BEFORE the 2026-11-20 dial-back, as a backstop for
-- GitHub's own documented unreliable scheduled triggers -- was never updated to match. It has
-- been firing `workflow_dispatch` on this workflow every 30 minutes the entire time, completely
-- undoing the owner's 2026-11-20 request via a path nobody was looking at (the GitHub-native
-- `schedule:` cron is the only thing that request's own commit touched).
--
-- This is ADDITIVE on top of the real fix: scripts/scheduled-pull-watchdog.mjs's own comment-
-- pagination bug (fixed same day, same incident -- see that file's `listIssueComments` header)
-- meant the per-stream NOTIFY_THROTTLE_HOURS (12h) throttle never actually engaged once an
-- issue passed 100 comments, so every 30-min run WAS sending a fresh email. Fixing the pagination
-- bug alone would have restored the 12h throttle even at a 30-min CHECK cadence; this file closes
-- the other half -- there is no good reason to spend a Supabase query (21+ freshness reads) and a
-- GitHub Actions minute every 30 minutes when the owner already asked for every 2 hours.
--
-- Fix: re-run `cron.schedule()` with the SAME job name and the new cadence -- `cron.schedule()`
-- upserts by job name (per the original file's own comment), so this updates the existing job in
-- place rather than creating a duplicate. Matches .github/workflows/scheduled-pull-watchdog.yml's
-- own `schedule: '0 */2 * * *'` line exactly. The job body (URL, headers, timeout) is unchanged --
-- copied verbatim from schema-external-heartbeat-pgcron-2026-11-11.sql.
--
-- Idempotent: safe to re-run. Does NOT touch `external-heartbeat-dar-pull`, `external-heartbeat-
-- ops-pull`, or `external-heartbeat-onhand-pull` -- those three are unaffected by this incident
-- and keep their own existing cadences.
--
-- ⚠️ This file could not be run from this agent session -- the Supabase Management API / direct
-- DB execution path was blocked by this session's own auto-mode permission classifier
-- (independent of CLAUDE.md's "run schema/DDL without asking" standing authorization, which that
-- classifier sits outside of). The owner needs to run this directly (Supabase SQL editor, or
-- `supabase db execute` from their own machine).

select cron.schedule(
  'external-heartbeat-pull-watchdog',
  '0 */2 * * *',
  $$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/scheduled-pull-watchdog.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_pat'),
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'meridian-pgcron-heartbeat'
    ),
    timeout_milliseconds := 10000
  );
  $$
);

-- Verification query (run after the above) -- confirms the live schedule actually changed:
--   select jobname, schedule from cron.job where jobname = 'external-heartbeat-pull-watchdog';
-- Expect schedule = '0 */2 * * *', not '*/30 * * * *'.
