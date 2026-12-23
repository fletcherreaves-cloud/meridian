---
name: plan-timeoff-go-no-go-2026-12-26
description: One-page Time Off go/no-go checklist for Dec 26 (Oklahoma go-live Jan 1). Each line is verified with evidence, open with who owns it, or a decision only the owner can make. Draft written overnight Dec 20-21 from live counts.
metadata:
  node_type: plan
  type: plan
---

# Time Off go/no-go — Dec 26 (live Jan 1, Oklahoma only)

Draft, Dec 21 ~03:00 UTC. Live counts below were read through the Supabase Management API
(service access, aggregates only, no names). Re-read every count on Dec 26 before deciding; this
page is a starting point, not the verdict. Names stay out of this repo (it is public): roles only.

**Owner decisions, Dec 23:** no small test group. Instead Mise runs the whole flow on test logins, and the owner and the super
admin each do one real sign-in before the first batch. **Invites go out Dec 27-29,** approvers first. The super admin confirms
the balances before that. The 3 office staff get three approvers in order (their rules are in the app, not here).

**Refreshed Dec 22 (night):** still 258 staged and 0 invited. The test invite moved off Dec 23 at the owner's request; if no real
test has run by Dec 26, make the call on Mon Dec 28 instead.

**Rule for the call:** GO only if every line in sections A and B is verified, and every line in C
has an owner answer. A "not yet" in D does not block Jan 1.

## A. People and access (blocks go-live)

| # | Check | Status Dec 21 | Evidence / owner |
|---|---|---|---|
| A1 | Everyone to invite is staged with store, role, balances | **258 staged**, 0 invited, 0 signed in; 0 duplicate emails, 0 malformed; 4 staged with no balances (all 4 are owners at the office code, expected) | `pending_invites` counts |
| A2 | Every Oklahoma store has an approver | **20 stores routed**, 169 routing rows, 0 rows with no approver | `time_off_approval_routing` |
| A3 | Office/support staff have an approver | The staging sheet's approvers were loaded Dec 19 (168 routing rows; 36 people have their own per-person approvers, which covers maintenance, IT and training). **Left with no approver: 3 office staff and 4 owners at the office code.** Since v6.286 every Time Off admin gets the bell for these. | Owner decision C3 |
| A4 | 14 staged support staff (maintenance 5, office 3, IT 2, training 2, owners 2) have no store scope | Time Off itself works for them (measured Dec 20 through real RLS with a throwaway account: own balance visible, request insert 201, own request visible, others' requests and balances 0) | Owner decision C2 for what else they see |
| A5 | Time Off admins in place | 2 admins, 1 super admin, as profiles today; the backup admin's grant applies when their staged invite is sent (v6.287) | `time_off_admins` |
| A6 | Balances match the owner's staging sheet, signed off by the super admin | Open: sheet being checked by the owner and the super admin | Owner + super admin |
| A7 | ~~Staging-sheet bulk import (#2616) dry run~~ | Dropped Dec 21 (owner): #2616 closed unmerged. The sheet was already imported through the regular Bulk Import on Dec 19, and its "All stores" fix is on main separately. | n/a |
| A8 | Email allow-list proven: one send to an address outside the list is refused | Open. Needs recipient mode on, which is the owner's switch. Proposed: prove it when the owner says "start emails", before the first real batch. | Owner's go, then Mise |
| A9 | Owner's own Time Off-only test account | Done Dec 21: owner's existing test login re-enabled as Time Off-only, SM/AM/DM at 3708, its requests routed to the owner, 2027 test balance 10 vacation / 3 PTO / 2 holiday, still flagged is_test. Checked as that user through RLS: Time Off-only true, sees only its own 3 balance rows. Owner OK'd switching its role to test other levels. | Owner signs in on his phone |
| A10 | Approvers are invited before their crews | Open. Re-measured Dec 22: 161 of 170 rules still wait for a first sign-in. Dec 21: only 9 of 170 routing rules have an approver who has signed in; 37 approvers (26 store, 11 personal) have no login yet. A rule waits until its approver signs in, and until then that person's requests go to the org-wide catch-all (an office staff approver). Send the approver batch first, or accept that early requests land on the catch-all. | Owner, invite order |

## B. Product works on a real phone (blocks go-live)

| # | Check | Status | Owner |
|---|---|---|---|
| B1 | Password sign-in at first login, and "Sign in with an email code" | Shipped v6.282-6.284; not yet tried on a phone by a real user | Phone check with the super admin |
| B2 | Sign-out wipes the device | Shipped v6.258; phone check open | Same |
| B3 | Request → approve / deny (reason required) / cancel | Shipped; approve/deny/cancel now report a refused change instead of silent success; phone check open | Same |
| B4 | Any approver on the chain can decide at any step, 48-hour escalation (v6.310); leaders outside the chain only if the Teams switch is on (v6.312, off). Approver sees only requests routed to them; GM and above always have Approvals | Shipped v6.286, tests green | Phone check |
| B5 | Record Vacation + balance previews before saving | Shipped v6.285 | Phone check |
| B6 | Time Off-only screen weight | Met at v6.261 | Phone check only |
| B7 | Guides: employee, approver (on Approvals tab), admin (admin area), print/PDF | Shipped v6.281 | Owner read-through |
| B8 | Backups + restore drill | Done Dec 20 (scheduled run + restore drill passed) | — |
| B9 | A backup that ran within 24 h of the first send, and the rollback version named in advance | Nightly backup succeeded Dec 19-22. Check again on the day of the first send | Mise |
| B10 | Phone check results recorded item by item (B1-B5) | Open | Owner + super admin |
| B11 | send-push state written plainly: HOLD, or the owner's go with the date | HOLD as of Dec 22: deployed, sends only to the owner | Owner |

## C. Decisions only the owner can make

| # | Decision | Needed by |
|---|---|---|
| C1 | Test group | Dropped Dec 23 by the owner. Replaced by the run-through in `finding-timeoff-runthrough-2026-12-23.md` (passed), plus one real sign-in each by the owner and the super admin |
| C2 | What the 14 no-store support staff can see beyond Time Off | Dec 23 |
| C3 | Who approves the 3 office staff | Done Dec 23: a three-step chain named by the owner, 48 hours a step. Owners do not need approvers. |
| C4 | "Start emails": until then send-push stays on HOLD and the email path goes to the owner only | Before wave 1 invites |
| C5 | Taken / Scheduled split | Done: merged Dec 21 as v6.290 under the owner's rule that verified changes merge to main until the first invite batch goes out |
| C7 | Block Time Off admins from approving their own request | Done Dec 23 (v6.313, database rule live and proven): blocked for the backup admin and all future admins; the owner and the super admin keep it |
| C8 | Coworker privacy question from the run-through (details with the owner) | Before invites, Dec 27 |
| C6 | Payback rule: how earned days are counted when someone leaves before their 1-year anniversary | Not blocking Jan 1 |

## D. Nice to have, does not block Jan 1

- Sync Exceptions suggested-match column (preview in progress).
- Payback report (waits on C6).
- Staging-sheet bulk import (#2616) out of draft, dry run on a copy.

## How to re-measure on Dec 26

Same aggregate queries as Dec 21: `pending_invites` (staged / invited / consumed, by role and
access type, missing balances, duplicate and malformed emails, staged stores with no routing),
`time_off_approval_routing` (stores routed, rows with no approver), `time_off_admins`,
`time_off_balances` for 2027 by bucket. The test group's sign-ins after Dec 23 show up as
`consumed_at` on their invites and as new `profiles` rows.
