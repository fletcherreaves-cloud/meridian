# LifeLenz DAR Pull — GitHub's own scheduled trigger unreliable at hourly cadence (2026-12-13)

Owner, that morning: Live Ops (now Daily Activity Feed) showed "No data for 2026-12-13 yet —
showing 2026-12-12 instead", at 7:35am local with the last successful pull at 3:30am. Diagnosed
live: `.github/workflows/lifelenz-dar-pull.yml`'s `schedule: '5 * * * *'` (nominally hourly) was
firing naturally only **1-3 times per 24h**, not 24 — confirmed via
`gh api repos/fletcherreaves-cloud/meridian/actions/workflows/lifelenz-dar-pull.yml/runs`, whose
`event` field distinguishes a real `"schedule"` fire from a manual `"workflow_dispatch"`. Closed
that morning's specific gap with a manual `workflow_dispatch`, but that only fixes the one gap —
the next hour is just as likely to be silently dropped again. Owner, later the same day: *"let's
root cause this and come up with a solution... Yes to corn-job."*

## Root cause

This is GitHub's own documented behavior: scheduled triggers are best-effort and can be silently
dropped under platform load, and a repo with 50+ scheduled workflows clustered at common minutes
(this one) is more exposed to it than most. There is nothing in this repo's own code to fix —
GitHub simply does not guarantee a `schedule:` cron fires at all, let alone on time.

## Solution — reuse the already-proven pg_cron heartbeat pattern, not a new third-party service

The owner's "yes to corn-job" confirmed wanting an external, reliable trigger — but this repo
*already has* exactly that, live and working, for three other workflows
(`supabase/schema-external-heartbeat-pgcron-2026-11-11.sql`): a Supabase `pg_cron` job (a
Postgres-internal scheduler, entirely independent of GitHub's own cron queue) that fires
`workflow_dispatch` via the GitHub REST API (`pg_net`, async). Rather than standing up a brand-new
external service (a new account, a new credential sent to a third party, one more thing to
monitor), this extends that same proven mechanism — it already reuses a narrowly-scoped
fine-grained PAT (`Actions: Read and write` only, this repo only) stored in Supabase Vault, never
exposed to a third party, never passed through Claude or chat.

**Shipped (2026-12-13):**
- `supabase/schema-external-heartbeat-lifelenz-dar-pull-2026-12-13.sql` — new `cron.schedule()`
  job, `'5 * * * *'` (matching the workflow's own native cadence), dispatching
  `lifelenz-dar-pull.yml` hourly. **Not yet run live** — this session's Supabase DB-execute path
  was blocked by the auto-mode permission classifier; the owner needs to run it directly
  (Supabase SQL editor or `supabase db execute`), then verify with
  `select jobname, schedule from cron.job where jobname = 'external-heartbeat-lifelenz-dar-pull';`
  (expect `'5 * * * *'`).
- `.github/workflows/lifelenz-dar-pull.yml` — added a `concurrency` group
  (`lifelenz-dar-pull-${{ github.ref }}`, `cancel-in-progress: false`) so a GitHub-cron run and a
  pg_cron-dispatched run landing close together queue instead of racing. Confirmed the pull
  itself is upsert-based (`scripts/lifelenz-dar-pull.mjs`'s `upsertRows()`, `onConflict:
  'loc,start_time'`), so even without the concurrency group a duplicate run would be harmless —
  the group is belt-and-suspenders, same as `qsrsoft-dar-pull.yml`/`qsrsoft-ops-pull.yml`'s own.
- GitHub's own `schedule:` cron on `lifelenz-dar-pull.yml` is **left unchanged** — this is
  additive redundancy (when GitHub's own queue cooperates, nothing changes; when it doesn't,
  pg_cron covers the gap), not a replacement.

## Why this generalizes

This is the *fourth* workflow in this repo to need this exact fix for the exact same root cause
(qsrsoft-dar-pull, qsrsoft-ops-pull, scheduled-pull-watchdog, now lifelenz-dar-pull). Any future
"this hourly/15-min pull keeps silently missing runs" report should check first whether the
workflow already has a `pg_cron` heartbeat (grep `supabase/schema-external-heartbeat-*.sql` for
its workflow filename) before re-diagnosing from scratch — the fix is the same pg_cron job
pattern every time, just pointed at a different workflow file and cadence.
