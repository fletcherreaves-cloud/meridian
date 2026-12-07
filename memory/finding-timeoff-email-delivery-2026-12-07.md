# Time Off email delivery — 2026-12-07 follow-on dispatch

## Ask
Direct follow-up to the same-day push dispatch (`memory/finding-timeoff-push-delivery-2026-12-07.md`),
which left email deliberately stubbed on the grounds that Resend's shared `onboarding@resend.dev`
sender can't deliver to an arbitrary employee address. That blocker is resolved: the owner
registered `meridianbi.app`, stood up a dedicated `notify.meridianbi.app` transactional-email
subdomain (kept separate from the root domain's own Google Workspace SPF record), and verified it
in Resend's dashboard (DKIM/SPF/DMARC/MX all "Verified," confirmed directly by the owner this
session, not assumed).

## Mid-dispatch scope correction (owner, via the coordinator) — read this first
Partway through this dispatch the owner added a direct safety constraint, **not optional**: no one
but the owner (`fletcher.reaves@mcreaves.com`) is actually live on the app yet, so there is no real
recipient to deliver Time Off email to, and no reason to ship a path that could email a wrong/
test/stale profile address before other users are onboarded. Adjusted scope:
- Build the real server-side email-send capability (preference resolution, targeting, the actual
  Resend call) — but **every send goes to the owner's own address**, regardless of whose
  notification it actually is. This mirrors `resend-notify.mjs`'s own `EMAIL_TO` pattern (already
  used for EOM digest mail) rather than inventing a new one.
- The real per-recipient preference check still runs end to end (so flipping the recipient later
  is a one-line change, not a redesign) — it just doesn't change where the mail actually lands yet.
- Documented in three places per the owner's ask: the code comment at the gate itself
  (`supabase/functions/send-push/index.ts`'s `TIMEOFF_EMAIL_TO_OWNER_ONLY` constant and its header),
  `src/views/time-off.js`'s `TimeOffProfileScreen` delivery-status comment block, and this file.

## What this dispatch built

### 1. Domain swap
`scripts/lib/resend-notify.mjs`'s `RESEND_FROM` → `'Meridian <notifications@notify.meridianbi.app>'`
(was `'Meridian <onboarding@resend.dev>'`). Checked every call site of `postResend()` in that file
(`sendEmailNotification`, `sendSmsViaCarrierGateway`) and its downstream callers
(`scripts/lib/app-notification-delivery.mjs`, `scripts/lib/eom-digest-notify.mjs`,
`scripts/weekly-cycle-digest-send.mjs`, `scripts/spot-check-ruler-digest.mjs`) — none assume the old
literal string; they only ever send `to` a fixed small recipient list (the owner's own address,
or a resolved recipients list for digests) that was already reachable from the shared domain, so
this is a from-address swap only, not a behavior change for any of them. One test
(`src/__tests__/resend-notify.test.js`) asserted the literal old from-address — fixed.

**Not touched, out of scope for this dispatch, noted for completeness:** two other independent
`RESEND_FROM` literals exist elsewhere in the repo — `.github/workflows/sync-failure-watch.yml`'s
inline JS, and `supabase/functions/equipment-survey/index.ts` (both predate this dispatch and both
already comment that they mirror `resend-notify.mjs`'s constant by hand, not by import, since
Deno/inline-workflow-JS can't import that Node ESM module). They now read a stale value relative to
`resend-notify.mjs`'s new one. Left alone because the task scoped the domain swap to
`resend-notify.mjs` specifically and touching a public-facing (equipment-survey is a no-login crew
link) or alerting-path (sync-failure-watch) sender was not asked for — but this is worth a
deliberate follow-up pass if/when `notify.meridianbi.app` becomes the house standard everywhere,
so the next person doesn't find three divergent `RESEND_FROM` literals and assume drift/a bug.

### 2. Real per-user email targeting + send — extended `send-push`, not a new function
Chose option (a) from the task (extend `supabase/functions/send-push` rather than a new sibling
function) — it already has every piece of context assembled (the notification row, the resolved
target user ids, the RLS/service-role split), and Time Off's own per-user email preference
(`user_settings` key `timeoff_notif_prefs`, field `email`) needs the exact same "service-role only,
can't be read from the triggering browser" treatment push's `push` field already gets, for the
identical reason (own-row RLS).

`supabase/functions/send-push/push-targets.js` gained three pure exports, mirroring the push-side
ones exactly:
- `usesPersonalEmailPrefs(row)` — same condition as `usesPersonalPushPrefs` (`type==='time_off'`
  with `target_user_ids`).
- `filterByPersonalEmailPrefs(userIds, prefsByUserId)` — same shape as the push filter; only an
  explicit `email:false` opts a user out, matching `TimeOffProfileScreen`'s own `useState` default
  (`{push:true,email:true,digest:false}`).
- `buildEmailContent(row, appUrl)` — plain `{subject, html}`, title + detail + one deep link
  (reuses `buildPushUrl()`, not a second link-building implementation). Deliberately NOT
  `resend-notify.mjs`'s richly-templated EOM-digest HTML — a Time Off event has no class-status
  table or FOB breakdown to render.

`supabase/functions/send-push/index.ts`:
- Reads `notify_email` alongside `notify_push` in its one RLS-scoped row read.
- Resolves push and email preferences off the SAME `user_settings` read when either channel's
  condition applies (both share the identical condition today, so this is one query, not two).
- Removed the old early-return on a missing VAPID config — email has its own independent secret
  (`RESEND_API_KEY`) and must not be blocked by push's configuration; each channel now checks its
  own secret right before it would send and skips only itself when missing.
- Sends email via a plain `fetch` to `https://api.resend.com/emails` — NOT an import of
  `resend-notify.mjs`'s `postResend()` (that file is Node ESM, reads `process.env`, isn't
  Deno-importable) — the request shape is hand-mirrored, the same precedent
  `supabase/functions/equipment-survey/index.ts` already set for the identical reason.
- **The actual send address is `TIMEOFF_EMAIL_TO_OWNER_ONLY` (`fletcher.reaves@mcreaves.com`), a
  constant, not the resolved target user's own `profiles.email`.** This is the owner's safety gate
  from the mid-dispatch correction above — see the constant's own comment in `index.ts` for the
  exact reasoning and what changes to lift it (swap the constant for each eligible target's real
  `profiles.email` — a one-line change, since the preference-resolution logic around it is already
  real and already correct).
- Response shape gained `emailSent: boolean` alongside the existing `delivered/failed/targeted`.

### 3. `notifyTimeOffEvent()` flip
`src/lib/supabase.js`'s `notifyTimeOffEvent()`: `notifyEmail` flipped from hardcoded `false` to
`true`, mirroring the `notifyPush` flip the push dispatch already made, and for the identical
reason — the row records "this event wants email IF the recipient has it enabled," and the real
per-recipient check happens server-side in `send-push/index.ts` where `user_settings` is actually
readable. `sendPushForNotification()` (the fire-and-forget caller) needed NO changes — it already
just POSTs `{notificationId}` to the one Edge Function, which now handles both channels itself.

### 4. Tests
- `src/__tests__/send-push-targets.test.js` — new describe blocks for
  `usesPersonalEmailPrefs`/`filterByPersonalEmailPrefs`/`buildEmailContent`, including one test
  that explicitly proves the two channels are independent (a `push:false, email:true` user is
  dropped by the push filter but kept by the email filter).
- `src/__tests__/resend-notify.test.js` — fixed the one assertion on the literal old from-address.
- `src/__tests__/dispatch-time-off-notifications-2026-12-06.test.js` — updated the one assertion
  that previously asserted `notify_email: false`; now asserts `true`, with an updated comment
  explaining why that's still "respects the preference," not "always sends regardless," and noting
  the separate owner-only send gate doesn't change what this row records.

### 5. What was deliberately NOT built
- **Resolving the real per-employee recipient address.** Explicitly ruled out by the owner's
  mid-dispatch correction — see above. The plumbing (preference resolution, per-user targeting) is
  real and will not need to change; only the one hardcoded constant will, when other users are
  live.
- **The "Weekly digest" toggle.** Still no digest job exists to attach it to — unchanged from the
  push dispatch's own scope note, not attempted here either.
- **A richer HTML template matching EOM digest mail's styling.** Scoped deliberately plain per the
  task's own instruction — a Time Off event has no class-status/FOB payload to justify it.

## Deploy status — NOT independently verified this session
No `supabase` CLI access in this sandbox, same limitation every prior edge-function dispatch in
this repo's `memory/` notes records (including the push half of this same feature, hours earlier).
What is verified: the pure logic above, via the Vitest suite listed. What is NOT verified: that the
real Resend API call succeeds from inside a deployed Deno Edge Function, or that
`notify.meridianbi.app`'s DNS actually resolves/delivers end-to-end from Resend's sending
infrastructure (only that the owner reports Resend's dashboard shows it "Verified").

**Owner-facing follow-up needed before any of this is live:**
```
supabase functions deploy send-push
supabase secrets set VITE_VAPID_PUBLIC_KEY=<same value as the GitHub Actions secret>
supabase secrets set VAPID_PRIVATE_KEY=<same value as the GitHub Actions secret>
supabase secrets set RESEND_API_KEY=<same value as the GitHub Actions secret>
```
(The first two were already needed for the push half of this feature and are repeated here only
because `send-push` has not been deployed at all yet — this dispatch does not add any deploy step
beyond adding one more secret, `RESEND_API_KEY`, to the same already-pending list.)

Once deployed, send one real Time Off event (submit/approve/deny) and confirm an email actually
lands in the owner's inbox from `notifications@notify.meridianbi.app` before trusting this in
production — the same "send one real test push and confirm it arrives" bar the push dispatch's own
memory file set, applied to the email channel too.

## Files touched
- `scripts/lib/resend-notify.mjs` — `RESEND_FROM` domain swap
- `supabase/functions/send-push/push-targets.js` — `usesPersonalEmailPrefs`,
  `filterByPersonalEmailPrefs`, `buildEmailContent` (new)
- `supabase/functions/send-push/index.ts` — reads `notify_email`, resolves email eligibility,
  sends via Resend to the temporary owner-only address, header comment rewritten
- `src/lib/supabase.js` — `notifyTimeOffEvent()` flips `notifyEmail`; both functions' header
  comments updated
- `src/views/time-off.js` — `TimeOffProfileScreen`'s delivery-status comment block and the
  Notifications card's user-facing copy both corrected
- Tests: `src/__tests__/send-push-targets.test.js` (extended),
  `src/__tests__/resend-notify.test.js` (one assertion fixed),
  `src/__tests__/dispatch-time-off-notifications-2026-12-06.test.js` (one assertion + comment
  updated)
