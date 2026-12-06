# Team Calendar date off-by-one + overdraft-allowed bugs (2026-12-06)

Two owner-reported bugs, both confirmed directly in code before fixing, not guessed.

## Team Calendar date off-by-one

Owner screenshot: requested Dec 15, the Team Calendar day cell correctly showed it under "15",
but clicking that cell opened a modal titled "Monday, December 14, 2026" with the request itself
reading "Dec 14, 2026 – Dec 14, 2026".

Root cause, confirmed by reading the code: both `fmtDate(iso)` and the day-click modal's `title`
(`src/views/time-off.js`) built a **UTC-midnight** `Date` from a date-only string
(`new Date(iso + 'T00:00:00Z')`) but then formatted it with `.toLocaleDateString()` and **no
`timeZone` option** — which renders in the **viewer's local zone**, not UTC. For any US timezone
(every store this app covers is behind UTC), UTC midnight on the 15th is still the evening of the
14th locally, so the date silently rendered one day early. The stored date value and the
calendar grid's own day-of-month cell positioning (`cell.day`, a plain integer, never routed
through this formatting path) were never wrong — only this one display step was.

Fix: pinned both `.toLocaleDateString()` calls to `timeZone: 'UTC'`. Swept the rest of
`time-off.js` for the same anti-pattern (`grep -n "toLocaleDateString"`) — the other call sites
(`monthLabel`, the day-of-week header, `lastComparedDate`) all build their `Date` via
`new Date(y, m-1, d)` (local-timezone constructor) and format with no explicit `timeZone`, which
is internally consistent (local in, local out) and not the bug. Also swept the rest of `src/`
for `T00:00:00Z').toLocaleDateString` with no `timeZone` — no other instances found.

This is the same bug *class* `dispatch-utc-date-sweep-2026-11-12.test.js` was written to catch
elsewhere in the app; Team Calendar was built the same night (2026-12-06) as this fix, after that
sweep ran, so it was never covered.

## Request Time Off allowed an overdraft

Owner report: "I clearly had no approved time off available to request, yet it let me anyway."

`RequestTab` already computed `afterApproval` (current balance minus the request) and colored it
red when negative — but that was purely decorative. `submit()`'s only guard was
`!me?.id || !startDate || !endDate || nDays <= 0`; nothing checked the projected balance before
calling `submitTimeOffRequest`.

Fix: `submit()` now refuses (with a clear message naming the real available balance and the
days requested) when the request would take a bucket negative; the Submit button is disabled
and relabeled "Not enough balance" the same way. `unpaid` is exempt — it's never balance-backed
by design (see this file's own `myBalances` filter comment).

**Known limit, flagged not hidden:** this is a client-side (UI-layer) guard only. There is no
database-level check (RLS or a trigger) on `time_off_requests` that re-verifies the requester's
balance at insert time — a determined client could still bypass it. Worth a follow-up DB
constraint if this ever needs to be airtight; out of scope for this fix, which closes the real
reported gap (a normal user accidentally overdrawing through the UI).

## Test pollution note (while writing tests for the above)

Both `RequestTab`'s request modal and `TeamCalendarTab`'s day modal portal to `document.body`.
The new test file's first draft queried `document.querySelectorAll` with no teardown between
tests, so a later test's query matched the *previous* test's still-mounted portaled DOM instead
of its own — the exact same trap `eom-count-notification-bell.test.js`'s own 2026-11-10 comment
documents. Fixed with an `afterEach` that unmounts every root created via the test file's own
`mount()` helper, same pattern as that sibling file.

## Verification

- `src/__tests__/dispatch-timeoff-date-balance-bugfixes-2026-12-06.test.js` (new): clicking the
  Dec 15 cell shows "December 15, 2026" / "Dec 15, 2026" and never "14"; a request that would
  overdraw a bucket is blocked (button disabled, no `submitTimeOffRequest` call); a request that
  fits the balance still submits normally. Forces `TZ=America/Chicago` before any Date is
  constructed (same convention as `dispatch-utc-date-sweep-2026-11-12.test.js` and siblings) —
  without it this exact bug is invisible in a UTC test environment.
- Full suite (1013 files) + build clean.
