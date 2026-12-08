# Finding: Bulk Import capacity/scale audit ahead of real multi-wave rollout (2026-12-08)

Owner ask, verbatim: "lets get someone on any other yet uncovered issues we may run into including
capacity, usage load, recommended onboarding levels or numbers per batch and frequency. can we
automate it." Dispatched before any real multi-wave rollout beyond the first 40-person batch
(`memory/finding-bulk-import-logout-dataloss-2026-12-08.md` / `memory/finding-bulk-import-invite-
email-2026-12-08.md`).

## 1. Deliverability — checked against real DNS, not assumed
`notify.meridianbi.app` (the domain wired as Auth SMTP sender the same day) has a valid DKIM
record (`resend._domainkey...`, real RSA public key), Resend's modern Return-Path SPF setup
(`send.notify.meridianbi.app` → `send.forge.rmta.net`, a real SPF record there), and an org-level
DMARC record (`meridianbi.app`, `p=none`) that covers the subdomain. DKIM-aligned DMARC pass plus
a published (even monitor-only) DMARC record is what Gmail/Yahoo's 2024 bulk-sender rules actually
require — **not misconfigured.** The only real unknown is zero sending history on this domain
before tonight (a reputation question, not a config one) — 40 at once was a reasonable first real
volume to test it with.

## 2. Real scale — not a guess
40 staged the night this was measured, 5 real `profiles` rows exist today. The real eventual
ceiling: **1,372 Active employees in `lifelenz_employee_roster`** across the ~27 stores (252
Terminated excluded from that count). Batch-size/frequency recommendations below are built off
this number, not a vibe.

## 3. Supabase Auth rate limits — found and fixed one more beyond the two already raised
Beyond `rate_limit_email_sent` (2→100/hr, done earlier the same day) and `mailer_otp_exp`
(3600s→604800s, the 7-day link validity): **`rate_limit_otp` was still the default 30/hour** —
this governs the sign-in-link *request* itself (the `/auth/v1/otp` call Bulk Import's
`sendSelected()` makes), a separate cap from the email-send one, and would have silently capped a
real batch well before 40-100 people. **Raised to 150/hour, confirmed live** (`GET config/auth`
read back `rate_limit_otp: 150`). `rate_limit_verify` (30, governs link *redemption*, not sending)
was left alone — worth knowing if many people at one store click within the same hour off shared
store Wi-Fi, but not a problem to pre-emptively solve without evidence it's actually hit.

## 4. Real bug found and fixed: "already sent" was invisible across a reload
`pending_invites.consumed_at` is set ONLY by `handle_new_user()`'s trigger on a REAL first
`auth.users` insert — i.e. the person actually signing in. It was NEVER set by a successful send.
Before this fix, "an invite email already went out, nobody's signed in yet" and "this person has
never been sent anything" were indistinguishable in the data — `src/views/bulk-import.js`'s
`readyToSend` list showed both identically, and the only record of an actual send was component-
local React state (`sendMsg`), wiped by any reload. **A reload between wave 1 and wave 2 of a
real batch left zero way to tell who'd already been emailed — the exact double-send risk this
whole feature is supposed to prevent.**

Fixed:
- New column `pending_invites.invited_at` (`supabase/schema-pending-invites-invited-at-2026-12-08.sql`,
  applied live, confirmed via a direct REST read).
- `markPendingInviteSent(email)` (`src/lib/supabase.js`) — set client-side the instant
  `signInWithOtp()` succeeds, since no server-side trigger signal exists for "a send succeeded."
  Best-effort/non-blocking, same posture as every other fire-and-forget write in this file.
- `loadPendingInvites()` now reads `invited_at` back; "Send in waves" shows a visible
  **"Invited Xh ago — resend?"** pill on any row with it set, so re-selecting an already-invited
  person is a deliberate choice, not an accident born of not knowing.
- Test: `dispatch-bulk-onboarding-import-2026-12-08.test.js` — send → reload → pill shows.
  Full file 56/56, full suite 10211/10211, build clean.

## 5. Automation — scoped as a proposal, deliberately not built
Feasible with zero new infra: the exact `scripts/sage-run.mjs` + GitHub Actions cron pattern this
repo already proves out could auto-send N staged-not-sent invites per day. **Recommendation is to
stay manual for now anyway** — the owner is the one who'd want to time a store's invites with that
GM's own heads-up to their crew; a bot silently blasting a store with no warning is a worse first
impression than a slightly slower manual rollout. If automation is wanted later it's a half-day
build on a proven pattern, not a research project — revisit if manual sending becomes the actual
bottleneck, not preemptively.

## Recommendation
**30-40 people per wave, 1-2 waves/day for the first week** (lets the brand-new sending domain
build reputation gradually rather than dumping hundreds of cold sends on day one), then scale up
freely once that first week looks clean — the `invited_at` fix makes a bigger batch safe either
way, reputation is the only remaining reason to pace it. At 30-40/day, the full 1,372-person
rollout finishes in roughly 3-4 weeks if run daily, longer if run less often — entirely the
owner's call on pace, not a hard constraint.

## One thing nobody could check from here
Resend's own account-level sending quota/pricing tier was not checked — the API key is
deliberately not retained in this session (same handling as every other secret this session has
touched), so no authenticated Resend API call was made. Worth a quick look in the Resend dashboard
directly before a week of heavy sending, independent of anything above.
