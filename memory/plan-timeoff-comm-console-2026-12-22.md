# Time Off communication console (v6.303, 2026-12-22)

Owner ask, 2026-12-21: pick how many invite reminders go out and on which days, send them automatically, log every
email by person and time, handle bounces, send admins a daily summary of what went out / worked / failed, all in one
"communication console". Owner decisions the same day: default reminders 4 days before the link expires, 2 days before,
last day; the daily summary goes to the owner and the Time Off super admin from office staff only; managers do not send
invites or reminders; the summary goes at 8am.

## What shipped (code, not yet live: needs the steps at the bottom)

| Piece | Where |
|---|---|
| Schema: `email_log`, `email_suppressions`, `time_off_comm_settings`, reminder columns on `pending_invites` | `supabase/schema-timeoff-comm-console-2026-12-22.sql` (+ `.rollback.sql`) |
| Pure rules (reminder schedule, summaries, needs-attention, log filter, summary email) | `src/engine/time-off-comms.js` |
| Edge-function helpers (status only moves forward, Svix verify, logging that never throws) | `supabase/functions/_shared/email-log.js` |
| Logging in the auth hook (invite / invite_reminder / sign_in / auth_other) + "Reminder:" subject | `supabase/functions/auth-send-email/index.ts` |
| Logging in Time Off notices / announcements | `supabase/functions/send-push/index.ts` (`emailLogKindFor` in `push-targets.js`) |
| Delivery webhook | `supabase/functions/resend-webhook/` (`handler.js` = logic) |
| Fix email for an account that never signed in | `supabase/functions/invite-fix-email/` (`plan.js` = gate) |
| Overnight reminders | `scripts/timeoff-invite-reminders.mjs`, `.github/workflows/time-off-invite-reminders.yml` |
| 8am summary | `scripts/timeoff-comm-summary.mjs`, `.github/workflows/time-off-comm-summary.yml` |
| Console tab (lazy chunk) | `src/views/time-off-comms.js`, data in `src/lib/time-off-comms-data.js`, tab in `time-off.js` `visibleTimeOffTabs` |

## Design decisions

**Reminder rule** (`inviteReminderState`). Sign-in links last 7 days (live `mailer_otp_exp = 604800`). The cycle is
anchored on `pending_invites.invited_at`, which every manual send already rewrites. Setting `d` = "d whole days left on
the original link": due once `now >= invited_at + 7d - (d+1) days` (0 = last day). Each reminder sends a fresh 7-day
link, but the anchor never moves, so reminders stop after the last configured one and cannot loop. A missed night sends
one reminder (the latest window) and marks both done. Never two automated sends to one person within 20 hours of each
other or of the manual invite.

**Bookkeeping, and why a manual re-invite needs no client change.** The job writes `reminder_anchor` = the `invited_at`
it worked from, `reminder_offsets_sent`, `last_reminder_at`, `reminder_count` (lifetime). When `invited_at` moves (a
manual re-invite from Users, Invite Status or the console), `reminder_anchor` no longer matches and the sent list is
treated as empty: a fresh cycle. The job never touches `invited_at`.

**How a reminder is sent and tagged.** Same path a manual re-invite takes once the account exists: `signInWithOtp`
with `shouldCreateUser:false` (anon key) -> Auth hook -> `auth-send-email` -> Resend. Right before each request the job
inserts a `queued` `invite_reminder` row; the hook claims the newest queued row for that address within 15 minutes,
adds "Reminder:" to the subject plus one line ("you haven't signed in yet, here's a fresh link"), and writes Resend's
message id onto that row. No new template.

**Throttle.** Live `rate_limit_otp = 150`/hour. Each run sends at most 60, less every invite / reminder / sign-in link the
log shows in the trailing hour, capped so the hour stays at or under 100. 4 s between sends. Three runs overnight
(07:13, 08:37, 10:07 UTC); leftovers are reported as deferred and picked up by the next run.

**Status only moves forward** (`nextEmailStatus`): queued < sent < delayed < delivered < failed < bounced < complained.
A webhook for an id we never logged: bounce / complaint / failure is still recorded as kind `other`; sent / delivered /
delayed is ignored. Only a permanent (or untyped) bounce or a complaint flags the address in `email_suppressions`.

**Who sees what (RLS).** Writes to `email_log` / `email_suppressions`: service role only. Reads: a Time Off super
admin sees every log row; a store-scoped Time Off admin sees only rows whose `loc` is one of their stores (same posture
as the 2026-12-19 `pending_invites` policy), and a row with no store is super-admin only. Bounce flags carry no store, so
only super admins read or clear them (column grant: `cleared_at`, `cleared_by` only). Settings: Time Off admins read,
super admins write. This is narrower than "every Time Off admin reads the log" in the original brief, on purpose: an
unscoped log would be a side door to other stores' employee emails.

**Fix email.** Three cases (`fixEmailCase`): staged, no account -> move the staged invite (`changePendingInviteEmail`);
account that has NEVER signed in -> `invite-fix-email` (super admins only; refuses admin/owner accounts and a taken
address) moves the auth email, `profiles.email`, the staged invite (clearing `invited_at` + reminder cycle) and routing
rules, writes `time_off_audit_log`, then the browser re-invites; HAS signed in -> refused, the person changes it from
their Time Off profile. An admin-side change of an active account's login email hands the account to whoever holds the
new address, so it is not built.

**Summary recipients** are exactly `time_off_comm_settings.summary_recipient_ids`. Not routed through
`resend-notify.mjs`'s owner-only digest gate (it would drop the second recipient the owner asked for). Seeded empty:
ids are not written into a public repo.

## Deferred / known gaps (be honest about these)
- Nothing here is deployed or applied. The edge functions were not run under Deno in this sandbox; the Svix verifier is
  tested against a spec-built signer, not a real Resend event. Use Resend's "send test event" after deploy.
- Invite Status (v6.302 `inviteAcceptanceReport`) still counts "Link expired" 7 days from `invited_at` and does not
  know about reminder links. After the SQL is live, `loadPendingInvites` can select `last_reminder_at` and the report can
  use the later of the two. Not done here because that loader would error (and blank Users) if run before the SQL.
- The console's Re-invite leaves the staged Time Off admin grant off (`grantAdmin:false`), so it can never change an
  admin's tier; v6.302's Invite Status re-invite re-applies the staged grant. Pick one behaviour.
- No retention/pruning on `email_log` (every routine sign-in link is logged too).
- Store-scoped admins cannot see or clear bounce flags.
- If a bad address came from LifeLenz (`lifelenz_employee_contact`), fixing it here does not fix it at the source.
- In owner_only email mode every Time Off notice is logged as sent to the owner (true, but noisy).

## Steps to go live (coordinator, in this order)
1. Apply `supabase/schema-timeoff-comm-console-2026-12-22.sql` (Management API). Read back: the three tables, the seed
   row (`reminder_days = {4,2,0}`, `reminders_enabled = true`), the four `pending_invites` columns, the policies.
2. Deploy edge functions (each bundles `../_shared/email-log.js` automatically):
   `supabase functions deploy auth-send-email --no-verify-jwt`
   `supabase functions deploy send-push`
   `supabase functions deploy resend-webhook --no-verify-jwt`
   `supabase functions deploy invite-fix-email --no-verify-jwt`
3. Owner: Resend dashboard > Webhooks > add endpoint `https://<project-ref>.supabase.co/functions/v1/resend-webhook`,
   events `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`,
   `email.failed`; copy its signing secret.
4. `supabase secrets set RESEND_WEBHOOK_SECRET=<that secret>` (never echo or commit it). Until this is set the webhook
   rejects everything (401) and log rows stay at "sent".
5. GitHub secrets: none new. The workflows use `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, all already in use by other workflows.
6. Merge the PR. Then Time Off > Communications > Settings: tick the two summary recipients, Save.
7. Smoke: dispatch "Time Off Invite Reminders" with `dry_run=1`; dispatch "Time Off Email Summary" with `force=1`,
   `dry_run=1`, then once with `force=1` for real; Resend "send test event" to the webhook (expect 200 in the function log).
8. RLS check per the 2026-12-16 rule (anon key + test-user JWT): a GM sees 0 `email_log` rows; a store-scoped Time
   Off admin sees only their stores; only super admins read `email_suppressions` or write settings.

Rollback: disable the two workflows, delete the Resend endpoint, then `supabase/schema-timeoff-comm-console-2026-12-22.rollback.sql`.
Redeploying the previous `auth-send-email` / `send-push` is optional: their logging is a no-op without the table.
