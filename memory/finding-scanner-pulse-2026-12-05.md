# Finding: Scanner Pulse — "turn the Scanner from pull to push" (2026-12-05)

Owner request, verbatim: *"Turn the Scanner from pull to push. Signals' correlation engine
(Pearson/Spearman, FDR guardrails) already exists and is genuinely good — but someone has to
open the panel to see it. A 'something unusual is happening right now' push alert would close
that loop on infrastructure that's already built and paid for."* Explicitly authorized to design
and build ("love them all, you're in charge. do what you want!").

## What shipped

**`src/engine/scanner-alert.js`** (new, pure, no network/React — modeled task-for-task on
`movers-alert.js`) + a small headless effect in **`src/views/at-a-glance.js`** that runs the
Signals panel's own `scanAllPairs()` (signal-registry.js) on app load and surfaces a "🔎 Scanner
Pulse" strip on At-A-Glance — the de facto home screen — when (and only when) something has
genuinely changed since this device's last check. Deep-links (`onOpenModal('scanner')` →
`setSignalsTab('scanner')` + `goRoute('signals')`) straight into the Scanner tab for the full
numbers. 22 new tests, `src/__tests__/scanner-alert.test.js`.

## What "unusual" means here — and why it's narrower than "correlated"

`scanAllPairs()` already finds every metric pair clearing the Scanner's own effect-size floor
(`|r| >= 0.35`) AND surviving Benjamini-Hochberg FDR correction — CLAUDE.md's Signals row names
both guardrails, and this feature does **not** touch that math, re-derive a threshold, or add a
second "is this unusual" calculation. It reuses `scanAllPairs()`'s results and its own `fdrSig`
flag verbatim.

But a real business has dozens of *already-known* confirmed relationships (sales↔guest count,
OEPE↔park rate, etc.) that have been true for months. Surfacing the full FDR-confirmed list on
every home-screen load would be exactly the "number nobody acts on" CLAUDE.md's UI-voice rule
warns against — background noise with a new icon, not a push alert. So "unusual right now" is
defined as **changed since this device's last check**, via a small persisted baseline
(`buildScannerPulseSnapshot`): a pair is surfaced only if it's

- **newly confirmed** — passes both guardrails today but wasn't in the last baseline, or
- **shifted** — was already confirmed, but its Pearson r moved by at least
  `SCANNER_PULSE_SHIFT_THRESHOLD` (0.15 — the same cutoff `shouldRetire()` in signal-registry.js
  already uses to call a correlation "still meaningfully present"; not a new, independently-tuned
  number for this one surface).

A device's **first-ever run returns nothing to alert on** — it silently establishes the baseline
instead of reporting every one of a first day's confirmed pairs as "new." A wall of 15 "new"
findings on day one would look nothing like what a Scanner user watching it over time would
actually call unusual, and would train the owner to dismiss the banner on sight.

The banner text follows the standing "say the number and the decision" rule: it names both
metrics, the direction/strength (`r=+0.42`, `was +0.20`), and ends in a click straight to the
Scanner tab for the real numbers — never a bare "something changed."

## What was reused vs. built

**Reused, unmodified:**
- `scanAllPairs()`, `pearson`/`spearman`/`pValueFromR`/`benjaminiHochberg`, `SCANNER_DEFAULT_MIN_ABS_R`/
  `SCANNER_DEFAULT_ALPHA` — the entire detection engine. Called exactly as the Scanner tab calls
  it (`granularity:'daily'`, same defaults), on the same live `ds`.
- RBAC: nothing new. `ds` is already RLS-scoped to the signed-in user's `accessible_locs`
  (CLAUDE.md's RBAC section, re-confirmed 2026-10-16) exactly the way the Scanner tab's own
  district-wide sweep already is — a GM's `ds` contains only their store's rows regardless of
  `scopeLoc`. The banner is additionally gated on `perm('analytics.store')` (the same permission
  key `panel-registry.js` requires for the Signals route itself), so a role that can't open
  Signals never sees a Scanner Pulse banner it couldn't click through on.
- `shouldRetire()`'s 0.15 threshold, borrowed for `SCANNER_PULSE_SHIFT_THRESHOLD` rather than
  invented fresh.

**Built, new:**
- `src/engine/scanner-alert.js` — `buildScannerPulseSnapshot`, `diffScannerPulse`,
  `describeScannerPulseRow`, `scannerPulseContent`. Pure decision/formatting layer only; zero new
  math.
- The At-A-Glance effect + banner, dynamic-imported (not a static import) so signal-registry.js's
  ~1200 lines of Signals-only machinery don't load into AtAGlance's own lazy chunk on every visit
  — only when the effect actually runs, and shared with Signals' own already-built chunk via
  Vite's normal chunk de-duplication.
- The `scanner` `onOpenModal` deep-link branch (App.js), same pattern as the existing
  `'signals'`/`'corr-explorer'` tab-lift branches.

**No new Supabase schema.** The per-device baseline persists through the *existing*
`user_settings` table (key `scanner_pulse_snapshot`), via `loadUserSetting`/the
`readBlobLocal`+`pushBlob` "local-first, cloud newer-wins" pattern `blob-sync.js` already
established for Model Assignment/Dialed-In — not a new table, not a new sync mechanism.

## How "push" is actually delivered — and the one explicit scope cut

This is an **in-app surfacing mechanism**, not a phone/browser push notification, and that's a
deliberate scope cut, not an oversight. **Checked, not assumed:** this codebase genuinely does
have real outbound push infrastructure already — `src/lib/push-subscribe.js`,
`scripts/lib/webpush-notify.mjs` (Web Push + VAPID), `scripts/lib/resend-notify.mjs` (email via
Resend), and a full generalized framework on top of them:
`src/engine/app-notifications.js` + `supabase/schema-app-notifications.sql`'s `app_notifications`
table + `scripts/lib/app-notification-delivery.mjs`'s `deliverAppNotification()`
(RBAC/`target_roles`/`accessible_locs`-scoped). **Task #91's Movers Alerts
(`src/engine/movers-alert.js` + `scripts/movers-alert-run.mjs`) is the live, working precedent**
for exactly this shape of feature — a pure "evaluate" function in front of a measurement, fired
by a scheduled/triggered GitHub Action script, inserted into `app_notifications`, delivered as
real push + email.

**Why Scanner Pulse doesn't plug into that pipeline today:** `deliverAppNotification()` and every
existing producer that reaches it run **server-side** (a Node pull script with a service-role
Supabase client), because real push/email delivery needs secrets (`VAPID_PRIVATE_KEY`,
`RESEND_API_KEY`) that must never ship client-side. Movers Alerts can run server-side cheaply
because its one input (`qsr_daily_activity_rollup`) is a single table a Node script reads
directly. The Scanner's `ds`, by contrast, is a client-side aggregate built from ~15 different
loaders/parsers (`laborRows`, `opsRows`, `ctrlRows`, `glimpseRows`, `salesLedgerRows`,
`qsrActSummaryRows`, `cashRows`, `weatherRows`, `pmixRows`, `schedRows`, `fobRows`, `smgFullscale`,
`smgVoicePerf`, `complianceAuditDailyRows`, `scheduleVarianceDailyRows`, `orgEventRows`, ...) that
only the browser app currently knows how to assemble. Reimplementing that assembly inside a Node
script to run `scanAllPairs()` server-side would be a genuinely large, separate data-pipeline
undertaking — not a reuse of existing infrastructure, and not what this dispatch's "do not build
new outbound-delivery infrastructure from scratch" guardrail was asking for. So: **real phone/
email push for Scanner Pulse is an open question, not something I decided against building — it
needs either (a) a server-side `ds` assembly (large, its own project) or (b) a client-side insert
into `app_notifications` with `notify_push`/`notify_email` left `false`** (a client insert alone
triggers no delivery — there's no Edge Function/trigger wired to `app_notifications` INSERT
today, confirmed by grepping `supabase/functions/` for any reference to that table). Option (b) —
writing a bell-only row via the already-client-safe `insertAppNotifications()` (the same function
`notifyPanelOwners()` already uses from the client, for a different feature) — is a genuinely
cheap, low-risk follow-on that would make a finding persist into the NotificationBell across
devices/sessions even if the user never opens At-A-Glance that day. I deliberately did **not**
build it in this pass to keep this PR's blast radius to the one screen the task asked for and
avoid a second place this logic could drift from the pure `scanner-alert.js` module; flagging it
here as the natural Phase 2 rather than deciding it silently.

## Known limitations (stated plainly, not hidden)

- **This is "surfaced the next time you open the app," not proactive.** Nothing runs when the app
  isn't open. A genuinely proactive push (phone buzzes with no app open) needs the server-side
  path above.
- **One device's baseline is one device's baseline.** `user_settings` is per-user, but
  `pushBlob`'s "newer wins" merge means a user who checks on their phone and then their laptop the
  same day won't get a duplicate finding re-reported — intentional (it's the SAME `blob-sync.js`
  cross-device discipline Model Assignment/Dialed-In already use) but worth knowing: this is "per
  user," not "per device."
- **No decay/retirement wired to this baseline.** A pair that goes from confirmed to unconfirmed
  and back is treated as the SAME continuous relationship for the "newly confirmed" check (it was
  dropped from `confirmed`, so a later re-confirmation reads as newly-confirmed again) — this
  mirrors `shouldRetire()`'s own existing single-signal retirement logic rather than adding a
  second, parallel decay concept.
- **Only the home screen (At-A-Glance), not Morning Brief.** At-A-Glance was the better fit: it's
  already the de facto home screen (CLAUDE.md's UI section calls it exactly that), already hosts
  the "render nothing when healthy" `worstStream()` banner and the Movers strip this feature's
  render style is modeled on, and — unlike Morning Brief — isn't itself gated behind "altitude !==
  'district'" (Morning Brief is store/patch-only per `curated-home.js`'s `shouldShowMorningBrief`),
  so putting it there would have hidden the feature from DO/VP/owner roles entirely.

## Verification

- `npm test` (new file): `src/__tests__/scanner-alert.test.js`, 22/22 passing — cold start,
  steady-state silence, newly-confirmed, shifted (including a float-boundary case and a sign
  flip), and the capped/combined banner text.
- `npm run build`: clean. Eager payload budget: 745.22 KB gzip / 850 KB (104.78 KB headroom) —
  unchanged in kind from before this change; `signal-registry.js`/`correlation-stats.js`/
  `scanner-alert.js` are dynamic-imported from `at-a-glance.js`, not statically imported, so they
  do not add to AtAGlance's own eagerly-loaded lazy chunk weight, only to a chunk fetched if/when
  the effect runs (already fetched anyway by anyone who has opened Signals this session, via
  Vite's shared-chunk de-duplication).
- Full suite: see this PR's own description for the exact pass/fail count run on this branch (some
  timeouts under concurrent-sandbox load are expected per CLAUDE.md's own standing note and were
  re-run in isolation to confirm they're contention flakes, not real regressions, before this file
  was written).

## Open questions for the owner (not decided unilaterally)

1. **Should Scanner Pulse also write into the `app_notifications` bell** (client-side insert,
   `notify_push:false, notify_email:false` since real delivery needs the server-side path above)?
   Cheap, reuses an existing client-safe function, makes a finding visible in the bell across
   sessions even without opening At-A-Glance. Not built here — flagged per this dispatch's own
   "don't build new delivery infra, write it up instead" instruction, even though this option
   adds no NEW infra (it's the existing bell), because it's still a product decision (what shows
   in the bell, for whom) worth a sentence of sign-off rather than a silent add.
2. **True server-side push/email for Scanner findings** is possible but means building a Node-side
   assembly of (a meaningful subset of) `ds` from Supabase directly — genuinely the scope of a
   separate project, not a follow-on to this PR. Flagged, not started.
