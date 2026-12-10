---
name: project-weekly-platform-digest
description: "Weekly 'state of the platform' email (owner-liked suggestion, coordinator, live session, 2026-12-10): one rollup of Stream Health, Crash Reporting, and a new bundle-size-over-time log, instead of checking each separately. Documents the digest's content/cadence/delivery mechanism and the bundle-size-log format."
metadata:
  node_type: memory
  type: project
scope: tenant
sensitivity: open
---

# Weekly Platform Digest (2026-12-10)

## What this is

A single weekly email instead of three separate manual checks (Stream Health panel, Crash
Reporting's DevDashboard card, and the one-shot build-budget printout). Not a new monitoring
system — every number it reports already exists somewhere in the app; this only rolls the
highlights of each into one message, on a schedule, the same way the existing EOM Digest and
Weekly Cycle Digest already roll up their own domains.

## Content

1. **Stream Health — worst/stalest streams.** Reuses `scripts/scheduled-pull-watchdog.mjs`'s own
   `checkStream()`/`fetchLatestDate()` (the exact staleness math the watchdog uses to decide
   whether to retrigger a workflow) with `dryRun: true` — no GitHub calls, no token needed, and
   it is the SAME verdict the in-app Stream Health panel and the watchdog itself would give, not
   a second computation. Shows the 5 stalest non-paused streams, plus a one-line
   checked/stale/paused tally. Paused streams (the QSRSoft Operator Security Notice compliance
   pause — see CLAUDE.md) are excluded from the "stale" count entirely, same as everywhere else
   in the app that reads this flag.
2. **Crash Reports — count + top error, not every crash.** Reads `runtime_error_reports`
   directly (service-role, bypasses its admin-only RLS the same way every other script in this
   repo already does). `occurrence_count` is a LIFETIME dedup counter, not a per-week tally (see
   `supabase/schema-runtime-error-reports.sql`) — there is no per-occurrence log to sum over a
   window, so "this week" is scoped to which distinct bugs were SEEN at least once in the last 7
   days (`last_seen_at`), and the "top error" is the highest lifetime `occurrence_count` among
   those. This is a documented proxy, not an exact weekly count — stated plainly in the code
   comment so nobody later treats it as more precise than it is.
3. **Bundle-size trend** — see the log format below. Flags `warn`/`crit` when headroom under the
   850 KB budget drops low OR the chunk has crept meaningfully since the oldest recorded week,
   whichever is worse.
4. **Least-used panels — included only if real data exists, omitted gracefully if not.** Reads a
   table named `app_panel_sessions` (columns guessed as `panel_id`/`opened_at` — that table is a
   SEPARATE, in-flight PR as of this writing and this digest does not own its schema). Any
   error — missing table, or a real table with different column names — omits the section
   entirely: no header, no placeholder, just absent. **If/when that PR lands with different
   column names, update `scripts/lib/platform-digest.mjs`'s `summarizeLeastUsedPanels()` — the
   two string literals `'app_panel_sessions'` and `'panel_id,opened_at'` are the only things that
   need to change.**

Every section degrades independently and gracefully: Stream Health always renders (even with
zero real data it reports the honest "no usable date on file" verdict rather than a crash);
Crash Reports and Bundle Size each render a real "not available yet" line (not a silent gap, not
a fabricated zero) if their data source isn't reachable; Least-Used Panels is the only section
that can disappear entirely, because (per the task's own framing) a table that doesn't exist yet
is not a finding to report, it's a feature to omit cleanly.

## Bundle-size history log

**Format:** `memory/bundle-size-history.jsonl` — one JSON object per line, oldest first:

```json
{"date":"2026-12-10","buildId":"a1b2c3d","eagerKB":786.63,"entryKB":479.18,"budgetKB":850}
```

- `date` — UTC date the entry was recorded (once a week, by the digest workflow — not per build,
  per PR, or per Node-version matrix leg).
- `buildId` — the commit's short SHA (`GITHUB_SHA` in CI, `git rev-parse --short HEAD` locally).
- `eagerKB`/`entryKB`/`budgetKB` — the SAME numbers `scripts/check-bundle-budget.mjs`'s CI gate
  already prints on every build (entry chunk + every `<link rel="modulepreload">` chunk,
  gzip'd), just recorded over time instead of only ever shown as the current snapshot.

**Why a flat JSONL file, not a table or a dashboard:** the ask is "is the trend going the wrong
direction," not a full analytics system. A committed file needs no new Supabase schema, no RLS,
and — because it lives under `memory/`, which `vercel.json`'s `ignoreCommand` already excludes
from the production-build diff — a bot-only weekly commit to it never spends one of the project's
Vercel deployments. One line a week is also nowhere near enough volume to need anything fancier;
recalibrate if that ever stops being true.

**Why NOT touched the per-build CI gate:** `scripts/check-bundle-budget.mjs` runs on every PR,
twice (once per Node-version matrix leg in `ci.yml`), and is the one script that fails a PR's
build if the eager payload regresses. Writing the log from inside that script (once per PR, per
matrix leg, across however many of the ~100 live branches this repo tends to carry at once —
see CLAUDE.md's own deploy-budget numbers) would turn one committed file into a merge-conflict
magnet for no benefit; a once-a-week number is already dense enough to show a creeping trend.
Instead, parsing logic was pulled into a new, pure, independently-testable
`scripts/lib/bundle-budget-parse.mjs` that BOTH `check-bundle-budget.mjs` (unchanged — still its
own copy, deliberately not refactored to import this, to keep zero risk to that safety-critical
gate) and the new `scripts/record-bundle-size.mjs` (the weekly logger, which runs its own
separate `npx vite build` once a week) apply the same parsing rules from.

**Thresholds** (`scripts/lib/bundle-size-history.mjs`'s `DEFAULT_WARN_HEADROOM_KB`/
`DEFAULT_CRIT_HEADROOM_KB`/`DEFAULT_CREEP_WARN_KB`) are first-pass reasoned defaults, explicitly
labeled as such in the code — same posture as `scheduled-pull-watchdog.mjs`'s own `GRACE_HOURS`
comment ("a reasoned default... recalibrate once this watchdog has accumulated real detections
to compare against"). There is no history yet to measure a real distribution from; recalibrate
once there is.

## Delivery mechanism

Reuses the SAME pattern `scripts/eom-digest-send.mjs`/`scripts/weekly-cycle-digest-send.mjs`
already use — a GitHub Action running a Node script that posts through
`scripts/lib/resend-notify.mjs`'s `postResend()` — NOT the SAGE scheduled-prompt/`sage-chat`
pattern. Reasoning: this digest is a deterministic rollup of existing tables/logic, not an
AI-synthesized answer to a stored prompt, so the simpler, already-established digest-script
pattern fits better than routing it through an LLM call it doesn't need.

- **Workflow:** `.github/workflows/weekly-platform-digest.yml` — cron `17 13 * * 1` (Monday
  13:17 UTC, off the top of the hour). Two steps in order: (1) `scripts/record-bundle-size.mjs`
  builds the app and appends one line to the committed log, then a `git commit`/`git push`
  mirroring `qsrsoft-kb-analyze.yml`'s existing "commit the result back" pattern (`[skip ci]` in
  the commit message, same as that workflow, so the bot's own push never re-triggers CI); (2)
  `scripts/weekly-platform-digest-send.mjs` reads that freshly-updated log plus Stream Health and
  Crash Reports straight from Supabase, and sends the email.
- **Recipients:** real per-user opt-in via `email_digest_subscriptions` (digest_key
  `platform_health_digest`, added to `src/engine/email-digest-catalog.js` for UI consistency
  with every other scheduled digest), falling back to `EMAIL_TO` (the owner) when nobody has
  subscribed yet — identical fallback to every sibling digest.
- **Safety gate respected, not widened:** every actual Resend send still goes through
  `resend-notify.mjs`'s `EMAIL_DIGESTS_OWNER_ONLY_GATE`/`gateRecipients()` — the owner-stated
  "only email me for now" gate (2026-12-07). This digest adds nothing new here; it was built to
  honor the existing gate, not to ask for it to be lifted.
- **Watched for silent failure**, same as every other scheduled workflow: `"Weekly Platform
  Digest"` is in `.github/workflows/sync-failure-watch.yml`'s watched-workflows list
  (`src/__tests__/sync-failure-watch.test.js` enforces this both ways — it would have failed the
  suite if this were left out).

## What was deliberately left out of scope

- **No new in-app panel.** The ask was for a push digest, not a fourth place to go look — Stream
  Health and the DevDashboard Crash Reports card stay the live, interactive sources; this digest
  only summarizes them on a cadence.
- **No "The Pass" artifact integration.** The brief named `claude.ai/artifact/...` "Ops & Digest"
  tab / "Daily Digest" section as a possible home for this, but flagged that it needs that
  artifact's URL and the `ArtifactData` tool to write to. This session was not handed that URL, so
  this is purely an in-repo/email feature; wiring a copy of this weekly rollup into that board is
  a follow-on for whoever has it.
- **No widened email recipient list.** Per the scope guardrail — see "Safety gate respected"
  above.
