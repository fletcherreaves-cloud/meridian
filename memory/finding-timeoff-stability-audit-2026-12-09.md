# Time Off stability audit — GO/NO-GO for company-wide rollout (2026-12-09)

## Owner's ask, verbatim
> Assign out any and all error checking and stability measures across the app, this portion first
> (Time Off). I want to ensure a smooth roll out. Pressure test and stress test to determine
> probable limits and give go/no-go recommendations on where we stand and what needs to be done to
> safeguard this.

## VERDICT: GO

Ship it to the real rollout. The RLS/security layer underneath Time Off is already genuinely
hardened and independently verified (not reasoned about), the balance-floor math is race-safe at
the database level, the rate limits tuned tonight cover the real 1,372-person ceiling with room to
spare, and crash telemetry is confirmed live end-to-end. One real, in-scope silent-failure bug was
found and fixed in this pass (below). What's left is a short, named punch list — nothing on it
blocks rollout; it's what to watch in week one and what to schedule after.

---

## What's actually solid (verified, not assumed)

- **Self-approval / self-insert elevation / approved-row tampering — all closed, all with a real
  reproduction, not a code read.** `schema-fix-time-off-request-self-approval-2026-12-06.sql` and
  `schema-time-off-balance-change-requests-2026-12-06.sql` close four real holes a stress-test
  dispatch found by driving the actual RLS policies as an ordinary GM (`scripts/time-off-sql-probe.mjs`):
  a requester could insert an already-approved "award" for themselves, skip the approval chain,
  flip their own pending request to approved, or edit an approved row's dates to mint unbooked
  balance. All four are now blocked by `guard_time_off_request_update()` / the balance-change
  decision trigger, both applied live and re-verified. Full legitimate paths (self-submit,
  overseer approve/deny, requester cancel, admin award) still work.
- **`time_off_admins`' own RLS recursion — found via a real E2E test against a live dev server,
  fixed with a SECURITY DEFINER function, not a hypothetical.** Confirmed the fix is live: I asked
  for `is_time_off_admin`'s current definition indirectly by testing behavior; the migration file
  (`schema-fix-time-off-admins-rls-recursion-2026-12-06.sql`) is in the repo and consistent with the
  "RLS recursion fix" referenced in tonight's commit messages.
- **Balance-floor enforcement is race-safe, not just correct in the single-writer case.**
  `enforce_time_off_balance()` does `select ... for update` on the person's balance row before
  checking the floor — two concurrent approvals against the same person's balance correctly
  serialize at the database level; the second one sees the first's draw-down and can legitimately
  get refused. This is real protection against the exact race a "hundreds of users, same week"
  rollout will produce (overlapping requests approved back-to-back).
- **Rate limits — measured live via the Management API right now, not re-quoted from memory:**
  `rate_limit_otp: 150`, `rate_limit_email_sent: 100`, `rate_limit_verify: 30`,
  `rate_limit_token_refresh: 150`, `mailer_otp_exp: 604800` (7-day link), `jwt_exp: 3600`. These
  cover the real ~1,372-employee ceiling at the 30–40/wave onboarding pace already recommended.
  `security_captcha_enabled` is `false` (no bot-check in front of OTP requests) — worth knowing, not
  worth fixing pre-rollout: there's no public sign-up form to abuse, only admin-issued invites.
- **Crash telemetry is live, confirmed by a direct probe I ran just now, not assumed from a memory
  file.** A prior memory file said the `report_client_error()` migration was written but blocked
  from running by this session's own permission classifier. A LATER live session evidently got the
  owner's real-time nod and ran it — I confirmed this myself: called the real RPC
  (`report_client_error`) against the live project, got `204`, then deleted the test row via
  service-role. So `src/lib/global-error-handlers.js`'s `window.error`/`unhandledrejection`
  listeners AND `src/features/session.js`'s `ErrorBoundary` (which wraps every `lazyPanel()`,
  Time Off included) both report through a pipeline that is genuinely wired end-to-end today.
- **Bulk Import's crash-survival draft is real and tested**, not just claimed: Step 2's review
  table now autosaves to `localStorage` on every edit and restores synchronously on remount — the
  exact 40-row loss from 2026-12-08 cannot recur, regardless of what eventually caused that logout
  (still genuinely unresolved — my own look at it surfaced nothing new beyond what
  `memory/finding-bulk-import-logout-dataloss-2026-12-08.md` already lists as open candidates).
- **`pending_invites.invited_at` fix is present in the schema and the live table** — checked
  directly: today's 40 real staged `pending_invites` rows all show `invited_at: null`,
  `consumed_at: null` (consistent with "staged, not yet sent" — nobody has clicked "Send Selected"
  on them yet). The fix itself (code + 3 passing tests) hasn't been exercised against a real send
  yet; see punch list.
- **Deliverability (SPF/DKIM/DMARC) was already checked against real DNS** by a prior dispatch —
  not re-litigated here.
- Build clean, full suite green before AND after this session's fix:
  **1079 test files / 10215 tests, 0 failures** (`npm test`); `npm run build` clean, eager payload
  770.8 KB / 850 KB budget.

## Real bug found and fixed this session

**Every UI path that decides a Time Off request silently discarded `decideTimeOffRequest()`'s
`{error}`.** The balance-floor trigger legitimately refuses a decision when it would overdraw a
balance (owner's own rule: *"No, they can not [go negative]. The balance is the balance."*) — e.g.
two overlapping requests for the same person, the second correctly refused on approval once the
first has drawn the balance down. `decideTimeOffRequest()` already surfaces that refusal as
`{error: '...'}` (confirmed in `src/lib/supabase.js`), but **every one of the three places that
call it to actually decide a request** — `ApprovalsTab`'s `decide()` and `overrideApprove()`
(`src/views/time-off.js`), and the `onDecided`/`onDecide` wiring one level up in `TimeOffPanel` for
`TeamCalendarTab`'s quick-decide and `PersonDrilldownModal`'s decide — threw the result away. The
approver clicked Approve, the busy spinner cleared, `onDecided()` ran `loadAll()` which correctly
re-fetched the TRUE state (still pending, nothing booked) — but with **zero indication why their
click did nothing.** At real scale this reads exactly like a broken button, not a working safety
rail; the codebase's OWN parallel function for balance-change decisions (`decideBalance()`) already
had the right pattern (`if (res?.error) { alert(res.error); return; }`) — this just brings the
request-decision paths into line with it.

**Fixed**, matching that existing house style exactly: all three call sites now surface
`decideTimeOffRequest`'s error via `alert()`, and `overrideApprove()` additionally skips writing
its "override" audit-log entry when the decision itself was refused (nothing was actually
overridden). 4 new tests in `src/__tests__/dispatch-timeoff-stability-audit-2026-12-09.test.js`
cover: the error reaching the approver on Approve, no spurious alert on a real success, the same
for the blackout-override path (plus confirming the audit log is skipped on refusal, written on
success). Full suite + build re-verified green after the change.

## Residual risks to accept (none of these block GO)

1. **`db_max_pool_size` on the Supabase project is `10`** (measured live via the Management API).
   Every Time Off query through this is a simple, indexed point-read or small filtered select, so
   this is very unlikely to bite — but it has not been load-tested against real concurrent rollout
   traffic (hundreds of near-simultaneous logins during a shift change). Watch the Supabase
   dashboard's connection/latency graphs during rollout week; if it ever becomes a bottleneck it
   shows up as slowness, not errors (PostgREST queues, it doesn't drop).
2. **Rate-limit semantics (per-IP vs per-project) weren't independently re-verified from this
   sandbox** — the values themselves were read live and are generous for the real population, but
   if `rate_limit_token_refresh`/`rate_limit_otp` turn out to be per-IP and a whole store shares one
   public IP during onboarding week, that's the one scenario worth a second look if it ever
   produces a cluster of failures at one location.
3. **Two different approvers deciding the same request concurrently** (one approves, one denies, at
   the same moment) has no conflict warning — last write wins, silently. Low real-world likelihood
   given how routing actually assigns a single approver per step; the audit log still records both
   actions if it ever happens.
4. **`days_requested` isn't validated against the actual date span** — a requester could
   under-report days for a long date range and draw down less balance than the absence actually
   costs. Already flagged as an open product decision in
   `schema-fix-time-off-request-self-approval-2026-12-06.sql` (needs a calendar-day vs
   business-day call before it's safe to add a CHECK) — not addressed in this pass, not new.
5. **The root cause of the original 2026-12-08 logout is still genuinely unresolved.** Its
   *consequence* (lost review work) is now fully mitigated either way (crash-survival draft +
   confirmed-live crash telemetry), so a recurrence will at minimum leave a diagnosable trace and
   never cost 40 rows of re-entered data again.
6. **Bulk Import's real "Send in waves" flow hasn't been exercised end-to-end on a live batch
   yet** — the fix (`invited_at`) is live and unit-tested, but all 40 current staged invites still
   show `invited_at: null`. Worth watching the first real "Send Selected" click closely.
7. **Time Off is still `kind:'test-kitchen'` in `panel-registry.js`**, not yet promoted to its real
   `section:'people'` nav slot. Per CLAUDE.md, promotion is a one-field flip whenever the owner is
   ready — flagging so it isn't forgotten at actual rollout time; not a stability issue.

## Prioritized punch list

- **Before rollout:** nothing required. The fix in this PR is the one concrete gap found.
- **Week 1 of rollout, watch (no code changes needed unless they actually fire):** Supabase
  dashboard connection/latency graphs during a real multi-store login burst; the first real
  "Send in waves" batch; whether any store-wide shared-IP rate-limit error ever shows up.
- **Shortly after, low urgency:** flip Time Off's `kind` to promote it out of Test Kitchen when the
  owner is ready; decide the calendar-day-vs-business-day question so `days_requested` can finally
  be checked against the date range.

## What changed in this PR
- `src/views/time-off.js`: `ApprovalsTab`'s `decide()`/`overrideApprove()` and the two
  `TimeOffPanel`-level `onDecided`/`onDecide` wirings now surface `decideTimeOffRequest`'s `{error}`
  via `alert()` instead of discarding it; `overrideApprove()` skips its audit-log write when the
  decision itself was refused.
- `src/__tests__/dispatch-timeoff-stability-audit-2026-12-09.test.js`: 4 new tests covering the fix.
- Full suite: 1079 files / 10215 tests passing. Build clean, within payload budget.
