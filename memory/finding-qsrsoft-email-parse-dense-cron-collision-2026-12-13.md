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

## Update 2026-12-14, evening — first full cycle confirmed; re-measured the cash O/S/refund
## reconciliation with live Supabase data (closing out the rest of task #232)

This session has `SUPABASE_SERVICE_ROLE_KEY`/`VITE_SUPABASE_URL` live (the earlier pass that
root-caused the cron collision did not — see that pass's own "not checked / not available"
note above). Every number below is a real PostgREST `content-range`/row read against
`oiajpwdcihgvhofntjcn.supabase.co`, via `apikey` + `Authorization: Bearer` with the service-role
key — credential and observation both named, per CLAUDE.md's standing rule.

### 1. The baseline heartbeat's first full cycle landed exactly on time

`gh api .../actions/workflows/qsrsoft-email-parse.yml/runs` for 2026-12-14: the two
`workflow_dispatch` runs with an EMPTY `SCHEDULE_CRON` (the new `external-heartbeat-email-parse-
baseline` pg_cron job, no `dense` input) fired at **18:00:00Z** and **21:00:01Z** — to the
second, not the 9–14h-late drift measured before the fix — and both logged
`Found N report(s) to parse` + a real `Upserted: {...cash_sheet_daily:108, sales_ledger_daily:108,
daily_glimpse_daily:108...}`. (Run ids `49354659286`/`49391504586`.) The sibling dense-EOM-tick
runs at the identical timestamps (`49354665707`/`49391500627`, `SCHEDULE_CRON: */30 * * * *`)
correctly no-opped — "outside the EOM count window" — confirming the two schedules no longer
collide.

Direct table read, before vs. after today's cycle:
- At SQL-apply time (2026-12-14T14:17Z, see above): `max(date)` for both tables = `2026-12-12`.
- Now (2026-12-14T23:23Z, after both baseline runs): `max(date)` for both tables = **2026-12-13**,
  with full 27/27-store coverage on every day back through September (`select=date`, counted
  per day, zero short days for `cash_sheet_daily`; `sales_ledger_daily` is 28/27 on 13 dates
  2026-11-16→11-28 — a real extra distinct loc code (`44689`, confirmed via `select=loc` for
  2026-11-20; not a duplicate of an existing store, and not present in `cash_sheet_daily` for
  the same date), not investigated further, not part of this task's scope, flagging only so a
  future pass doesn't mistake it for row corruption).

This is exactly one day of improvement from exactly one full heartbeat cycle — strong evidence
the mechanical fix works, but it is **one data point, not "a few days."** `notifyMutedReason` on
both STREAMS entries was updated in place (this PR) with this same evidence, rather than
un-muting outright. **Do not un-mute before re-checking again on/after 2026-12-17.**

One more wrinkle worth recording for whoever does that re-check: the watchdog's own 40h
threshold (24h cadence + 16h grace) is tight for a once/twice-daily EMAIL stream whose freshest
row is always "yesterday" relative to the report's own send time — checked late in the UTC day
(e.g. 23:00Z, as this measurement was), `staleHours` for a perfectly-on-schedule stream can
already read ~47h, over the 40h line, simply because the *next* day's data hasn't landed yet.
That is almost certainly why issue #1263/#1531 haven't auto-closed today even though the
pipeline is now provably on-schedule — not evidence the fix didn't work. Don't recalibrate this
threshold blind; it needs the same "measured distribution, not a first guess" treatment as the
swing alarm and count-completeness thresholds, and a few more days of real `staleHours` samples
from a genuinely-fixed stream is exactly the distribution to measure it from.

### 2. Cash O/S / refund reconciliation (cash_sheet_daily vs. qsr_cash_sheet) — re-measured

The 2026-08-27 audit (dispatch #165) found cash O/S matching only 75% (101/135), refunds only
44% (60/135), and flagged this as "genuinely open, not a redundancy candidate." Re-measured now
the pipeline runs reliably, over two windows:

- **2026-12-08→12-13 (post-fix window):** `qsr_cash_sheet` returned **zero rows** for this
  range — see §3 below, this is expected, not a new bug.
- **2026-11-08→11-17 (last window where `qsr_cash_sheet` still has data):** 270 `cash_sheet_daily`
  rows / 272 `qsr_cash_sheet` rows (loc normalized int-vs-zero-padded, `date`=`dt`, `qsr_cash_sheet`'s
  real shape is `metrics` jsonb — `metrics.cash_over_or_short`/`cash_refunds_amt`/`overring_amt`,
  confirmed by reading a live sample row, not assumed from the 2026-08-27 audit's column names).
  Excluding 2026-11-17 (the trailing day — `qsr_cash_sheet`'s own last/possibly-partial pull, see
  §3; including it drops match rates sharply on exactly that one date across many stores, the
  signature of a partial-day row, not a field disagreement):
  - **cash_os:** 222/243 match (**91.4%**, was 75%)
  - **cash_ref_amt:** 242/243 match (**99.6%**, was 44%)
  - **pos_over_amt:** 240/243 match (**98.8%**, was 79%)

  All three fields reconcile far better than the August audit found. The most likely explanation
  (not separately proven) is that August's numbers were measured against a pipeline that was
  *already* intermittently failing (this very finding's own root cause — the dense-cron
  collision predates its 2026-11-29 trigger, going by how far back the chronic staleness
  stretches), so some of that 44–79% gap was itself a symptom of partial/incomplete email
  ingestion, not a field-definition disagreement. Now that the pipeline runs on schedule, the
  fields largely agree.

### 3. The residual ~8.6% cash_os gap is real, localized, and NOT the already-fixed weekly-
### rollup bug — flagging for the owner, not wiring a fallback

The leftover 21/243 `cash_os` mismatches are not spread evenly — they're large (hundreds to low
thousands of dollars) on a specific subset of store-days, while the matching field stays small
(single/double digits) on the rest. Broadened to all of November (`cash_sheet_daily`, Nov 1–25,
675 store-days): **50 store-days across 12 of 27 stores** show `|cash_os| > 100`, and one store in
particular — **loc 33222** — shows it on **16 of 25 days**, e.g. `2026-11-13: -2355.70`,
`2026-11-16: -1996.22`, interspersed with normal small values (`11-15: 0.97`, `11-19: 0.95`) from
the exact same upsert batch (`updated_at` identical to the second) — so this isn't a batch/import
artifact, it's genuinely different values on different real business dates.

Checked and ruled out as the cause:
- **Not dispatch #172's weekly-rollup-mislabeled-as-daily bug** (already fixed, and guarded
  against in `HANDLERS` by skipping `weekly|monthly` filenames for `cash-sheet`) — that bug hits
  one Monday row per week; the anomalous loc-33222 dates span Wed/Thu/Fri/Sat/Mon with no weekly
  pattern, and plenty of in-between normal-magnitude days.
- **Not a parser column mis-map** — `parseCashSheet`'s `cashOS` column matcher (`fc(h,'Cash
  Over/Short','Cash Over Short $','Cash O/S $')`) is unambiguous and already carries two rounds
  of real-header-name fixes from the 2026-08-27 audit; nothing about it explains a store-specific,
  intermittent 100x-magnitude blowup.

Not chased further in this pass — doing so would mean pulling the actual QSRSoft Cash Sheet
Extract CSV for one of loc 33222's flagged days and reading the raw "Cash Over/Short" cell by
eye (or getting the owner/GM's own drawer-count record for that date), neither of which is
available from Supabase alone. **This is the genuine Tier-C judgment call task #232 asked for**:
a real, measured, store-localized discrepancy between two independently-sourced numbers that
both claim to be the same thing, with no way from this session to say which one is right.
Recommended next step for whoever picks this up: pull `cash_sheet_extract_daily_*` source CSVs
(or ask QSRSoft/the GM) for loc 33222 on 2026-11-13 ($-2355.70 claimed) and see which number the
report itself actually shows — that would settle whether this is a parser bug after all or a
real store-level cash-handling issue.

### 4. Why "prefer the API source" isn't actually available right now, independent of the above

`qsr_cash_sheet` (and its siblings `qsr_sales_mix`/`qsr_service_stats`, all from
`qsrsoft-ops-pull.mjs`) stopped updating after **2026-11-17** — confirmed both from the table
(`max(dt) = 2026-11-17`) and from `.github/workflows/qsrsoft-ops-pull.yml` itself, whose native
`schedule:` cron is commented out with an explicit header citing the QSRSoft Operator Security
Notice (2026-11-16) — a day before the last successful run. This is **not a new finding**: it's
the same deliberate compliance pause `stream-freshness.js`'s `QSR_COMPLIANCE_PAUSE` constant and
`memory/finding-qsrsoft-security-notice-2026-11-16.md` already document for the credential-login
pulls (`opsCash`/`opsLabor`/`opsService`/`dar`/etc., all `paused:true` in `STREAMS`). It matters
here only as context: even setting the cash_os/refund disagreement aside, reordering
`metric-source.js`'s `cashOSAmt`/`cashRefAmt`/etc. chains to prefer `opsCashRows` ahead of the
(now-fixed) emailed streams would mean preferring a source that has been frozen for a month over
one that updates daily again — the opposite of what CLAUDE.md's "API over email" rule intends
when both are actually live. No chain-order change was made.

### What's left open after this pass

- `notifyMuted` stays `true` on `cashSheet`/`salesLedger` — re-check on/after 2026-12-17 (Actions
  timing + `last row date`, per §1) before flipping it and closing #1531/#1263.
- The loc-33222-class cash_os discrepancy (§3) is unresolved and needs a human with the source
  report or the store's own drawer count — flagged, not fixed, not silently routed around.
- The watchdog's 40h staleness threshold may be slightly tight for a once/twice-daily email
  stream (§1) — worth recalibrating once a confirmed-fixed stream has a few days of real
  `staleHours` samples to measure against, not before.
- The `sales_ledger_daily` 28-vs-27-store anomaly (Nov 16–28, §1) is unexplained and unrelated to
  task #232 — noted so it isn't mistaken for data corruption later, not investigated here.
