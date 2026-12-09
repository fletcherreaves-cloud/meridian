# Invite-email differentiation (Time Off-only vs full access) — 2026-12-09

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
Zukaar, Molly) keeps the Meridian wording, with Time Off folded in as one line.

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
