# LifeLenz DAR live staleness (2026-12-13) — root cause, fix, and a bigger sweep finding

Owner report (live production, ~8:03pm CST / ~02:03 UTC 2026-12-13): Live Ops' per-store
detail banner showed LifeLenz DAR — currently the PRIMARY source for intraday hour-slot
metrics (Product Sales, OEPE, R2P, KVS, Labor %, TPPH) while QSRSoft's own DAR pull stays
paused for compliance (`memory/finding-qsrsoft-security-notice-2026-11-16.md`) — stuck on
data pulled "only once early this morning."

## Root cause #1 — the real gap

`lifelenz-dar-pull.yml`'s own cron (`5 * * * *`, intended to fire 24×/day) does not
actually fire anywhere near that often. Measured directly off the GitHub Actions API
(`.../actions/workflows/421938017/runs`, grouped by day, `event=schedule` only):

| date | scheduled runs that actually fired |
|---|---|
| 2026-12-08 | 2 |
| 2026-12-09 | 2 |
| 2026-12-10 | 1 |
| 2026-12-11 | 2 |
| 2026-12-12 | **1** |

The last scheduled run before the owner's report was `2026-12-12T12:11:26Z` — nothing fired
again for the rest of that UTC day, a real ~14h gap by the time of the report.

**This is not specific to this one workflow.** The same measurement against "SAGE
Scheduled Prompts" (`sage-run.yml`, cron `0 * * * *`, also intended to fire 24×/day) shows
the identical pattern (1-4 actual runs/day for weeks). This matches GitHub's own documented
behavior — scheduled (`cron:`) triggers are best-effort and can be silently dropped under
platform load — and this repo is unusually exposed to it: 50+ workflows carry a
`schedule:` trigger, many clustered at the same top-of-hour/half-hour minutes. No code
fix in this repo changes GitHub's own scheduler; the mitigation that already exists for
this class of failure is the safety net below, which turned out to be broken for this
specific stream.

## Root cause #2 — the safety net had a false-positive bug that hid the real outage

`scripts/scheduled-pull-watchdog.mjs` (`scheduled-pull-watchdog.yml`, every 2h) is supposed
to catch exactly a "should have run by now and didn't" gap, read the data directly, and
retrigger. For `lifelenzDar` it had been doing so, on paper, since 2026-11-17 — **but it
was keyed on the wrong column.**

- `src/engine/stream-freshness.js`'s `STREAMS` entry for `lifelenzDar` read
  `dateField: 'dt'`. `scripts/lib/scheduled-pull-registry.mjs`'s matching entry read
  `dateCol: 'dt'`.
- `lifelenz_dar.dt` (`supabase/schema-lifelenz-dar.sql`) is a **`date` column** — a derived
  business-date LABEL (4am Central cutover), the same value for all 24 hourly rows of a
  business day. It is the right column to JOIN/display by; it is not a timestamp of when
  anything was last written.
- The 2026-12-02 fix that gave this stream its own hourly cadence
  (`cadenceHours:1, watchdogGraceHours: CRIT_GRACE_HOURS` → a 4h threshold) never also
  switched the date column away from `dt`. Parsed as that day's midnight UTC,
  `staleHours = now − midnight(dt)` climbs from ~0 to >24h over the course of every single
  day **regardless of whether the pull ran that hour** — so this stream reads >4h "stale"
  for roughly 20 of every 24 hours even when running exactly on schedule.

Measured directly (`node -e` against the real exported function, `now='2026-12-13T02:04Z'`,
`dt='2026-12-12'` — the correct business date for a perfectly on-time pull):

```
computeStalenessFromHours('2026-12-12', 1, now, 3)
  → { staleHours: 26.07, isStale: true, thresholdHours: 4 }
```

**Consequence, confirmed live:** GitHub issue **#2114** ("🟡 Scheduled pull may be stale:
LifeLenz DAR") has been open continuously since **2026-12-02**, with **516 comments**
— the watchdog escalating on essentially every one of its 2-hourly cycles, forever, with
**zero throttle and zero push notification**. Reading the comment trail end to end, the
stream really did go fully dark for a genuine ~8 days (`Last row date: 2026-12-02`, stuck,
through the 2026-12-10 comment); after that it moved forward whenever the under-firing
cron happened to land, but the false-positive math kept flagging it "stale" even on the
days it was fine, so the one real outage was indistinguishable from 11 days of noise. That
is exactly why nobody was told about today's real gap either — the issue had already cried
wolf hundreds of times with nobody watching.

## Fix

1. **`src/engine/stream-freshness.js`** — `lifelenzDar`'s `dateField` changed from `'dt'` to
   `'updatedAt'` (the camelCased `updated_at`, a real `timestamptz` the pull script sets to
   `now()` on every row of every run — already mapped onto every row by
   `src/lib/supabase.js`'s `loadLifeLenzDar()`, just never read by the freshness check).
2. **`scripts/lib/scheduled-pull-registry.mjs`** — `lifelenzDar.dateCol` changed from `'dt'`
   to `'updated_at'`, same reasoning, same fix pattern as the `lifelenz` (schedule) entry's
   own 2026-11-30 `updated_at` fix a few lines above it in the same file.
3. **Regression tests** pin both: `src/__tests__/stream-freshness.test.js` and
   `src/__tests__/scheduled-pull-registry.test.js` now assert the real field names directly,
   plus a dedicated test proving a fresh `updatedAt` next to a stale-looking `dt` reads
   `'ok'` (the exact shape a real on-schedule row has mid-business-day) — so a future revert
   back to `dt` fails loudly instead of silently reintroducing this.
4. **Backfilled the real gap** — manually dispatched `lifelenz-dar-pull.yml` with
   `lookback_hours=24`. Confirmed live in the job's own log: `data is 16.3h old (error
   threshold: 8h)` at start, `✓ 672 row(s) saved across 28/28 stores`, window
   `2026-12-12T01:00Z → 2026-12-13T01:00Z`, 28/28 schedules touched. The gap is closed.

## Fix #2 — the watchdog's escalation path had no throttle and no push notification at all

Independent of the dateCol bug, `scheduled-pull-watchdog.mjs`'s escalation path had two
structural gaps that `sync-failure-watch.yml` (the OTHER half of this repo's sync-failure
coverage) already solved for its own failure mode years ago:

- **No comment throttle.** Every 2-hourly detection cycle on an already-open issue posted a
  fresh comment, forever, for as long as the stream stayed stale. Measured: issue **#1531**
  (Cash Sheet email) has **1676 comments**, open since 2026-10-22; issue **#1263** (Sales
  Ledger email) has **1776 comments**, open since 2026-09-15.
- **No push notification of any kind.** `sync-failure-watch.yml` sends email+SMS via Resend
  the moment a *workflow run* fails; this watchdog's "data never showed up at all" failure
  mode had no equivalent — a silently-stale stream was "covered" by an open GitHub issue,
  but nobody was ever actually told.

Added, mirroring `sync-failure-watch.yml`'s own design exactly:
- A `NOTIFY_THROTTLE_HOURS` (default 12h) comment throttle on continued escalation — reads
  the open issue's comments (`listIssueComments`, one GET, no pagination needed since only
  the newest comment's timestamp matters) and skips commenting/notifying again until that
  window has passed. A missing/unreadable throttle signal reads as "not throttled" (NaN
  comparison), preserving the pre-fix "just comment" behavior rather than ever going silent.
- Immediate email+SMS on first detection (new issue), matching a genuine failure's urgency.
- Throttled email-only (no repeat SMS) on continued escalation past the throttle window.
- Reuses `scripts/lib/resend-notify.mjs`'s `postResend`/`EMAIL_TO`/`SMS_TO` directly (this
  script already has a checkout+npm step, unlike `sync-failure-watch.yml`'s bare
  `github-script` job, so there is no reason to duplicate the Resend call a second time).
- `scheduled-pull-watchdog.yml` now passes `RESEND_API_KEY` through.
- Tests added: first-detection sends email+SMS; continued escalation past the throttle
  comments and sends email-only; continued staleness within the throttle window does
  neither; a stale-but-older first comment doesn't mask a fresher one still inside the
  window (guards against reading the wrong comment).

## Flagged for follow-up — NOT fixed in this pass

The broader sweep (live `scheduled-pull-watchdog.mjs --debug` run, 2026-12-13T02:10 UTC,
31 streams checked) found **three more streams in the exact same "escalating with nobody
told" state**, none of which are the `dt`/hour-cadence bug above (they're correctly
daily-cadence) — these are real, ongoing pipeline problems that deserve their own
dedicated investigation, not a same-PR fix bolted onto an unrelated root cause:

| Stream | Issue | Open since | Comments | Current staleness (2026-12-13, threshold 40h) |
|---|---|---|---|---|
| Cash Sheet (email) | #1531 | 2026-10-22 | 1676 | ~50h, has NEVER dropped back under threshold since opening |
| Sales Ledger (email) | #1263 | 2026-09-15 | 1776 | ~50h, same pattern |
| Daily Glimpse (email) | #2301 | 2026-12-10 | 24+ | ~74h at last measurement |
| QSRSoft MCP (Time Slice Summary) | #2329 | 2026-12-11 | 67 | ~74h at last measurement |

All four write via workflows that themselves report `conclusion: success` on schedule
(`qsrsoft-email-parse.yml`, `qsrsoft-mcp-pull.yml`) — this is the "ran clean, wrote nothing"
failure mode CLAUDE.md's own Dev Rules call out, not a workflow-run failure
`sync-failure-watch.yml` would catch. Cash Sheet/Sales Ledger in particular have been
*chronically* (not permanently-dead, not fully-healthy) stale for 2-3 months, hovering
50-75h against a 40h threshold without ever recovering — worth a dedicated look at
`qsrsoft-email-parse.mjs` and the upstream Apps Script/Edge Function pipeline to find out
whether the underlying emailed reports themselves are landing late, landing incomplete, or
not landing at all. (CLAUDE.md's own `memory/audit-emailed-stream-redundancy-2026-08-27.md`
already found these two streams' fields reconcile poorly, 44-79%, against their API-pulled
siblings — this chronic staleness may be a related or even causative symptom, not
necessarily a brand-new problem.) QSRSoft MCP (Time Slice Summary) is newer (shipped
2026-11-16) and worth a first look at `qsrsoft-mcp-pull.mjs`'s own job logs.

The notification/throttle fix above now covers all three the same way it covers
`lifelenzDar` going forward — the owner will actually be told the next time any of these
cross back into "genuinely stale, not throttled noise" territory, which they are not
today only because this PR's own merge resets nothing about their underlying data gaps.

## Files changed
- `src/engine/stream-freshness.js` — `lifelenzDar.dateField` fix + comment.
- `scripts/lib/scheduled-pull-registry.mjs` — `lifelenzDar.dateCol` fix + comment.
- `scripts/scheduled-pull-watchdog.mjs` — throttle + notify.
- `.github/workflows/scheduled-pull-watchdog.yml` — `RESEND_API_KEY` env + comment.
- `src/__tests__/stream-freshness.test.js`,
  `src/__tests__/stream-freshness-stale-age-text-2026-12-10.test.js`,
  `src/__tests__/scheduled-pull-registry.test.js`,
  `src/__tests__/scheduled-pull-watchdog.test.js` — updated/new tests.
