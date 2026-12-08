# Session security: Time-Off-only forced fresh login + Time Off PIN gate + admin force-relogin (2026-12-08)

## The ask

Owner, live, confirming a session-security design after the Time Off system (invite-race-closing
`pending_invites` work included) shipped this week: Supabase auth sessions persist indefinitely
everywhere (`persistSession: true`, deliberate — `src/lib/supabase.js`'s `createClient`). There
was no PIN, step-up auth, or per-panel re-auth concept anywhere in the codebase before this.

Two account populations exist (already built this same week):
- **Time-Off-only accounts** (`access_type:'timeoff_only'`) — an explicit DENY override for every
  panel except an explicit ALLOW for Time Off, via `panel_access_overrides`
  (`buildTimeOffOnlyOverrideRows`/`savePanelAccessOverridesBatch`, `src/engine/permissions.js`/
  `src/lib/supabase.js`).
- **Full-access accounts** — ordinary `profiles.role` holders, no lockdown.

Owner's resolved decision: Time-Off-only accounts should **not** get a persisted session at all
(these accounts hold personal PTO data and live on shared/handoff devices — a store computer, a
passed-around phone); full-access accounts **keep** their existing app-wide persisted session
(genuinely convenient, not where the risk is) but gain a **PIN step-up** specifically before
entering the Time Off panel.

Mid-task, the coordinator relayed a scope addition from the owner: an admin-triggerable "force
password reset on primary login" fail-safe for any profile, for non-tech-savvy users who can't
self-serve a reset. Meridian has no passwords at all (magic-link/OTP only), so the literal ask
doesn't map — but the real intent (stop trusting a persisted session, force a fresh sign-in)
reuses the exact same mechanism as the Time-Off-only case, scoped to one person, one time.

## Design

### 1. Time-Off-only forced fresh login (always-on, no new column)

Detected with the **same** `isRestrictedToTimeOffOnly(sees)` / `canSeePanel` /
`panel_access_overrides` pipeline `src/app/App.js` already uses to decide whether to render
`MinimalTimeOffShell` — not a second way of answering "is this profile Time-Off-only." Per the
task brief's own instruction, this is the authoritative, already-existing detection mechanism;
reusing it means a future change to the lockdown pattern (e.g. a new panel added to the registry)
automatically stays correct for this gate too, with nothing to keep in sync by hand.

Enforcement lives entirely in `src/components/AuthGate.js`, which already owns session
restoration:
- The real distinguishing signal for "is this a RESTORED session, or a fresh sign-in that just
  happened on this exact page load" is the `onAuthStateChange` **event type**, not `getSession()`
  (which returns the same shape either way). `'INITIAL_SESSION'` fires for a session that already
  existed before the listener attached (a persisted refresh token from localStorage);
  `'SIGNED_IN'` fires for a genuine credential-based sign-in (magic link, OTP code, or password)
  completing just now — including a magic-link redirect landing cold on a fresh page load. This
  file already relied on exactly this distinction for `app_access_log` login-logging
  (2026-10-17); this session-security gate reuses it rather than inventing a second mechanism,
  and the previous standalone `getSession()` call was removed in favor of driving boot state off
  `onAuthStateChange` alone (the officially documented v2 pattern — `INITIAL_SESSION` fires
  immediately on subscribe with the current session state).
- `'INITIAL_SESSION'` with a session → `resolveSessionSecurityGate(userId)` runs **before** the
  session is ever exposed to `children`. If it says `mustReauth`, `supabase.auth.signOut()` runs
  and the login screen renders — the restored session is never shown, not even for one paint.
- `'SIGNED_IN'` → `onFreshSignIn(userId)` runs instead — this IS the fresh sign-in the gate exists
  to require, so it is never itself gated. It writes a per-tab `sessionStorage` proof
  (`mf_fresh_login_v1`, keyed by userId) and clears the one-shot admin flag if one was pending.
- Per-tab `sessionStorage`, not `localStorage`, deliberately: it clears on tab/browser close, so
  a Time-Off-only account re-challenges on every NEW tab/browser session (matching the
  shared/handoff-device threat model) but doesn't nag on every reload within one already-proven
  tab.
- `resolveSessionSecurityGate` never throws — a query error (network blip, pre-migration
  database) resolves to `{mustReauth:false}`, so a transient failure never locks someone out of a
  session they already validly have.

### 2. Time Off PIN gate (full-access accounts only)

- **Storage/compare**: entirely server-side. `profiles.timeoff_pin_hash` (bcrypt via pgcrypto's
  `crypt()`/`gen_salt('bf')`) plus `timeoff_pin_fail_count`/`timeoff_pin_locked_until` for a basic
  lockout floor. Three `SECURITY DEFINER` RPCs (`has_timeoff_pin`/`set_timeoff_pin`/
  `verify_timeoff_pin`) are the **only** way the hash is ever read or written — there is no
  general self-UPDATE policy on `profiles` that would also let a non-admin rewrite
  role/accessible_locs (same reasoning `schema-notification-consent.sql` already used for
  `notification_consent`), and the client never selects `timeoff_pin_hash` directly.
- **Where it gates**: `src/views/time-off.js`'s new `TimeOffPinGate` wraps `TimeOffPanel` **only**
  at `src/app/App.js`'s regular `routePanel==='time-off'` render (`RoutePanelShell` branch). That
  branch is only reachable for a user who is **not** `timeOffOnlyRestricted` — the
  `MinimalTimeOffShell` early-return above it (for Time-Off-only accounts) renders `TimeOffPanel`
  directly, with no PIN gate, by design: those accounts get the forced-fresh-login treatment
  instead, never a second, stacked check.
- **Judgment calls** (owner should weigh in if any should change):
  - **PIN length: exactly 4 digits**, not a 4-6 range. Lower friction, matches the owner's own
    "4 is standard" steer; a fixed-length entry is simpler UI than a variable one.
  - **Lockout: 5 wrong attempts → 5 minutes.** Not explicitly asked for, but a 4-digit PIN behind
    a client-callable RPC is 10,000 guesses with zero cost otherwise — cheap to add, and shipping
    a PIN gate with no rate limit at all for owner review felt like a real gap to leave open
    rather than a reasonable omission.
  - **Setup is skippable ONCE** ("Set this up later") rather than a hard first-open requirement.
    This is a brand-new requirement landing on every existing full-access user at once; skipping
    just re-prompts SETUP (not entry) next time, since `has_timeoff_pin()` is still false, so
    nobody gets stuck mid-setup either way.
  - **Unlock duration: until the tab closes** (sessionStorage, same per-tab lifetime as the
    Time-Off-only forced-login proof), not a fixed N-hour window. This is explicitly a
    shared/handoff-device concern, and a tab close is the one event that reliably correlates with
    "someone else might pick this device up next" — an N-hour timer either nags someone who's
    been in one tab all day or leaves the gate open for hours after they've walked away but left
    the tab up. Easy to change to a timestamp+duration check later if the owner prefers a fixed
    window.
  - **Recovery: the person's own already-valid app session is the proof, no second magic-link
    round trip.** Reaching `TimeOffPinGate` at all requires an already-signed-in main-app session
    — that login already is this person's identity proof, the same one every other screen in the
    app already trusts. Routing "Forgot PIN?" through `setTimeOffPin()` (an ordinary self-scoped
    RPC call) rather than demanding a fresh magic-link/OTP re-proof of a fact this session already
    established adds friction without adding real security; the one thing that WOULD help
    (someone else at the keyboard with an already-unlocked Time Off session from an earlier tab)
    is exactly the risk the sessionStorage-scoped unlock + per-tab-close boundary already bounds.

### 3. Admin one-shot "force fresh login" (any profile — coordinator-relayed scope addition)

Reuses the exact Time-Off-only mechanism (reject a persisted session, require a fresh sign-in on
next app boot) but as a **one-shot flag for any profile**, kept on its own column
(`profiles.force_relogin_at`) so clearing it never touches the always-on Time-Off-only lockdown
and vice versa:
- `admin_force_relogin(target_user_id)` — `SECURITY DEFINER`, checks `get_my_role() in
  ('admin','owner')` **inside the function** rather than relying on the base `"profiles: admin
  all"` RLS policy, whose own literal text is `get_my_role() = 'admin'` only — a known, separately
  flagged gap (see `memory/finding-pending-invites-race-2026-12-08.md`'s identical fix for
  `pending_invites`' own policy, and `src/views/time-off.js`'s own comment on `RoleStoresEditModal`
  confirming the real owner's primary login is `role='admin'` in production, not `'owner'`).
  Checking both ids explicitly avoids silently inheriting that gap into a brand-new security
  feature.
- `clear_force_relogin()` — `SECURITY DEFINER`, self-scoped (`auth.uid()`), called from
  `onFreshSignIn` the instant a real fresh sign-in completes. Returns whether anything was
  actually pending, so the caller only writes a `time_off_audit_log` entry
  (`action:'profile.force_relogin_cleared'`) when something real happened, not on every ordinary
  login.
- UI: a new **"Force fresh login"** row action on Time Off's Admin → Users tab, same button-row
  convention and same `mySuperAdmin` gate as the existing "Make admin"/"Role & Stores" actions.
  Confirms before acting, surfaces an honest failure message (never swallowed), and writes a
  `time_off_audit_log` entry (`action:'admin.force_relogin'`) for traceability — `time_off_audit_log`
  isn't strictly a Time Off action, but it's the one audit trail this app has, and "who forced
  whose session to re-authenticate, and when" is exactly what it exists to answer.
- Only added to Time Off's Users tab, not mirrored into `admin.js`'s main Users tab — a deliberate
  scope-limiting choice given the time budget, called out here in case the owner wants it there
  too (same row, same gate, trivial to port).

**Known limitation, stated plainly rather than engineered around:** both triggers are a
client-enforced "don't silently restore the session on next app boot" gate, not a server-side
revocation of the person's existing Supabase refresh token. If a tab is already open and never
reloads, nothing happens until it does. The owner's actual ask (a forgotten-credential/
non-tech-savvy-user fail-safe) doesn't need true revocation; for a genuine compromised-account
response the owner should also revoke sessions via Supabase's own Authentication → Users admin
UI — this feature does not replace that.

## Files

- `supabase/schema-time-off-pin-2026-12-08.sql` — `profiles.timeoff_pin_hash`/
  `timeoff_pin_fail_count`/`timeoff_pin_locked_until`, `pgcrypto` extension, `has_timeoff_pin()`/
  `set_timeoff_pin()`/`verify_timeoff_pin()`.
- `supabase/schema-force-relogin-2026-12-08.sql` — `profiles.force_relogin_at`,
  `admin_force_relogin()`/`clear_force_relogin()`.
- `supabase/schema.sql` — both sets of columns declared in `profiles`' own `CREATE TABLE` block
  (schema-drift test convention, same as `position_tag`/`phone`/`hire_date` before them).
- `src/components/AuthGate.js` — `resolveSessionSecurityGate`/`onFreshSignIn`/
  `hasFreshLoginProof`/`writeFreshLoginProof` (exported for direct testing, same pattern as the
  existing `friendlyAuthError` export), wired into the `onAuthStateChange` listener; the old
  separate `getSession()` call was removed in favor of driving boot state off `INITIAL_SESSION`.
- `src/views/time-off.js` — `TimeOffPinGate` (new, exported), `AdminUsersTab`'s "Force fresh
  login" row action.
- `src/app/App.js` — `TimeOffPinGate` wraps `TimeOffPanel` at the regular (`RoutePanelShell`)
  render only.
- `src/lib/supabase.js` — `hasTimeOffPin`/`setTimeOffPin`/`verifyTimeOffPin`/`adminForceRelogin`/
  `clearForceRelogin`.
- `src/__tests__/authgate-login-logging.test.js` / `authgate-notification-consent.test.js` —
  mocks updated to fire a synchronous `'INITIAL_SESSION'` event on `onAuthStateChange` registration
  (mirroring real supabase-js's own initial dispatch), since `AuthGate.js` no longer calls
  `getSession()` separately to resolve its boot `loading` state.

## Live verification (measure it, don't reason about it)

Ran both migrations live via the Supabase Management API (`database/query`), then confirmed
directly against the real project, not assumed:
- `information_schema.columns`: all four new `profiles` columns exist with the expected
  types/defaults (`force_relogin_at timestamptz null`, `timeoff_pin_fail_count integer not null
  default 0`, `timeoff_pin_hash text null`, `timeoff_pin_locked_until timestamptz null`).
- `pg_extension`: `pgcrypto` installed.
- `pg_proc`: all 5 new functions exist (`has_timeoff_pin`, `set_timeoff_pin`,
  `verify_timeoff_pin`, `admin_force_relogin`, `clear_force_relogin`).
- End-to-end functional run against two throwaway profiles (impersonated via
  `set_config('request.jwt.claims', ...)`, since `auth.uid()` reads that GUC) — all against the
  REAL deployed functions, not a local re-implementation:
  - `has_timeoff_pin()` false before any PIN set, true after `set_timeoff_pin('1234')`.
  - `verify_timeoff_pin()` rejects a wrong PIN (`ok:false`), accepts the correct one (`ok:true`).
  - 5 consecutive wrong attempts locks out (`locked:true`) — and the lockout holds even against
    the genuinely correct PIN while active, confirming the lock isn't just "still wrong," it's a
    real time-boxed block (`timeoff_pin_locked_until` ~5 minutes out).
  - `clear_force_relogin()` with nothing pending correctly reports `false` (no-op), not an error.
  - `admin_force_relogin()` called by a non-admin/owner caller is refused with exactly
    `"not authorized"` (confirmed twice independently — once from a `manager`-role profile, once
    from a profile that LOOKED like it should be the admin test fixture but had been silently
    left at `role='manager'` by `handle_new_user()`'s auto-insert trigger firing on the `auth.users`
    insert before the test's own `on conflict (id) do nothing` profiles insert could apply its
    intended role — a real trap for any future live-DB test fixture that inserts into `auth.users`
    directly and assumes its own paired `profiles` insert "wins"; it doesn't, the trigger already
    ran. Fixed in the verification by an explicit `UPDATE profiles SET role='admin' ...` after the
    insert, not by changing the trigger).
  - `admin_force_relogin()` called by a confirmed real `role='admin'` caller correctly sets
    `force_relogin_at`.
  - `clear_force_relogin()` called by the target afterward correctly reports `cleared:true` and
    `force_relogin_at` reads back `null`.
- All throwaway rows (`profiles` + `auth.users`) deleted afterward — confirmed `0` remaining.

## Tests

- `src/__tests__/dispatch-session-security-2026-12-08.test.js` (22 tests) — `resolveSessionSecurityGate`
  against the REAL `canSeePanel`/`PANELS`/`isRestrictedToTimeOffOnly` (unmocked, same rigor as
  `dispatch-minimal-timeoff-shell-2026-12-06.test.js`), `onFreshSignIn`'s audit-log-only-when-
  something-cleared behavior, and a full `AuthGate` mount proving the gate is actually wired into
  `INITIAL_SESSION`/`SIGNED_IN` handling, not just correct in isolation (per CLAUDE.md's "would
  this verification still pass if the change were reverted?" bar).
- `src/__tests__/dispatch-force-fresh-login-2026-12-08.test.js` (12 tests) — `AdminUsersTab`'s
  "Force fresh login" row action (gate parity with "Role & Stores", confirm-to-proceed, honest
  failure surfacing) and `TimeOffPinGate`'s setup/skip/entry/lockout/recovery/already-unlocked
  paths.
- Full suite: 1060 files / 9956 tests, all passing. `npm run build`: clean, eager-payload budget
  751.10 KB / 850 KB (98.90 KB headroom).

## Not done / left for the owner

- The "Force fresh login" action lives only on Time Off's Users tab, not mirrored onto `admin.js`'s
  main Users tab — flagged above as a scope-limiting choice, not an oversight.
- No true server-side session revocation (Supabase refresh-token invalidation) — stated as a
  known limitation above, not built, since it isn't what the owner's actual ask needed.
