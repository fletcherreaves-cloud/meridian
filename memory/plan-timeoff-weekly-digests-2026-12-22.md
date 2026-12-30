# Time Off weekly coverage digests (v6.306, 2026-12-22)

Owner, 2026-12-21: approved "send a short weekly coverage digest to each GM (pending requests, who's off next week, low
balances), so approvals don't stall", added "probably should roll ups to above gms as well so everyone who needs to know
has the info they need". Decisions the same day: emailed by default, opt-out in each person's notification settings,
sent Monday 8am Central (moved from 6am).

## What shipped (code only; nothing applied, deployed or scheduled live by this PR)

| Piece | Where |
|---|---|
| Pure rules: who gets one, scope, per-store picture, ranking, gate wrapper, the email | `src/engine/time-off-digest.js` |
| Database reads (service role) | `scripts/lib/timeoff-digest-io.mjs` (+ `pageAll` now exported from `timeoff-comms-io.mjs`) |
| The run: window, once-a-week guard, gate, throttle, send, log | `scripts/timeoff-coverage-digest.mjs` |
| Schedule | `.github/workflows/time-off-coverage-digest.yml` ("Time Off Weekly Coverage Digest"), watched in `sync-failure-watch.yml`, catalogued in `src/engine/pull-catalog.js` |
| Opt-out switch | `TimeOffProfileScreen` in `src/views/time-off.js` (key `coverageEmail` in user_settings `timeoff_notif_prefs`) |
| Full-app route to that switch | header "Notifications" button in `TimeOffPanel` (only when not inside the Time Off only shell) |
| Deep links | `?panel=time-off&tab=approvals` / `tab=calendar` (`timeOffDeepLinkTab`) |
| Tests | `src/__tests__/timeoff-coverage-digest-2026-12-22.test.js` (engine + the real script end to end on `fake-comms-db.js`) |

No SQL. `email_log.kind` already allows `'digest'` (v6.303 schema); everything else read already exists.

## Design + defaults chosen (owner to confirm the starred ones)

- **Who.** Live profiles (not disabled / merged / `is_test`) with role `gm`, `area_supervisor`, `om`, `do`, `vp`.
  Stores = `profiles.accessible_locs`, the same field `public.my_locs()` scopes every Time Off table by, so a digest
  never shows a store the person can't open. Office (99999) and states Time Off is off for
  (`time_off_policies.enabled_states`, Oklahoma only today) are dropped. A non-admin with NULL `accessible_locs` has no
  stores (same as `my_locs()`), so gets nothing: the run log reports them as `no_stores`.
  Format follows store count, not role: 1 store -> store email, 2+ -> ONE roll-up, worst stores first.
- **admin/owner/office staff: off unless picked** (v6.307, owner 2026-12-22: "give it as an option in settings").
  Time Off > Communications > Settings > Weekly coverage email > "Also send it to" saves
  `time_off_comm_settings.coverage_extra_recipient_ids`. Owners, admins and Time Off super admins picked there get a
  roll-up of every enabled store; any other picked person only their own `accessible_locs`. It replaced the
  `TIMEOFF_DIGEST_INCLUDE_ADMINS` repo variable, which could not cover an office-staff super admin.
- **Waiting on you** = the request's ACTIVE approval step (`step_order = current_step`) names the reader. Other pending
  requests at the store are listed with who they are waiting on. A reader's own request is never in their list.
  "How long" = since the request was submitted. **\* Over 72h is flagged "over 3 days"** (`STALE_PENDING_HOURS`, the
  same 72h line Reports > Manager Response Time uses) and ranks the store first.
- **Who's off**: approved only, Monday-Sunday this week and next (Chicago calendar).
- **Overlaps**: `overlappingAbsencesReport` (2+ approved people off the same day at one store) over those two weeks.
  Not reimplemented.
- **Low balance** = `time_off_comm_settings.low_balance_days` (v6.307, same Settings section; 0 = left out), default `LOW_BALANCE_DAYS = 1`: under 1 day of PTO or of vacation left for the current Time Off year
  (`timeOffCurrentYear`), and only for a bucket the person actually has (granted + carried + adjusted > 0), so someone
  never granted vacation is not listed as "out of vacation". Shown in the app's own units (days or hours).
- **\* Nothing to report = skip.** An email goes only when a store has a pending request, someone off this week or next,
  or an overlap. Low balances alone never trigger one (they stay low all year; repeating the same names every Monday
  teaches people to ignore the email). Repo variable `TIMEOFF_DIGEST_SEND_ALL_CLEAR=1` sends a one-line all-clear instead.
- **Ranking (roll-up)**, lexicographic: stale requests, overlap days, most people off on one day, pending, people off,
  low balances, store number.
- **Opt-out**: `coverageEmail === false` only. A NEW key on purpose: the old never-built "Weekly who's off digest" toggle
  saved `digest:false` by default for anyone who flipped any other switch, so reusing it would have silently opted
  people out. The old toggle row is gone (the key is left in saved blobs, unread). The digest switch is independent of
  the "Email reminders" switch.
- **The gate, no bypass.** Every digest goes through `readTimeOffEmailConfig` + `planTimeOffEmails`
  (`supabase/functions/send-push/push-targets.js`), the same functions every Time Off email uses. owner_only (default) ->
  the owner's address, subject `[For <name>, <role>] ...`, a banner naming the person and their address, and a warning
  when that person has no usable address (no address, or a LifeLenz placeholder). recipient -> their own address, minus
  anyone off `TIMEOFF_EMAIL_ALLOWLIST` when set. Bounce/spam-flagged addresses (`email_suppressions`) are skipped.
- **\* Volume in owner_only mode**: one preview per person with something to report, all to the owner, every Monday
  (roughly 20-35 emails once real GMs and supervisors are on). That is what "every digest goes only to the owner" means;
  if it is too much, the cheapest change is a dry run (workflow input) instead of real previews until go-live.
- **Logging**: `email_log` kind `digest`, `profile_id` = the person it was meant for (even in owner_only, where
  `recipient_email` is the owner), `loc` = the store for a one-store digest (null for a roll-up, so only Time Off super
  admins see roll-up rows in the console, same rule as any store-less row), Resend message id, `meta` {mode, intendedFor,
  digestKind, locs, week}. `logEmail` never throws.
- **Schedule**: crons `11 13 * * 1` and `11 14 * * 1` (UTC). 8am CDT = 13:00 UTC, 8am CST = 14:00 UTC; the script keeps
  the run in the 8-10 Chicago window on a Chicago Monday, so in winter 13:11 (7:11 CT) no-ops and 14:11 sends; in summer
  13:11 sends and 14:11 (9:11 CT) finds everyone already sent. Minute 11 = off the top-of-hour crush.
- **Once a week**: nobody gets two digests within 6 days (email_log rows of kind `digest`, status not `failed`, by
  `profile_id`). A re-run after a partial failure sends only to the people who did not get one.
- **Throttle**: 700 ms between sends, one retry after 2 s on a 429. Resend is the only limit (no Auth OTP involved).

## Go-live steps for Mise (in order)

1. Review + merge. No SQL, no edge function deploy, no new secret: the workflow uses `VITE_SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, all already set.
2. Smoke: Actions > "Time Off Weekly Coverage Digest" > Run workflow with `force=1`, `dry_run=1`; read the log (who would
   get what, who was skipped and why). Then once with `force=1` (real previews to the owner only).
3. From then on it runs itself every Monday 8am CT, owner_only.
4. When the owner says "start emails": set repository VARIABLE `TIMEOFF_EMAIL_MODE=recipient` (Settings > Secrets and
   variables > Actions > Variables). ⚠️ This is a separate store from the Edge Function secret of the same name that
   send-push reads; flipping one does not flip the other. Both default to owner_only, so a missed one fails safe.
   Optional: `TIMEOFF_EMAIL_ALLOWLIST` (variable) to send to a few real people first; `TIMEOFF_EMAIL_OWNER` only if
   the owner address changes.
5. Optional variable: `TIMEOFF_DIGEST_SEND_ALL_CLEAR=1`.

Rollback: disable the workflow (or pause it in Settings > Data Pulls). Nothing else to undo.

## Known gaps (honest)

- Not run against the live database: reads are the same tables/columns the app's own loaders use, verified only against
  the in-memory fake. The first `dry_run` is the real check.
- A GM whose store routes every request to someone else still gets the store email (their store's pending list, "with
  <approver>"), which is deliberate: they still need to know.
- Requests from above-store people carry loc 99999 (Office) and appear in nobody's digest.
- "This week" in a forced mid-week run still means Monday-Sunday of that week.
- The two-store-of-mode-setting problem (Edge secret vs repo variable) is documented, not solved: a single
  database-held switch would fix it, but that is a schema change and a product call.

## 2026-12-30: the email's look (v6.340)
Owner approved the content from a sample and asked for the Time Off design. `buildCoverageDigestEmail` now wraps its body in
`timeOffEmailShell` and uses `emailButton`, both from `supabase/functions/_shared/invite-email.js`, so the invite and this email
share one heading, frame and button. The footer says it only comes in weeks with something to show (the default skip); the
"every Monday" wording is kept only for the all-clear option. The approval and decision emails (`buildEmailContent` in
send-push) are still plain.
