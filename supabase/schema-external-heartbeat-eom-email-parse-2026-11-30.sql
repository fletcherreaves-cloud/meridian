-- ── External heartbeat: qsrsoft-email-parse.yml's dense EOM cron, via pg_cron not GitHub's ──
-- own (2026-11-30). memory/finding-lifelenz-schedule-watchdog-blind-spot-2026-11-30.md has a
-- related finding from the same investigation; this is the sibling fix for a DIFFERENT, also-
-- real incident found while answering the owner's own follow-up question.
--
-- Incident: the dense `*/30 * * * *` schedule: cron added to qsrsoft-email-parse.yml on
-- 2026-11-29 (owner request: "process more frequently on 3 days of EOM like before", covering
-- the On-Hand/Variance Stat local-watcher uploads since the real automated pull is paused for
-- QSRSoft compliance) turned out to almost never actually fire. Measured live on 2026-11-30 (an
-- EOM day, inCountWindow() true): only 3 "schedule"-triggered runs existed for the ENTIRE day
-- (02:15, 03:12, 14:14 UTC) against an expected ~40 if the every-30-minute cron were really
-- firing. This is GitHub's own documented "scheduled triggers are best-effort and can be
-- silently dropped" behavior -- the exact same failure class already fixed for
-- qsrsoft-dar-pull.yml/qsrsoft-ops-pull.yml/qsrsoft-onhand-pull.yml/qsrsoft-live-pulse.yml in
-- schema-external-heartbeat-pgcron-2026-11-11.sql, now recurring for a cron added weeks later
-- that never got the same treatment.
--
-- Fix: move the TRIGGER for the dense tick onto pg_cron, exactly as that file's own header
-- describes -- pg_net fires `workflow_dispatch` via the GitHub REST API, entirely independent of
-- GitHub's own schedule queue. GitHub's own `schedule:` triggers in the workflow file are left
-- UNCHANGED and still run when GitHub's queue cooperates -- additive redundancy, not a
-- replacement, same as every other heartbeat here.
--
-- The one wrinkle this sibling needs that the others didn't: qsrsoft-email-parse.yml's dense
-- tick is GATED to the last-3-calendar-days-of-month EOM window (scripts/lib/count-window.mjs's
-- inCountWindow(), checked by the script's own shouldRunNow()) -- unlike DAR/Ops/OnHand/
-- LivePulse, which just run broadly with no date gate. A workflow_dispatch call sets NO
-- `github.event.schedule` at all (that field only exists for a genuine schedule: trigger), so
-- naively dispatching this workflow every 30 minutes would have made EVERY heartbeat tick look
-- like a trusted BASELINE run (shouldRunNow() returns true unconditionally whenever
-- SCHEDULE_CRON isn't the literal dense-cron string) and skip the EOM-window gate entirely --
-- running full-tilt every 30 minutes all year, not just the 3 EOM days. Rather than re-deriving
-- the same EOM-window date math a second time here in SQL (a second copy that could drift out of
-- sync with count-window.mjs's real logic -- exactly the class of duplication CLAUDE.md's own
-- "check whether a helper exists before writing one" rule warns against), the workflow YAML was
-- given a new `dense` dispatch input; this heartbeat passes `inputs.dense:'true'`, and the
-- workflow's own SCHEDULE_CRON env expression resolves that back to the same literal DENSE_CRON
-- string a native dense cron tick would have carried -- so shouldRunNow()'s ONE EOM-window
-- decision is reused unchanged, not re-implemented. Every tick this heartbeat causes outside the
-- EOM window costs one cheap no-op run ("Dense-cron tick outside the EOM count window --
-- skipping") -- same "fire broadly, let the script's own gate decide" pattern
-- qsrsoft-onhand-pull.mjs/its own heartbeat already use.
--
-- Credential: reuses the SAME `github_actions_pat` secret schema-external-heartbeat-pgcron-
-- 2026-11-11.sql already stored in Supabase Vault for the four earlier heartbeat jobs -- no new
-- credential, no new blast radius.
--
-- Idempotent: safe to re-run. cron.schedule() upserts by job name.

create extension if not exists pg_net;

select cron.schedule(
  'external-heartbeat-eom-email-parse',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://api.github.com/repos/fletcherreaves-cloud/meridian/actions/workflows/qsrsoft-email-parse.yml/dispatches',
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('dense', 'true')),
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
