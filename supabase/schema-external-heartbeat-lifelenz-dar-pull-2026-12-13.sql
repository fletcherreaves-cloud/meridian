-- ── External heartbeat: LifeLenz DAR Pull (2026-12-13) ──────────────────────────────────────
-- memory/finding-lifelenz-dar-schedule-unreliable-2026-12-13.md has the full measurement.
--
-- Root cause (owner-requested root-cause, re-confirmed live the same morning): "hourly" cron
-- '5 * * * *' on .github/workflows/lifelenz-dar-pull.yml was firing naturally (event:"schedule")
-- only 1-3 times per 24h, not the nominal 24 -- confirmed via `gh api
-- repos/fletcherreaves-cloud/meridian/actions/workflows/lifelenz-dar-pull.yml/runs`, whose
-- `event` field distinguishes a real scheduled fire from a manual workflow_dispatch. This is
-- GitHub's own documented behavior: scheduled triggers are best-effort and can be silently
-- dropped under platform load, and a repo with 50+ scheduled workflows clustered at common
-- minutes (this one) is more exposed to it than most. Manually dispatching the workflow closes
-- any one gap, but does not fix the underlying unreliability -- the next hour is just as likely
-- to be silently dropped again.
--
-- Fix: SAME pattern this repo already proved reliable for three other workflows
-- (schema-external-heartbeat-pgcron-2026-11-11.sql's qsrsoft-dar-pull/qsrsoft-ops-pull/
-- scheduled-pull-watchdog jobs, still running clean) -- a pg_cron job (Postgres-internal
-- scheduler, independent of GitHub's own cron queue entirely) that fires `workflow_dispatch`
-- via the GitHub REST API (pg_net, async, fire-and-forget) on the SAME cadence as the
-- workflow's own `schedule:` line. GitHub's native `schedule:` trigger is left UNCHANGED and
-- still runs when GitHub's queue cooperates -- this is additive redundancy, not a replacement.
-- Reuses the SAME `github_actions_pat` Vault secret (fine-grained PAT, Actions: Read and write
-- only, this repo only) every other heartbeat job already reads -- no new credential.
--
-- `lifelenz-dar-pull.yml` got a matching `concurrency` group (same PR as this file) so a
-- GitHub-cron run and a pg_cron-dispatched run landing close together queue instead of racing;
-- the pull itself is upsert-based (loc,start_time -- scripts/lifelenz-dar-pull.mjs's
-- upsertRows()) either way, so a harmless duplicate run is not a correctness risk.
--
-- Idempotent: safe to re-run. cron.schedule() upserts by job name. Does NOT touch any of the
-- other existing external-heartbeat-* jobs.

select cron.schedule(
  'external-heartbeat-lifelenz-dar-pull',
  '5 * * * *',
  $$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/lifelenz-dar-pull.yml/dispatches',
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

-- ⚠️ This file could not be run from this agent session -- the Supabase Management API / direct
-- DB execution path was blocked by this session's own auto-mode permission classifier
-- (independent of CLAUDE.md's "run schema/DDL without asking" standing authorization, which
-- that classifier sits outside of). The owner needs to run this directly (Supabase SQL editor,
-- or `supabase db execute` from their own machine).
--
-- Verification query (run after the above):
--   select jobname, schedule from cron.job where jobname = 'external-heartbeat-lifelenz-dar-pull';
-- Expect schedule = '5 * * * *'. Then watch the Actions tab for
-- `event:"workflow_dispatch"` runs of LifeLenz DAR Pull landing every hour, on top of whatever
-- `event:"schedule"` runs GitHub's own queue still manages to fire.
