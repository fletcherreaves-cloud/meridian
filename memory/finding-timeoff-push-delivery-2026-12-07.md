# Time Off push delivery — 2026-12-07 dispatch

## Ask
Make Time Off lifecycle push notifications (approve/deny/reopen, new-request-to-review) actually
reach a person's device, not just the in-app bell. Scoped explicitly OUT at the time: real email
delivery to an employee address (blocked on the owner verifying a Resend sending domain — ✅ that
blocker cleared the same day, see `memory/finding-timeoff-email-delivery-2026-12-07.md`) and a
one-tap "Approve" action button straight from the notification shade (still deferred, unchanged).

## What was real before this dispatch (verified by reading the code, not assumed)
- `notifyTimeOffEvent()` (`src/lib/supabase.js`) already fired on every approve/deny/reopen (via
  `decideTimeOffRequest()`) and on submit (first-approver notify, `src/views/time-off.js`'s
  `RequestTab`), writing a correctly `target_user_ids`-scoped `app_notifications` row. It hardcoded
  `notifyPush: false, notifyEmail: false`.
- Real VAPID web push existed (`scripts/lib/webpush-notify.mjs`, the `web-push` npm package) and a
  `push_subscriptions` table, but only reachable from scheduled Node scripts (service-role key +
  Node-only npm package, neither available in the browser).
- `scripts/lib/app-notification-delivery.mjs`'s `subscriptionsFor()` resolved push targets by
  `target_roles` only — no branch at all for `target_user_ids`, so a personally-targeted row could
  not reach one specific subscriber through it; it either broadcast to everyone or (if
  `target_roles` happened to also be set) a whole role, never the one right person.
- `src/engine/app-notifications.js`'s `isNotificationForUser()` already reconciles
  `target_user_ids`/`target_roles` for the in-app bell: `target_user_ids`, when present, decides
  visibility outright — `target_roles` is never separately consulted once it's set. This dispatch's
  push-side resolution deliberately mirrors that precedence rather than inventing a different rule
  (e.g. "union") for the push channel.

## What this dispatch built

### 1. Per-user push targeting — shared resolver, not a second copy
New `scripts/lib/notification-targets.mjs`: zero imports, zero Node/npm-specific APIs, pure
functions `resolveTargetUserIds(row, profiles)` / `filterSubscriptionsByUserIds(subs,
eligibleUserIds)`. `target_user_ids` wins outright over `target_roles` (mirrors
`isNotificationForUser()`); neither set = broadcast (`null`), same as before.

`scripts/lib/app-notification-delivery.mjs`'s `subscriptionsFor()` now calls this shared module
instead of hand-rolling the role/`accessible_locs` join inline, and checks `target_user_ids`
*before* ever fetching `profiles` (a personally-targeted row no longer pays for an unneeded
profiles read). Movers alerts' existing `target_roles` behavior is untouched (same test file,
`src/__tests__/app-notification-delivery.test.js`, all passing — new `target_user_ids` tests
added alongside it; also `src/__tests__/notification-targets.test.js` for the pure module
directly).

Chosen because: the Edge Function below (Deno) needs this exact precedence rule too, and
`app-notification-delivery.mjs` itself is NOT Deno-importable (its own top-of-file imports pull in
`webpush-notify.mjs`'s bare `'web-push'` specifier and `resend-notify.mjs`'s Node-only secret
reads). Extracting the dependency-free piece into its own module, then importing it from both
runtimes by plain relative path, is the same "a dependency-free module resolves fine as a Deno
relative import reaching outside `supabase/functions/`" precedent
`supabase/functions/sage-chat/index.ts`'s own `src/engine/` imports already established — not a
new pattern invented for this dispatch.

### 2. Client-callable entry point — `supabase/functions/send-push`
New Edge Function, two files:
- `push-targets.js` — pure logic (re-exports the shared resolver above, plus
  `usesPersonalPushPrefs()`, `filterByPersonalPushPrefs()`, `buildPushUrl()`/`buildPushPayload()`).
  Directly unit-tested from Vitest (`src/__tests__/send-push-targets.test.js`), same split
  `supabase/functions/sage-chat/data-health.js`/`index.ts` already use — no Deno test runner
  exists in this repo.
- `index.ts` — the actual IO: verifies the caller has a real signed-in session (same manual
  GoTrue-check pattern `trigger-dar-sync/index.ts` already uses), reads the requested
  `app_notifications` row through an RLS-scoped client (the caller's own forwarded JWT + anon
  key — confines the read to the caller's own tenant via the table's existing RLS policy, no
  extra code needed), then switches to a service-role client to resolve subscriptions/profiles/
  prefs and send via `npm:web-push@3.6.7` (Deno's npm-specifier support). Standard 404/410-means-
  dead-subscription cleanup, same as `webpush-notify.mjs`'s own `sendWebPush()`.

Deploy: `supabase functions deploy send-push`. Secrets needed (a *separate* store from the GitHub
Actions secrets `webpush-notify.mjs` already reads under the same names):
`VITE_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`.

**⚠️ NOT independently deploy-verified this session** — no `supabase` CLI access in this sandbox,
same limitation every other edge-function dispatch in this repo's `memory/` notes records (e.g.
`trigger-dar-sync`'s own Stream Health addition, `send-push`'s own `index.ts` header comment).
What IS verified: the pure logic (`push-targets.js`, `notification-targets.mjs`) via the Vitest
suite above, and that the `npm:web-push@3.6.7` import specifier names the same version this repo
already depends on (`package.json`'s `"web-push": "^3.6.7"`) — NOT verified live that Deno's npm
compat layer actually runs that package's `sendNotification()` correctly (it depends on Node's
`crypto` under the hood; Deno's `npm:` support provides a `node:crypto` polyfill, but this was not
exercised against a real push service from this sandbox). Whoever deploys this should send one
real test push (e.g. via the existing "🔔 Enable device alerts" toggle + a manual Time Off
approve/deny) and confirm it arrives before relying on this in production.

### 3. Per-recipient preference — enforced server-side, deliberately
`notifyTimeOffEvent()`'s `notifyPush` flipped from hardcoded `false` to always `true`. This is
**not** "ignore the recipient's preference" — it's the only place that preference check *can*
run. `user_settings` (where `TimeOffProfileScreen`'s push toggle is saved, key
`timeoff_notif_prefs`) is strictly own-row RLS
(`supabase/schema-multitenant-phase2-rls.sql`: *"Enforce own-row only... isolating by tenant would
let every user in a tenant read each other's settings"*) — the approver deciding someone else's
request (or the requester, on the first-approver-notify-on-submit path) can never read the
*target's* own saved preference from the browser, only their own. So `notify_push: true` on the
row means "this event wants push IF the recipient has it enabled," and `send-push/index.ts`
(service-role, step 3 in its own header comment) is where the real opt-out check happens —
`push-targets.js`'s `usesPersonalPushPrefs()`/`filterByPersonalPushPrefs()`, scoped specifically
to `type==='time_off'` rows (the one place in this app a per-user push preference exists today;
not generalized into a framework nobody's asked for). A user with no saved prefs row yet defaults
to push ENABLED, matching `TimeOffProfileScreen`'s own `useState` default (`{push:true,...}`)
rather than silently going dark compared to what the toggle shows them.

Email (`notifyEmail`) stays `false`, unchanged — out of scope.

`insertAppNotifications()` now does `.insert(rows).select('id')` and returns `{saved, ids}`
(was `{saved}` only) so `notifyTimeOffEvent()` can hand the new row's id straight to
`sendPushForNotification(id)` (new exported helper in `src/lib/supabase.js`, fire-and-forget —
mirrors `triggerSync()`'s own `fetch` to `/functions/v1/<name>` with the session's access token,
this repo's existing Edge-Function-calling convention, not `supabase.functions.invoke`). Checked
every existing caller/test of `insertAppNotifications()` before adding this — none asserted the
exact return-object shape beyond `.saved`, so the addition is non-breaking (one test did assert
`notify_push`'s *value*, which legitimately needed updating for the flip above — see test diff).

### 4. Deep link for the one actionable event (Task 3)
Did **not** build inbound reply parsing (explicitly ruled out — a real security surface). Did
build the deep link for the one lifecycle event an action actually makes sense on: a NEW pending
request landing in someone's Approvals queue.

- `notifyTimeOffEvent({..., requestId})` — new optional param, only passed by the
  first-approver-on-submit call site in `RequestTab` (`src/views/time-off.js`). Lands in
  `app_notifications.payload.requestId` (that column already existed, documented for exactly this
  kind of "type-specific structured extra" use — no schema change).
- `push-targets.js`'s `buildPushUrl()` appends `&req=<requestId>` to the push's deep-link URL when
  present.
- `src/app/App.js`: new `timeOffReqId` state, reading the raw `req` query param once on mount
  (only when `?panel=time-off` — same "raw param, once" pattern `crewTab`'s own
  `time-punches`→`crew-schedule` redirect read already uses), passed to `TimeOffPanel` as
  `initialApprovalRequestId` at both its mount sites (the `route:true` render and the
  `MinimalTimeOffShell` restricted-user branch).
- `TimeOffPanel`: once `loadAll()` resolves, if `initialApprovalRequestId` is set AND this viewer
  actually has an Approvals tab (`isAdmin || iOversee`), switches to it. A stale/forwarded link
  opened by someone with no approval authority still lands on the normal My Time Off tab.
- `ApprovalsTab`: new `highlightRequestId` prop — scrolls the matching pending-request card into
  view (`scrollIntoView`, smooth) and gives it a 2px accent border. Never auto-decides anything.

Routing.js itself needed no change — `time-off` was already `route:true`; this only adds a
*second* query param alongside the existing `?panel=` one, read directly rather than through
`parseRoute()` (which is scoped to the single `panel` param by design).

## Deferred, not built
- **The one-tap "Approve" action button directly from the notification shade.** This needs a
  signed, single-use action token the Edge Function can verify (so clicking "Approve" in a
  notification — no app open, no session — can't be replayed or forged), which is real
  additional design: token shape, expiry, single-use enforcement (a used/expired token must fail
  closed, not silently no-op), and a second Edge Function or a branch in `send-push`'s own caller
  surface to verify-and-act. Scoping that properly felt like its own dispatch rather than a rushed
  addition on top of everything else here. The deep link (Task 3, above) is the one-tap-to-REVIEW
  version — getting the approver to the right screen, not performing the action blind.
- Email delivery to a real employee address — at the time this file was written, blocked on the
  owner verifying a Resend sending domain. ✅ **UPDATED same day, follow-on dispatch — the domain
  blocker is resolved and email delivery is now real, with its own owner-directed safety gate (the
  actual send address is temporarily hardcoded to the owner's own inbox, not the real recipient,
  until other users are onboarded).** See `memory/finding-timeoff-email-delivery-2026-12-07.md` for
  the full writeup — do not treat email as still out of scope based on this file alone.
- `send-push` deploy + Supabase secrets — not run from this session (no `supabase` CLI access).
  Still true after the email follow-on dispatch; that dispatch adds exactly one more secret
  (`RESEND_API_KEY`) to this same pending list, see the file linked above.

## Files touched
- `scripts/lib/notification-targets.mjs` (new) — shared pure target resolver
- `scripts/lib/app-notification-delivery.mjs` — `subscriptionsFor()` now uses it, +
  `target_user_ids` support
- `supabase/functions/send-push/push-targets.js` (new), `index.ts` (new)
- `src/lib/supabase.js` — `insertAppNotifications()` returns `ids`; new `sendPushForNotification()`;
  `notifyTimeOffEvent()` flips `notifyPush`, adds `requestId`
- `src/views/time-off.js` — submit call site passes `requestId`; `TimeOffProfileScreen` header
  comment corrected; `TimeOffPanel` gets `initialApprovalRequestId` + deep-link effect;
  `ApprovalsTab` gets `highlightRequestId`
- `src/app/App.js` — new `timeOffReqId` raw-param state, wired to both `TimeOffPanel` mounts
- Tests: `src/__tests__/notification-targets.test.js` (new),
  `src/__tests__/send-push-targets.test.js` (new),
  `src/__tests__/app-notification-delivery.test.js` (extended),
  `src/__tests__/dispatch-time-off-notifications-2026-12-06.test.js` (one assertion updated for
  the `notifyPush` flip)
