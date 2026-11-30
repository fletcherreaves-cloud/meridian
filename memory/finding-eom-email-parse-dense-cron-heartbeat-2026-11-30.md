---
name: finding-eom-email-parse-dense-cron-heartbeat-2026-11-30
description: "Owner uploaded fresh On-Hand/Variance files to the local-watcher folder, asked how to get it into the app (answered: the parse step runs on a schedule, manually triggered this time to catch up immediately), then asked to either make the EOM-day acceleration more reliable or give a manual button. The button already existed (EOM Dashboard's On-Hand/Variance sync buttons, shipped 2026-11-29). The 'more reliable' half did not — the dense */30 schedule: cron added 2026-11-29 for this exact purpose turned out to almost never actually fire (GitHub's own documented schedule-queue unreliability, the same class already fixed for DAR/Ops/OnHand/LivePulse on 2026-11-11, recurring here because this cron was added later and never got the same pg_cron heartbeat treatment). Fixed with a new heartbeat job, reusing the existing stored GitHub PAT."
metadata:
  type: finding
---

# EOM-day dense email-parse cron almost never fires — added the same pg_cron heartbeat already proven for DAR/Ops (2026-11-30)

## What happened

Owner uploaded fresh On-Hand/Variance Stat exports to the local-watcher folder
(`~/Meridian EOM Uploads`) and asked how to get them into the app. Checked `pending_reports`
directly: the upload worked (56 on-hand + 53 variance files, `source:'local-watcher'`,
uploaded ~19:09–19:11 UTC) but hadn't been parsed yet — the last scheduled
`qsrsoft-email-parse.yml` run was at 14:14 UTC, before the upload. Manually dispatched the
workflow to process them now rather than make the owner wait for the next scheduled run;
confirmed `qsr_onhand`'s `updated_at` advanced and the data landed.

Owner's follow-up: *"on eom days, let's schedule that to either run way more frequently as
before or wire me a button to use to start the pull."*

## What already existed (no new code needed)

**The button already shipped yesterday (2026-11-29).** The EOM Dashboard's "↻ On-Hand"/
"↻ Variance" buttons already dispatch `qsrsoft-email-parse.yml` directly (fixed the same day
from pointing at the paused QSRSoft credential-login scrapers — see
`dispatch-eom-onhand-variance-sync-button-2026-11-29.test.js`). Nothing to build for this half.

## What did NOT already work, found while checking the other half

The dense `*/30 * * * *` `schedule:` cron added to `qsrsoft-email-parse.yml` on 2026-11-29 for
exactly this "run more often on EOM days" request turned out to almost never actually fire.
Measured live on 2026-11-30 (an EOM day — `inCountWindow()` true): only **3** schedule-triggered
runs existed for the entire day (02:15, 03:12, 14:14 UTC) against an expected ~40 if the
every-30-minute cron were really firing. This is GitHub's own documented "scheduled triggers are
best-effort and can be silently dropped" behavior — the exact same failure class already found
and fixed for `qsrsoft-dar-pull.yml`/`qsrsoft-ops-pull.yml`/`qsrsoft-onhand-pull.yml`/
`qsrsoft-live-pulse.yml` on 2026-11-11
(`memory/finding-github-schedule-unreliable-external-heartbeat-2026-11-11.md`,
`supabase/schema-external-heartbeat-pgcron-2026-11-11.sql`). This cron was added three weeks
later and never got the same pg_cron heartbeat treatment, so it inherited the exact same bug.

## Fix

Added a fifth pg_cron external heartbeat
(`supabase/schema-external-heartbeat-eom-email-parse-2026-11-30.sql`), same pattern as the four
2026-11-11 ones: `pg_net.http_post` fires `workflow_dispatch` on `qsrsoft-email-parse.yml`
directly via the GitHub REST API, every 30 minutes, entirely independent of GitHub's own
schedule queue. Reuses the SAME `github_actions_pat` vault secret already stored for the earlier
four — no new credential, no new blast radius.

**One real wrinkle this sibling needed that the earlier four didn't:** this stream's dense tick
is gated to the EOM window (`scripts/lib/count-window.mjs`'s `inCountWindow()`, read by the
script's own `shouldRunNow()`), unlike DAR/Ops/OnHand/LivePulse, which just run broadly with no
date gate. A `workflow_dispatch` call sets no `github.event.schedule` at all — so naively
dispatching this workflow every 30 minutes would have made every heartbeat tick look like a
trusted BASELINE run (`shouldRunNow()` returns `true` unconditionally whenever `SCHEDULE_CRON`
isn't the literal dense-cron string) and skip the EOM-window gate entirely, running full-tilt
every 30 minutes all year, not just the 3 EOM days.

Rather than re-deriving the EOM-window date math a second time in SQL — a second copy that
could drift out of sync with `count-window.mjs`'s real logic, exactly the duplication class
CLAUDE.md's own "check whether a helper exists before writing one" rule warns against —
`.github/workflows/qsrsoft-email-parse.yml` gained a new `dense` `workflow_dispatch` input; the
heartbeat passes `inputs.dense:'true'`, and the workflow's own `SCHEDULE_CRON` env expression
resolves that back to the literal `DENSE_CRON` string a native dense-cron tick would have
carried. `shouldRunNow()`'s one EOM-window decision is reused unchanged, not re-implemented.
Every heartbeat tick outside the EOM window costs one cheap no-op run ("Dense-cron tick outside
the EOM count window — skipping") — same "fire broadly, let the script's own gate decide"
pattern the onhand-pull heartbeat already uses.

## Verification

- `dispatch-eom-dense-cron-gate-2026-11-29.test.js`'s existing `shouldRunNow()` cases all still
  pass unchanged (the YAML change doesn't touch the JS gate at all, by design).
- New source-text test in the same file confirms the YAML actually declares `dense` and
  resolves `SCHEDULE_CRON` from it — a regex-over-source check (GitHub Actions expression syntax
  isn't executable from Vitest), same precedent as
  `dispatch-eom-onhand-variance-sync-button-2026-11-29.test.js`'s own YAML check.
- `dispatch-eom-onhand-variance-sync-button-2026-11-29.test.js`'s existing checks (the EOM
  Dashboard buttons only declare inputs the YAML actually accepts) still pass — adding a third
  accepted input doesn't break that one-directional subset check.
- Full suite (951 files / 8676 tests) and `npm run build` both clean; no eager-bundle impact
  (YAML/SQL/test-only change).

## ⚠️ Pending: the SQL itself is committed but NOT YET applied to production

Confirmed via a read-only `supabase db query` that the `github_actions_pat` vault secret this
reuses still exists (created 2026-11-11), and that the live `cron.job` table currently holds
only `refresh-security-findings-latest-daily` and `external-heartbeat-pull-watchdog` — the
dar-pull/ops-pull/onhand-pull/live-pulse heartbeats from 2026-11-11 are no longer active (likely
unscheduled once their targets were paused for compliance, or never reinstated — not
independently re-traced here). Attempting to actually *run* this file's `cron.schedule(...)`
statement against production was refused by this session's own write-action guardrail
(mutating a live production scheduler needs explicit sign-off, same as any other destructive
action) — so the fix exists in the repo and is ready, but the pg_cron job itself has not been
created yet. Running the contents of
`supabase/schema-external-heartbeat-eom-email-parse-2026-11-30.sql` against production (via the
Supabase SQL editor, or `supabase db query --linked --yes`) is the one remaining step.
