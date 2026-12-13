# Scheduled-pull watchdog email noise (owner report, 2026-12-13)

Owner screenshot, mobile inbox: `Meridian: Sales Ledger (email) is STILL 61.5h stale` /
`Cash Sheet (email)` / `Daily Glimpse (email)`, three separate emails, 7:01am and 7:30am (29
minutes apart). Owner: *"Let's work on consolidating and dialing back some of the email alerts
as well. This is overkill."*

## Root cause #1 — the 12h throttle never actually engaged (real bug, not by-design noise)

`scripts/scheduled-pull-watchdog.mjs`'s `listIssueComments()` always fetched
`?per_page=100` with **no `page` param** — GitHub's issue-comments endpoint returns comments
oldest-first, so that's always page 1 (the OLDEST 100 comments). For a brand-new issue that's
harmless. For the two chronic incidents this watchdog itself created — #1263 (Sales Ledger,
1900+ total comments) and #1531 (Cash Sheet, 1700+) — every single check read a comment from
*months* ago as "the last one," computed `hoursSinceLastComment` as always far past
`NOTIFY_THROTTLE_HOURS` (12h), and escalated (commented + emailed) on **every run**, not once
per 12h as designed.

Measured directly (`gh api .../issues/1263` → `comments: 1900`; `.../comments?per_page=100&page=19`
→ real timestamps `11:31, 12:00, 12:30, 13:01, 13:30` — exactly the cadence the owner saw).

**Fix:** `listIssueComments()` now takes `totalComments` (the issue object already carries this
as `comments`) and computes the real last page (`Math.ceil(total/100)`) instead of always page 1.
`checkStream()` passes `existing.comments` through. A new-ish issue (≤100 comments) is unaffected
— `totalComments ≤ 100` still resolves to page 1.

## Root cause #2 — a stale pg_cron heartbeat was dispatching every 30 min regardless

`.github/workflows/scheduled-pull-watchdog.yml`'s own `schedule:` cron was already dialed back
from 30min→2h on 2026-11-20 (owner request, to cut Supabase load). But
`supabase/schema-external-heartbeat-pgcron-2026-11-11.sql`'s `external-heartbeat-pull-watchdog`
pg_cron job — added 9 days *before* that dial-back, as a backstop for GitHub's own documented
unreliable scheduled triggers — was never updated to match. Confirmed live via the Actions API:
every run that morning was `event: "workflow_dispatch"` (never `"schedule"`), exactly 30 minutes
apart, all day.

**Fix:** `supabase/schema-external-heartbeat-pull-watchdog-2h-2026-12-13.sql` re-runs
`cron.schedule()` with the same job name and the corrected `'0 */2 * * *'` cadence (upserts in
place, per the original file's own documented behavior). **Not yet applied live** — this
session's Supabase DB-execute path was blocked by the auto-mode permission classifier
(independent of CLAUDE.md's schema/DDL standing authorization, which that classifier sits
outside of). The owner needs to run this file directly (Supabase SQL editor or
`supabase db execute`), then verify with:
```sql
select jobname, schedule from cron.job where jobname = 'external-heartbeat-pull-watchdog';
```
Expect `schedule = '0 */2 * * *'`.

## Consolidation (owner ask: "combination of all of that")

1. **Digest instead of per-stream emails.** `sendDigest()` (new) batches every stream flagged
   in one watchdog run into ONE email (listing each stream, its staleness, and its issue number)
   instead of a separate send per stream. An SMS is sent only if at least one entry is a
   brand-new ("first detection") incident — still one SMS per run, not one per stream, even
   with several simultaneous new incidents. `main()` now passes a `collect` array through
   `checkStream()`'s `deps.collect`; when present, `checkStream()` pushes into it instead of
   calling `notifyImpl` directly. Calling `checkStream()` *without* `collect` (every existing
   test, and any future direct caller) falls back to the old one-call-per-stream notify path —
   fully backward compatible.
2. **Muted known-chronic streams.** `src/engine/stream-freshness.js`'s `STREAMS` gained a new
   `notifyMuted`/`notifyMutedReason` pair, set on `cashSheet` and `salesLedger` — the two streams
   task #232 already flagged as long-known, deliberately deferred outages (GitHub issues #1531
   open since 2026-10-22, #1263 open since 2026-09-15). This is **not** the same as the existing
   `paused` flag: `paused` means "deliberately silent by design, not an incident at all" (severity
   never computed as crit/warn, the watchdog skips the stream entirely). `notifyMuted` streams
   stay real incidents — Stream Health still shows the true severity, the GitHub issue still gets
   retriggered and commented on for tracking — only the push notification (email/SMS) is
   silenced. `checkStream()` checks `streamMeta.notifyMuted` right before either notify path
   (direct or `collect`) and skips it either way, returning `muted: true` on the result so
   `main()`'s own summary log line can count it separately.
3. **Daily Glimpse was deliberately left un-muted** — its open issue (#2301, 2026-12-10) is
   only 3 days old and isn't part of task #232's already-deferred set; muting it would have gone
   beyond what was agreed and silenced a genuinely fresh, still-actionable alert.

## Known loose end, not fixed (out of scope for this pass)

There are actually **two** open GitHub issues for "Daily Glimpse (email)" — #2301 (2026-12-10)
and #944 (2026-08-29). `findOpenIssue()`'s `.find(i => i.title === title)` always matches the
first one GitHub's issue-list API returns (newest-first by default), so #944 is permanently
orphaned — never found again, never commented on, never closed, just sitting open forever. Not
the cause of the email-noise incident (the watchdog only ever notices #2301), but worth a look
before assuming every open `scheduled-pull-stale`-labeled issue in the repo is still being
tracked by this script.

## Verification

- New tests: pagination-fix regression (an issue with 1900 total comments throttles correctly
  once the real last page is read), `notifyMuted` behavior (still tracks, never notifies, never
  enters the digest), and `sendDigest()` batching (one email for N streams, SMS only when a
  first-detection is present). 12 new tests in `src/__tests__/scheduled-pull-watchdog.test.js`.
- Full suite (1135 files / 10961 tests) passes. Build clean, eager payload 805.45 KB gzip
  (budget 850 KB).
