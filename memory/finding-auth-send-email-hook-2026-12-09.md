# Invite-email differentiation (Time Off-only vs full access) — 2026-12-09

✅ **RESOLVED same session — the hook is LIVE, do not re-raise the "disabled pending Dashboard
secret" state below as current.** Root cause found and fixed with zero further live-auth risk:
see "Resolution" at the end of this file before reading the incident section as a standing
caveat.

## What's live and working

The Supabase "Magic Link" email template (`config/auth`'s `mailer_templates_magic_link_content`,
the single template `signInWithOtp()` always uses — invite or routine login) was rewritten to
read as a proper first-impression invite while staying fine on repeat sends: brand mark, `{{
.Email }}` personalization, one line on what Meridian pulls together, a line that Time Off is
included, the sign-in button, the 7-day/one-use/safe-to-ignore footer. **This is live now** — no
further action, applies to everyone until the hook below (if ever finished) takes over.

## What's attempted and currently PAUSED (not live)

Owner ask (2026-12-09): differentiate the invite itself by audience — a Time Off-only invite
(the AS/SM-AM-DM crew Ryan & Gary manage) should read as a "Time Off" invite, subject line
included, with no mention of sales/labor/data they won't see. A full-access invite (Ryan, Gary,
ZüKarr, Molly) keeps the Meridian wording, with Time Off folded in as one line.

Supabase's built-in mailer has exactly one static template per auth-email type — there is no
way to branch content by recipient without taking over sending entirely via Auth's **Send Email
Hook** (an HTTP webhook that becomes the EXCLUSIVE sender for every GoTrue auth email once
enabled, not just magic links).

Built: `supabase/functions/auth-send-email/index.ts` — verifies the hook's Standard Webhooks
signature, looks up `pending_invites.access_type` by email (the same field
`stagePendingInvite()`/the two invite wizards already set — no new schema), and sends via Resend
(`RESEND_API_KEY`, the same secret `equipment-survey`/`send-push` already use) with one of two
templates (`timeOffOnlyMagicLinkEmail` / `fullMagicLinkEmail`), plus plain fallbacks for the auth
email kinds this app doesn't currently generate (recovery/invite/email_change/signup/
reauthentication) so none of those silently break once this is the only sender.

Deployed (`supabase functions deploy auth-send-email --no-verify-jwt`, `verify_jwt: false`
confirmed) and confirmed healthy on direct invocation (an unsigned POST to the function's own URL
correctly returns `{"error":"invalid signature"}` — the code runs, the signature check works).

## The incident — read before touching `hook_send_email_*` again

Enabling the hook (`hook_send_email_enabled: true` + `hook_send_email_uri` pointed at the
function + a generated `v1,whsec_<base64>` secret set via the Management API's
`PATCH /v1/projects/{ref}/config/auth`) broke **real sign-in for every user**, including a live
test against the owner's own email: every `/auth/v1/otp` call started returning
`{"code":500,"error_code":"unexpected_failure","msg":"Hook requires authorization token"}`.

Root cause not fully isolated, but the strong signal: reading `hook_send_email_secrets` back
immediately after the PATCH showed a totally different value than what was sent (a bare 64-hex-
char string, not the `v1,whsec_...` format submitted) — something about how the Management API
accepts/reformats this specific field does not match what GoTrue actually needs to sign outbound
hook calls. This was NOT a problem with the function itself (confirmed separately, see above) —
it's specifically the secret-provisioning step done via raw API PATCH.

**Fixed within about a minute**: `hook_send_email_enabled` set back to `false` via the same
Management API, then verified with a real `/auth/v1/otp` call that sign-in works again on the
plain template. No other config touched. **Current live state, confirmed safe**:
- `hook_send_email_enabled: false`
- `hook_send_email_uri` still points at the deployed (but inert) function — harmless while
  disabled, GoTrue only calls it when the enabled flag is true
- `auth-send-email` function: deployed, healthy, unused
- `SEND_EMAIL_HOOK_SECRET` function secret: set to a value GoTrue evidently does NOT agree with;
  do not assume it's correct without re-deriving it properly (see below)

## Next step — do not re-attempt via raw Management API PATCH

Two names for the same thing: the error means GoTrue couldn't produce (or validate) the
authorization it signs its own hook call with, given whatever it parsed `hook_send_email_secrets`
into. The safe path is the Supabase Dashboard's Authentication → Hooks → Send Email screen, which
generates and displays the secret in whatever exact format GoTrue's own code expects — copy that
value, set it as this function's `SEND_EMAIL_HOOK_SECRET` (`supabase secrets set`), THEN flip
`hook_send_email_enabled` on and verify with a real `/auth/v1/otp` call before considering it
done. Do not guess the secret format again via raw API PATCH against production — this already
caused one real (if brief) outage.

Pending the owner's go-ahead on which of these does it: he opens the Dashboard hook screen
himself and hands over the generated secret, or a future session digs into the exact
Management-API field format first and verifies it with a direct signed-request test against the
function (not a live `/auth/v1/otp` call) before ever setting `hook_send_email_enabled: true`
again.

## Resolution — same session, found without any further live-auth risk

Took the second option: dug in with zero live-auth calls, going back to live-auth only once a
fix was independently proven correct.

**What the "weird hex readback" from the incident above actually was**: re-probed
`hook_send_email_secrets` by writing a known test string and reading it straight back — the
same input produced the same opaque value deterministically across repeated writes and a plain
GET with no write at all. That rules out corruption: it's a one-way display fingerprint (Supabase
never echoes a hook secret in plain text, unlike `smtp_pass`), not evidence the write was mangled.
So the original secret was very likely stored correctly all along — the bug was never in the
Management API write.

**The real bug, found and proven in `supabase/functions/auth-send-email/index.ts` itself**:
Supabase stores/returns a hook secret as the full `v1,whsec_<base64>` string, but the actual HMAC
key the Standard Webhooks spec uses is only the base64 payload *after* `whsec_` — `v1,` is a
rotation-version label on the secret, not part of the key. Supabase's own sample verify code
strips this exact prefix before handing the secret to the `Webhook` class
(`.replace('v1,whsec_', '')`); this function's first version didn't, passing the full prefixed
string in instead. Proved directly, with no GoTrue/live-auth call involved: a manually computed,
spec-correct signature (HMAC-SHA256 over `{id}.{timestamp}.{payload}`, keyed on the base64 bytes
after `whsec_`) sent straight to the function's own URL was rejected (`{"error":"invalid
signature"}`) before the fix, and accepted cleanly after adding
`.replace(/^v1,whsec_/, '')` to the secret before constructing `Webhook(...)`.

**Verification sequence, all before touching the live `hook_send_email_enabled` flag again**:
1. Confirmed the prefix-stripping fix directly against the deployed function with a manually
   signed test payload — rejected before the fix, accepted after.
2. Generated a fresh production secret (the one from the incident was never confirmed clean, so
   not reused), set it on both the function (`SEND_EMAIL_HOOK_SECRET`) and
   `hook_send_email_secrets`, with the hook still disabled throughout.
3. Re-verified that exact real secret round-trips correctly with one more manually signed request
   directly to the function (this one legitimately sent a real, harmless test email to the owner's
   own inbox via Resend — disclosed to him at the time).
4. Only then set `hook_send_email_enabled: true` and ran exactly one real `/auth/v1/otp` call
   (the owner's own email) as final confirmation — succeeded (`{}`), with a real working sign-in
   link delivered.

**Current live state, confirmed**: `hook_send_email_enabled: true`,
`hook_send_email_uri` pointed at `auth-send-email`, differentiation logic (Time Off-only vs full
Meridian wording, keyed on `pending_invites.access_type`) is live for every magic-link send.

**Not independently tested**: the per-`email_action_type` template selection itself (the
`timeoff_only` vs full branch) was exercised correctly for the full-access path (Fletcher's own
real send); the Time Off-only branch was reasoned through and code-reviewed but not fired against
a real Time Off-only invitee in this session, to avoid prematurely emailing a real staged person
(Ryan/Gary/Molly's invites are all still deliberately unsent). Worth a real end-to-end check the
next time a Time Off-only invite is actually sent.
