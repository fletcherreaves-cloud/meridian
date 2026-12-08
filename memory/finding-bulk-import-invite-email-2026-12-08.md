# Finding: Bulk Import invite email — branding, 7-day validity, SMTP, resend protocol (2026-12-08)

## Context
Following the Bulk Import 40-row test (`memory/finding-bulk-import-logout-dataloss-2026-12-08.md`),
the owner asked to see what the actual invite email looks like, then asked to (1) brand it with
help/support info, (2) increase the sign-in link's validity since invitees "will not be sitting
waiting on the email," and (3) wire it through the same Resend account `send-push` already uses so
it sends as "Meridian," not "Supabase Auth."

**This is all Supabase Auth PROJECT CONFIG, not application code or a SQL migration.** There is no
`schema-*.sql` file for any of it — it lives in the Supabase project's Auth settings, changed here
via the Management API (`PATCH /v1/projects/{ref}/config/auth`), under the standing live-session
schema/DDL authorization in CLAUDE.md. Re-run via that same endpoint (or the dashboard: Authentication
→ Emails / Authentication → SMTP Settings / Authentication → Rate Limits) if any of this needs
changing again.

## What was measured, before touching anything
Read `GET /v1/projects/{ref}/config/auth` first. Confirmed:
- `mailer_templates_custom_contents.MAILER_TEMPLATES_MAGIC_LINK_CONTENT: false` — the magic-link
  email was still Supabase's own unedited default (plain "Your sign-in link" / "Follow the link
  below to sign in. This link expires shortly...", Supabase's own anti-spam "Opt out of these
  emails" footer).
- `smtp_host`/`smtp_user`/etc were all `null` — the project was on Supabase's own shared mailer,
  not a custom SMTP provider. That's *why* the sender showed as "Supabase Auth" and the opt-out
  footer was present — that footer is specific to Supabase's shared free-tier sending
  infrastructure, not something a template edit alone can remove.
- `mailer_otp_exp: 3600` (1 hour) — this one field governs the magic-link URL's validity, same as
  the OTP-code flow.
- `rate_limit_email_sent: 2` — a built-in per-project send-rate cap, independent of mailer
  provider. Hit this directly mid-session (two real test sends ~4 min apart 429'd a third) —
  **this would have silently crippled a real 40-person "Send in waves" batch** had it not been
  raised before the owner actually tries it.

## What changed
| Setting | Before | After |
|---|---|---|
| `mailer_subjects_magic_link` | `Your sign-in link` | `Your Meridian sign-in link` |
| `mailer_templates_magic_link_content` | Supabase default (see above) | Branded HTML — Meridian wordmark in house gold (`#f5bc00`), a gold CTA button, "This link is valid for 7 days and can only be used once," "Questions getting started? Talk to your GM or district manager." No `{{ .Data.name }}` personalization — deliberately left out: that template variable is only populated when the CALLER passes a `data` option to `signInWithOtp`, and several real call sites (ForgotEmailScreen's password-reset OTP, among others) never pass one — referencing a missing `.Data` field risks a template execution error that would break EVERY magic-link email project-wide, invites included. Not worth the personalization. |
| `mailer_otp_exp` | `3600` (1 hour) | `604800` (7 days) — owner ask, confirmed "7 days is great" |
| `rate_limit_email_sent` | `2` | `100` |
| `smtp_host` / `smtp_port` / `smtp_user` / `smtp_sender_name` / `smtp_admin_email` | all `null` (Supabase's own shared mailer) | `smtp.resend.com` / `465` (**string**, not int — the API rejects a numeric port with `smtp_port: Invalid input: expected string, received number`) / `resend` / `Meridian` / `notifications@notify.meridianbi.app` — same Resend account/domain `send-push`'s `RESEND_API_KEY` already uses. `smtp_pass` = the Resend API key (owner re-pasted it live for this; not retained/echoed, same handling as the earlier `send-push` key rotation). |

## Open, owner-flagged TODO — do not forget
**Owner explicitly said he wants to wordsmith the email body copy himself later** ("i can update
body of message later, don't let me forget"). The exact current HTML is in this file's table
above and live in the Supabase project's `mailer_templates_magic_link_content` setting — there is
no code artifact to grep for it, so if a future session is asked to help with it, start from a
fresh `GET /v1/projects/{ref}/config/auth` read, not from this file's copy (which may already be
stale by then).

## A real gotcha, measured — config propagation lag
A `PATCH` to `config/auth` returns 200 immediately with the new values echoed back, and reading
`GET` right after confirms them — but the actual mailer took noticeably longer to pick up the
change than the API response suggested. Observed directly: the SENDER NAME change ("Supabase
Auth" → "Meridian") was live within a few minutes, but the BODY CONTENT change was still serving
the stale default on a send that happened several minutes after sender name had already updated,
on the exact same propagation wave. **Never trust the Management API's read-back as proof a change
reached real outbound mail — always send one more real test after a config change and visually
confirm it, the same "measure it, don't reason about it" rule as everywhere else in this repo.**

## Resend protocol for a lapsed invite (now documented in-app too)
No special procedure exists or is needed. `pending_invites.consumed_at` is only set by
`handle_new_user()`'s trigger, which only fires on a REAL first `auth.users` insert — i.e. the
person actually clicking the link and signing in. An expired, never-clicked 7-day link simply
leaves that row exactly as it was: staged, `consumed_at` still null, still showing up in Bulk
Import Step 3's "staged, not sent" list indefinitely. An admin re-sends by re-checking that same
row and clicking "Send Selected" again — generates a brand-new link, no duplicate-account risk,
no cleanup step.

## Where this is now documented for users, not just here
Folded directly into the existing `timeoff_onboarding_guide` KB article (`src/engine/
forecast.js`'s `KB_ARTICLES`) rather than a new, harder-to-find article — new "### The invite
email itself" section covers the branding/sender, the 7-day validity, the lapsed-link resend
protocol, and the Bulk Import crash-survival draft (`memory/finding-bulk-import-logout-
dataloss-2026-12-08.md`'s fix) in one place, since all four came out of the same real conversation
and the same InfoIcon is where an admin would look for any of them. Covered by 2 new tests in
`src/__tests__/dispatch-kb-timeoff-onboarding-guide-2026-12-08.test.js`.
