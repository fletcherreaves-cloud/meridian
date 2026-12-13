-- ── External heartbeat: qsrsoft-email-parse.yml's two BASELINE crons, via pg_cron not ──
-- GitHub's own (2026-12-13, task #232 root-cause fix).
--
-- Incident: GitHub issues #1531 (Cash Sheet email, open since 2026-10-22) and #1263 (Sales
-- Ledger email, open since 2026-09-15) -- plus the identical, unmuted #944 (Daily Glimpse
-- email, open since 2026-08-29) -- all share ONE root cause, confirmed by reading real job
-- logs, not inferred: qsrsoft-email-parse.yml's two baseline `schedule:` crons (`0 18 * * *` /
-- `0 21 * * *`, meant to run unconditionally every day) were being delivered by GitHub's native
-- scheduler many hours late and (per this repo's own established "best-effort, can be dropped
-- under load" pattern) occasionally not at all -- almost certainly made worse by this SAME
-- workflow's own extra `*/30 * * * *` native schedule: entry (added 2026-11-29, removed in this
-- same fix -- see .github/workflows/qsrsoft-email-parse.yml's own comment) hammering GitHub's
-- per-workflow schedule queue 48x/day for no real benefit, since the pg_cron heartbeat below it
-- already covered that exact cadence independently of GitHub's queue.
--
-- Measured directly (job logs, not assumed): a `0 18 * * *` run landed at 08:44 UTC on
-- 2026-12-11 (9h+ late -- actually the PRIOR day's tick, delivered the next morning) and a
-- `0 21 * * *` run landed at 10:40 UTC the same morning (13h+ late). Both DID succeed once they
-- ran -- `cash_sheet_daily`, `sales_ledger_daily`, and `daily_glimpse_daily` all got real rows
-- in the same run -- proving the parser and the upstream ingestion (vendor email -> Gmail
-- poller -> ingest-report Edge Function -> pending_reports) are NOT broken. The only thing
-- broken is WHEN GitHub's own queue chooses to deliver these two crons, which is exactly why
-- staleness sat chronically just above the 40h watchdog threshold for months without ever
-- fully clearing (one real parse lands roughly once a day, hours late, so the gap since "now"
-- never drops much below ~24-60h) -- full writeup:
-- memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md.
--
-- Fix: same pattern as schema-external-heartbeat-pgcron-2026-11-11.sql (dar-pull/ops-pull/
-- onhand-pull/live-pulse) and schema-external-heartbeat-eom-email-parse-2026-11-30.sql (this
-- same workflow's own dense tick) -- move the TRIGGER for the two baseline crons onto pg_cron,
-- entirely independent of GitHub's schedule queue. GitHub's own `0 18 * * *`/`0 21 * * *`
-- `schedule:` entries are left UNCHANGED in the workflow file and still run when GitHub's queue
-- cooperates -- additive redundancy, not a replacement, same as every other heartbeat here.
--
-- The one thing this heartbeat must NOT do: pass `inputs.dense:'true'`. Doing so would make
-- `shouldRunNow()` apply the EOM-window gate to what is supposed to be an unconditional daily
-- run -- the exact collision this fix exists to remove, just re-introduced from the SQL side
-- instead of the workflow side. Omitting `dense` entirely lets it default to `'false'`
-- (declared in the workflow's own `workflow_dispatch.inputs.dense`), which resolves
-- `SCHEDULE_CRON` to `''` -- not the literal dense-cron string -- so `shouldRunNow()` returns
-- `true` unconditionally, same as a real baseline tick.
--
-- One job, two hours (18 and 21 UTC) rather than two separate jobs -- pg_cron's hour field
-- accepts a comma list natively, no need for two cron.schedule() calls.
--
-- Credential: reuses the SAME `github_actions_pat` secret every other heartbeat here already
-- uses (Supabase Vault) -- no new credential, no new blast radius.
--
-- Idempotent: safe to re-run. cron.schedule() upserts by job name.

create extension if not exists pg_net;

select cron.schedule(
  'external-heartbeat-email-parse-baseline',
  '0 18,21 * * *',
  $$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/qsrsoft-email-parse.yml/dispatches',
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
