---
name: handoff-2026-12-22-overnight
description: Overnight Dec 21-22 handoff for the Time Off go-live (Jan 1, Oklahoma). What shipped overnight, the owner's top 10 for the morning, and the exact steps for the Resend bounce webhook. Roles only, no names (public repo).
metadata:
  node_type: handoff
  type: handoff
---

# Overnight handoff, Dec 21-22 (Time Off go-live track)

Test invite Dec 23, go/no-go Dec 26, live Jan 1 (Oklahoma only). The go/no-go checklist is
`memory/plan-timeoff-go-no-go-2026-12-26.md`; this note is the overnight delta plus the morning list.

## Shipped (all on main, CI green, full suite green on each)

| Version | What |
|---|---|
| v6.298 | Time-Off-only screen pinned to the viewport, so the top bar stays put on a phone |
| v6.299-6.301 | Announcements: send as Alert (in app), Email or both; bold/italic/links/lists, colors, highlight; one picture per announcement (login alert + email); "matched" count is now staged invites + real users only |
| v6.302 | Invite Status counts "Signed in" from real sign-ins (an account being created at send time no longer counts as accepted); by-store / by-patch view; one-click re-invite (admins only) |
| v6.303 | Communications tab: every email logged, bounces and spam complaints recorded and suppressed, automatic invite reminders at 4 days, 2 days and the last day before the 7-day link expires, 8am summary to the owner and the super admin |
| v6.304 | Invite Status measures link age from the newest link (invite or last reminder) |
| v6.305 | Startup retries of an incomplete checklist / drive-thru timer load now reach the screen (they used to clear the banner without updating the data) |
| v6.306 | Weekly coverage email, Monday 8am CT: GM gets their store; AS/OM/DO/VP get one roll-up; on by default with an opt-out switch; skipped when there is nothing to report |

Live checks run overnight:
- Comm console SQL read back: 3 tables, 4 reminder columns, 6 policies. RLS canary passed, rolled back.
- Reminder and summary workflows dry-run on main: both succeeded.
- Weekly digest dry run against live data, twice: locally (service key, reads only) and from GitHub Actions on main (force + dry_run, owner_only). Every read worked. 0 digests this week because there are no pending or approved requests yet ("nothing_to_report").

## Owner's top 10 for the morning

1. **Dec 23 test group (C1, due today).** Names, and confirm their emails. Invites go out from Time Off > Users.
2. **Resend bounce webhook** (steps below). Until it is set, sends are logged but a bounce or spam complaint never comes back, so the Communications tab can't show failures.
3. **Phone check with the super admin (B1-B5).** Sign-in with password and with an emailed code, request, approve, deny with a reason, cancel, sign out. Also confirm the top bar stays put while scrolling (v6.298).
4. **Test an announcement end to end.** Email + alert, with a color, a highlight and a picture. Employee emails are still owner-only, so the email lands in your inbox, marked with who it was meant for.
5. **Invite order (A10).** Approvers first, then crews. Send in waves of at most 100 per hour: sign-in emails are capped at 150 per hour by Supabase.
6. **Balances sign-off (A6)** with the super admin, against the staging sheet.
7. **Support staff access (C2).** 12-14 staged people with no store: Time Off works for them; decide what else they see.
8. **Office staff approver (C3).** Waiting on the office lead's answer. Until then those requests ring every Time Off admin's bell.
9. **"Start emails" (C4).** Two switches, both default to owner-only (fails safe):
   - the Edge Function secret `TIMEOFF_EMAIL_MODE=recipient` (request/decision/announcement emails);
   - the GitHub repository *variable* `TIMEOFF_EMAIL_MODE=recipient` (weekly coverage email).
   `TIMEOFF_EMAIL_ALLOWLIST` (same two places) lets a few real people get emails first.
10. **Weekly coverage email defaults to confirm.** Under 1 day of PTO or vacation counts as low. Admins and owners get no weekly email (they have the 8am summary). A request waiting over 3 days is flagged. In owner-only mode you get one preview per person who has something to report, which could be 20-35 emails on a busy Monday. Say if you'd rather it stay on dry run until Jan 1.

Not blocking Jan 1:
- **Messages (GM to their own benefit-program managers).** Build after Jan 1, per the owner.
- **Payback rule (C6).**
- **Office (99999) requests in no digest.** Requests filed under Office appear in nobody's weekly email; they show on the admin summary only.

## Resend bounce webhook — exact steps (owner)

1. In Resend: Webhooks > Add endpoint.
   - URL: `https://<project-ref>.supabase.co/functions/v1/resend-webhook`.
   - Events: email.sent, email.delivered, email.delivery_delayed, email.bounced, email.complained, email.failed.
2. Copy the endpoint's signing secret (starts `whsec_`).
3. Set it on the Edge Functions: `supabase secrets set RESEND_WEBHOOK_SECRET=<that value> --project-ref <project-ref>`. Do not paste it into chat.
4. Send one test event from Resend. A row should appear in the Communications tab with status delivered.

The function is deployed (v1) and refuses unsigned calls (401, measured overnight).

## Reminders go live on their own

`time-off-invite-reminders.yml` runs daily at 07:13 / 08:37 / 10:07 UTC. Invitees from Dec 23 get their first reminder around Dec 25-26 (4 days before expiry). Each reminder is a fresh 7-day link. Managers never send invites or reminders; only admins do, from Invite Status.

## Open on Mise's side

- Re-check the approval-routing read policy with the first non-admin approver who signs in.
- Older items: email-parse stability + one store's cash over/short gap (#232), FOB snapshot PR (#287), the CLAUDE.md condensing pass (#264), Marlowe's cross-panel number report (#273).
- Parked PRs #2561 / #2563 / #2565 have merge conflicts and are left alone on purpose (owner parked cached-first Home).
