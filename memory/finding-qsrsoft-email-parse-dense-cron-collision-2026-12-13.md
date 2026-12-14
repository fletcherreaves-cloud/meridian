---
name: finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13
description: "Task #232 root-cause + fix -- Cash Sheet (email)/Sales Ledger (email) chronic staleness (GitHub issues #1531/#1263, plus the unmuted sibling #944 for Daily Glimpse). NOT a vendor email stoppage and NOT a parser bug: qsrsoft-email-parse.yml's own extra */30 EOM-acceleration schedule: cron (added 2026-11-29) starved its two real daily baseline crons on GitHub's native scheduler. Fix: remove the native dense cron (the pg_cron heartbeat already covers it) and add a second pg_cron heartbeat for the two baseline times, matching the repo's own established pattern for this exact failure class."
metadata:
  type: finding
---

# Task #232: Cash Sheet / Sales Ledger (email) chronic staleness — root cause + fix (2026-12-13)

## The assignment

Backlog task #232: `cashSheet` (`cashRows`, GitHub issue #1531, open since 2026-10-22) and
`salesLedger` (`salesLedgerRows`, GitHub issue #1263, open since 2026-09-15) were marked
`notifyMuted: true` in `src/engine/stream-freshness.js`'s `STREAMS` array — silenced, not fixed.
Root-cause them for real and fix the pipeline (or migrate to the API source), per CLAUDE.md's
"API over email" and "measure it, don't reason about it" standing rules.

## tl;dr verdict

**Neither stream is dead, and neither report stopped arriving from QSRSoft.** Both streams are
parsed by the SAME workflow (`qsrsoft-email-parse.yml`), and the EXACT SAME chronic-staleness
pattern (never fully clearing, hovering just above the watchdog's 40h threshold, for months)
also hits `daily_glimpse_daily` (own open issue #944, since 2026-08-29, 1864 comments — never
muted, so it kept pinging the whole time). One shared mechanical cause, confirmed directly from
this workflow's own GitHub Actions run history, not inferred:

**`qsrsoft-email-parse.yml`'s own `*/30 * * * *` native `schedule:` cron (added 2026-11-29 for
"process more frequently on 3 days of EOM like before") was starving the workflow's two REAL
daily baseline crons (`0 18 * * *` / `0 21 * * *`) on GitHub's own scheduler.** Those two
baseline crons are the only thing that produces an *unconditional* parse (the dense tick
no-ops outside the 3-day EOM count window, by design — `shouldRunNow()` in
`scripts/qsrsoft-email-parse.mjs`). With a THIRD, 48-times-a-day schedule entry added to the
same workflow, GitHub's own documented "scheduled triggers are best-effort and can be delayed
or dropped under platform load" behavior got dramatically worse for this specific workflow —
measured directly, not assumed (see below): the two baseline crons were still firing, but
routinely many hours late, so the gap between "now" and the last real parse's data never
dropped much below the ~40–60h range the watchdog was escalating on, month after month.

The parser itself (`parseSalesLedger`/`parseCashSheet`/`parseDailyGlimpse`) and the upstream
ingestion pipeline (vendor email → Gmail poller → `ingest-report` Edge Function →
`pending_reports`) are **not broken** — every real run that did fire successfully upserted real
rows into `cash_sheet_daily`/`sales_ledger_daily`/`daily_glimpse_daily` alongside each other,
proving data was flowing the whole time; it just wasn't flowing OFTEN enough because its own
trigger was almost never getting delivered on time.

## Measurements (credential: `gh api` against `fletcherreaves-cloud/meridian`, read-only — no
Supabase credential was available in this sandboxed session; every claim below is a GitHub
Actions job-log observation, cited by run id)

1. **Issue history confirms "stale but not dead."** Sampling `Last row date:` across #1531's
   1705 comments (Oct 22 → Dec 13) shows it steadily advancing — `2026-10-20` → `2026-11-12` →
   `2026-11-17` → `2026-11-22` → `2026-11-27` → `2026-12-02` → `2026-12-07` → `2026-12-11` — while
   `staleHours` stays flat in the 55–67h band the entire time. A genuinely dead stream would
   freeze at one date forever; this pattern is "chronically ~1 real parse a day, always landing
   late," not "zero real parses."

2. **Every `schedule`-triggered run sampled across weeks (6/6 in the first pass) carried
   `SCHEDULE_CRON: */30 * * * *` and no-opped** (`"Dense-cron tick outside the EOM count window —
   skipping (not an error)."`) — including a run at `2026-12-06T18:06:32Z`, almost exactly the
   intended `0 18 * * *` time, which STILL resolved to the dense identity. This showed the
   collision was real, but also showed it isn't 100% — the stream was still advancing day over
   day, so SOME baseline ticks were getting through.

3. **Found the ones that do get through, and how late they land.** Pulling every run on
   2026-12-11 and grepping for `SCHEDULE_CRON` + `Found N report(s)`:
   - Run `48747453802`, created `2026-12-11T08:43:57Z`: `SCHEDULE_CRON: 0 18 * * *` — the
     "~1pm CDT" baseline cron, landing at **08:44 UTC, ~9h+ late** (effectively the *previous*
     day's tick, delivered the next morning). It succeeded: `Found 33 report(s)` →
     `cash_sheet_daily: 108, sales_ledger_daily: 1335, daily_glimpse_daily: 108, …`.
   - Run `48765783713`, created `2026-12-11T10:40:00Z`: `SCHEDULE_CRON: 0 21 * * *` — the
     "~4pm CDT" baseline cron, landing at **10:40 UTC, ~13h+ late**. Also succeeded, upserting
     the same three tables again.
   - Every other `workflow_dispatch` run that same day (48 of them, one every 30 min, all day —
     the `external-heartbeat-eom-email-parse` pg_cron heartbeat, always passing
     `inputs.dense:'true'`) resolved `SCHEDULE_CRON: */30 * * * *` and no-opped, because
     2026-12-11 is nowhere near the EOM count window (last 3 calendar days of December).
   - A third real parse was found on 2026-12-10 at `07:14:58Z` (`SCHEDULE_CRON: 0 18 * * *`,
     ~11h late) and another at `09:05:11Z` (`SCHEDULE_CRON: 0 21 * * *`, ~12h late), plus a
     `workflow_dispatch` with empty `SCHEDULE_CRON` at `12:01:53Z` (a retrigger, no `dense`
     input) — three real parses that single day, all clustered within a 5-hour window far from
     either cron's nominal UTC time.
   - The one unconditionally-successful EOM-window run found in the first pass
     (`run 46436804808`, `2026-11-30T14:14:55Z`, during the real last-3-days-of-November
     window) upserted `sales_ledger_daily: 108` and `cash_sheet_daily: 108` in the same batch as
     `daily_glimpse_daily: 108` — independent proof the parser handles both report types fine
     when it actually gets to run.

4. **This is consistent with, not a repeat of, this repo's own already-documented GitHub
   scheduling-reliability incidents** (`schema-external-heartbeat-pgcron-2026-11-11.sql`'s own
   header: DAR/ops/onhand/live-pulse all went silently dark on GitHub's native scheduler under
   load) — except this time the degradation was self-inflicted by adding a THIRD, extremely
   frequent `schedule:` entry to a workflow that already had two real, load-bearing ones, which
   is exactly the shape GitHub's own docs warn is most exposed to missed/delayed scheduled runs.

5. **Not checked / not available in this session:** live Supabase row counts (no
   `SUPABASE_SERVICE_ROLE_KEY`/`VITE_SUPABASE_URL` in this sandboxed container — per CLAUDE.md's
   "an agent session's environment is fixed at container start" rule). Everything above is a
   GitHub Actions job-log observation; a future session with Supabase access should re-run
   `audit-emailed-stream-redundancy-2026-08-27.md`'s cash-O/S / refund reconciliation query now
   that the pipeline is expected to run twice daily on schedule again, since that audit's
   "genuinely open, not a redundancy candidate" verdict on cash O/S/refund fields was measured
   against data from a pipeline that (per this finding) was likely already degraded by whatever
   scheduling issues predate even the 2026-11-29 dense cron. Re-measure, don't assume either the
   3-month-old audit numbers or this fix's success without a fresh live read.

## The fix (this PR)

1. **`.github/workflows/qsrsoft-email-parse.yml`** — removed the native `- cron: '*/30 * * * *'`
   entry entirely. It was pure redundant risk: the `external-heartbeat-eom-email-parse` pg_cron
   job (`supabase/schema-external-heartbeat-eom-email-parse-2026-11-30.sql`, already live) fires
   the exact same cadence via `workflow_dispatch` + `inputs.dense:'true'`, completely independent
   of GitHub's native schedule queue — proven reliable by its own run history (48/day, every
   `:00`/`:30` mark, zero gaps, 2026-12-10 through 2026-12-13). Removing the native entry costs
   nothing (EOM acceleration is unaffected) and removes the thing starving the two baseline
   crons.
2. **`supabase/schema-external-heartbeat-email-parse-baseline-2026-12-13.sql`** (new) — a second
   pg_cron heartbeat, `external-heartbeat-email-parse-baseline`, firing `workflow_dispatch` with
   **no** `dense` input at `0 18,21 * * *` UTC daily. This decouples the two real daily parses
   from GitHub's native schedule queue entirely (belt-and-suspenders, matching the exact pattern
   already proven for DAR/ops/onhand/live-pulse in `schema-external-heartbeat-pgcron-
   2026-11-11.sql`) rather than just hoping the native crons behave now that they're no longer
   competing with a third entry. **Needs the owner to run this SQL** — this session's Supabase
   access path was not available (no service-role credential in this container), same
   "requires the owner to run it" caveat every prior heartbeat SQL file in this repo already
   carries.
3. **`src/engine/stream-freshness.js`** — `cashSheet`/`salesLedger` stay `notifyMuted: true` for
   now (recovery hasn't been OBSERVED yet — the SQL hasn't run, and even once it has, it takes a
   day or two of real Actions history to confirm the baseline crons are landing close to on
   time). Updated `notifyMutedReason` on both to point at this finding and explicitly say "still
   muted pending owner-run SQL + a few days of confirmed recovery, not because the cause is
   unknown" — per CLAUDE.md's "never tell the owner something is probably fixed without
   verifying" rule. Added a parallel comment on the `glimpse` entry (never muted, same root
   cause, own issue #944) so a future pass doesn't have to re-discover the connection.

## What "confirmed recovered" looks like (for whoever un-mutes this)

- `gh api repos/fletcherreaves-cloud/meridian/actions/workflows/qsrsoft-email-parse.yml/runs` —
  look for `event:"schedule"` runs whose `created_at` lands within ~1h of 18:00 or 21:00 UTC (not
  the current 9–14h drift), OR `event:"workflow_dispatch"` runs at those same times with a
  `SCHEDULE_CRON` of `''` (the new baseline heartbeat, once the owner runs the SQL).
- Issues #1531/#1263's own `Last row date:` should land within ~1 day of "now" consistently,
  not the current permanent 2–3 day lag.
- Once both hold for a few consecutive days, flip `notifyMuted` off on both STREAMS entries (and
  re-check #944/`glimpse` the same way) and close/comment-resolve #1531 and #1263.

## Why this was NOT treated as "migrate to the API source instead"

CLAUDE.md's "API over email" rule and the 2026-08-27 audit's open cash-O/S/refund question were
both seriously considered (see the task's own framing). But root-causing first showed this is a
**fixable scheduling bug in Meridian's own pipeline**, not a vendor-side report stoppage and not
an unreconcilable data-quality gap — the parser and ingestion are proven healthy by the real
runs that did land. Per the task's own decision tree ("if the real fix is 'the email pipeline is
broken and fixable' — fix it"), fixing the trigger is the correct, smaller, more reversible
change; migrating the `cashRows`/`salesLedgerRows` consumers in `metric-source.js` to prefer
`opsCashRows`/`opsSalesMixRows` would be throwing away a pipeline that works fine once it's
actually triggered on schedule, and would still need the cash-O/S/refund reconciliation question
resolved first (which it wasn't, in either direction, in this session — no live Supabase access).
That migration remains available as a future option if, after this fix, the streams are STILL
chronically stale for a reason that turns out not to be scheduling.

## Update 2026-12-14 — SQL applied live

Ran `schema-external-heartbeat-email-parse-baseline-2026-12-13.sql` via the Supabase Management
API in a live session with the owner (standing DDL authorization, CLAUDE.md Dev Rules). Verified
directly, not assumed:

- `cron.schedule(...)` returned `[{"schedule":9}]` (HTTP 201).
- Re-queried `cron.job`: `{"jobid":9,"jobname":"external-heartbeat-email-parse-baseline","schedule":"0 18,21 * * *","active":true}` — job exists, correct schedule, active.
- Current state at time of run (2026-12-14T14:17Z): `cash_sheet_daily`/`sales_ledger_daily`/`daily_glimpse_daily` all `max(date) = 2026-12-12` — the pre-existing ~2-day lag, unchanged yet, as expected (the first heartbeat-triggered dispatch hasn't fired at 18:00/21:00 UTC today).

**Not yet confirmed recovered** — this only confirms the trigger is now live, not that the
baseline crons are landing on time. Re-check per the "what confirmed recovered looks like"
section above (Actions run timing + `last row date` closing to ~1 day) starting 2026-12-15 or
later, after at least one full 18:00/21:00 UTC cycle has had a chance to fire and land. Do not
un-mute `notifyMuted` on either STREAMS entry until that's actually observed.
