-- ── External heartbeat: qsrsoft-mcp-pull.yml via pg_cron, not only GitHub's own schedule ──
-- (2026-12-16, Dec 15 speed-data gap).
--
-- Measured 2026-12-15/16: this workflow's GitHub cron tick was delivered about 18 hours late
-- (10:54 PM CT on Dec 15). Its 24h cadence gate then saw the morning's write as under a day old
-- and skipped, so Dec 15 never reached qsr_mcp_service_time_stats / qsr_mcp_time_slice_summary
-- until a hand-run on Dec 16 (run 49820647435, 189 rows each table, 7/7 days).
--
-- Two halves to the fix:
--   1. scripts/qsrsoft-mcp-pull.mjs: shouldSkipRun() now runs when either table lacks the last
--      closed Central business day ('yesterday-missing'), whatever the 24h clock says, and the
--      date window is computed in Central time, not UTC. A pause in pull_schedule_config still
--      wins.
--   2. This file: an hourly morning dispatch from pg_cron, independent of GitHub's schedule
--      queue, same pattern as schema-external-heartbeat-email-parse-baseline-2026-12-13.sql.
--      Because of (1), the extra ticks are cheap: once yesterday is in both tables and the last
--      write is under 24h old, each tick exits at the gate without calling the MCP server.
--
-- Schedule: minute 20 of 11:00-17:00 UTC (5:20-11:20 AM CST, 6:20 AM-12:20 PM CDT).
-- Hour 11 matches the workflow's own GitHub cron ('0 11 * * *'); the later hours only matter when that tick is
-- late or dropped.
--
-- Credential: the existing `github_actions_pat` Vault secret, as every other heartbeat here.
-- No inputs passed, so the workflow uses its own defaults (days_back 7, debug false).
--
-- Idempotent: cron.schedule() upserts by job name. To remove:
--   select cron.unschedule('external-heartbeat-qsrsoft-mcp-pull');

create extension if not exists pg_net;

select cron.schedule(
  'external-heartbeat-qsrsoft-mcp-pull',
  '20 11-17 * * *',
  $$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/qsrsoft-mcp-pull.yml/dispatches',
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
