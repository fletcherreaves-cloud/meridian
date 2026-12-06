# Time Off: deny-reason prompt + Denied Requests report (2026-12-06)

Owner asks, same night as the Reports org-tier fix (v5.961):

> "need to add a text block to input a reason when denying a request please. needs to be logged
> and communicated to employee"
>
> "also need to be able to see where i denied it in a report so it can be managed, undone or just
> reviewed"

## What was already there

`src/lib/supabase.js`'s `decideTimeOffRequest({id, status, comment})` already took a `comment`
param, already wrote it into `time_off_audit_log.after_data.comment`, and already folded it into
the requester's `notifyTimeOffEvent()` detail. **No UI call site ever passed one** -- all three
places a request can be denied (`ApprovalsTab`, `TeamCalendarTab`'s day drill-down,
`PersonDrilldownModal`'s request history) called `decide(id, 'denied')` with no third argument.
The owner's ask was the missing text box, not new plumbing.

## The fix

**`DenyReasonModal`** (`src/views/time-off.js`, right after `Banner`) -- one shared modal, reused
by all three deny buttons instead of three ad-hoc popups. Clicking "Deny" no longer denies
immediately; it opens this modal (optional textarea, "Shown to the employee and recorded in the
audit log"), and only "Deny request" actually calls `decide(id, 'denied', reason)`. Cancel denies
nothing. An empty reason is sent as `null`, not `''`, matching `decideTimeOffRequest`'s own
`comment || null` handling.

All three `decide()` functions (`ApprovalsTab` line ~712, `TeamCalendarTab` line ~994,
`PersonDrilldownModal` line ~1183) now take a `comment` 3rd param and thread it through to their
respective call (`decideTimeOffRequest` directly in `ApprovalsTab`; `onDecided`/`onDecide` props
in the other two, re-wired at `TimeOffPanel`'s two call sites to pass `comment` into
`decideTimeOffRequest({id, status, comment})`).

## Denied Requests report

New sub-section in `AdminReportsTab` ('denials', between Utilization and Sync Exceptions), with a
live denied-count on its own tab label. Built by `AdminDenialsTab`:

- Lists every `requests` row with `status === 'denied'`, newest-decided first.
- **The reason is NOT a column on `time_off_requests`** (schema-time-off.sql has no such column,
  only `decided_at`) -- it only ever existed as `after_data.comment` on a `request.deny` row in
  `time_off_audit_log`. So this loads the audit log once (`loadTimeOffAuditLog({limit:500})`,
  already existed, never called from any UI before this) and joins it to `requests` client-side
  by `targetId`, taking the newest `request.deny` entry per request id (handles a request that
  was denied, reopened, and denied again -- the log is already newest-first). One source of
  truth for "why", same as every other decision this panel logs; no new column, no write-path
  duplication.
- Shows who denied it (`actorId` -> `nameOf()`, the same roster-name lookup the Utilization
  report already uses) and when (`decidedAt`).
- **Undo (reopen)**: a confirm modal, then `undoTimeOffDenial({id, note})` -- a new thin wrapper
  in `supabase.js` over `decideTimeOffRequest({id, status:'pending', comment: note})`. Reopens to
  `pending`, not straight to `approved` -- an approver gets a genuine second look through the
  normal approve/deny flow (and, for vacation/pto, a normal balance-floor check on that second
  decision) rather than this button silently overriding the original call. `decideTimeOffRequest`
  now labels this transition `request.reopen` in the audit log (previously the status!=='approved'
  ternary would have mislabeled any non-approve status as `request.deny`, including a reopen) and
  sends the requester a "Time off request reopened for review" notification -- same
  logged-and-communicated treatment the original deny itself gets, since a reopened decision
  deserves the same visibility as the decision it undoes.

## Why reopen to pending, not straight to approved

Flipping a denial straight to "approved" from a report row would skip blackout-window checks and
any required override level a fresh approval goes through on the real Approvals tab -- bypassing
exactly the guardrails this panel otherwise enforces. Reopening to `pending` costs one extra
click (go decide it again, properly) in exchange for never silently approving a request that a
blackout or balance floor would otherwise have caught.

## Verification

- New `src/__tests__/dispatch-timeoff-deny-reason-2026-12-06.test.js` (8 tests): reason-prompt
  gating in all 3 UI call sites, empty-reason-as-null, Cancel denies nothing, Denied Requests
  report rendering + reason/who-denied join + "No reason was given." + Undo confirm flow.
- Updated one pre-existing assertion in `dispatch-time-off-team-calendar-2026-12-06.test.js`
  (`onDecide` now called with a 3rd `undefined` comment arg on approve, since approving never
  opens the deny-reason prompt).
- Full suite + build run before push; see commit for exact counts.

## Still open

- `decideBalanceChangeRequest`'s own `decisionNote` (balance-CHANGE requests, a different table
  from time-off requests) has the identical gap -- a `decisionNote` param that exists in
  `supabase.js` but no UI ever passes one. Out of scope here: the owner's ask was specifically
  about denying a time-off *request*, not a balance-change proposal. Worth the same fix later if
  asked.
