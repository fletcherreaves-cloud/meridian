# Time Off run-through on test logins, Dec 23 2026

The owner dropped the small test group and asked for this instead. Six throwaway accounts (crew, GM, area supervisor, DO, super admin,
backup admin) at one Oklahoma store, real sign-ins with the public key, real Row Level Security, and the real screens on a phone-size browser.
Every "passed" below was a real session, not a service-role read.

**Passed**
- Staging, invite email (4 of 4 confirmed delivered by the mail service), account creation, starting balances, Time Off only lock.
- Six-digit code sign-in, set password, password sign-in, wrong password message, refresh, sign-out.
- Ask, approve by any of the three approvers in any order, deny with a reason (the person got the reason), cancel, balance math, over-balance refused,
  overlapping dates refused.
- 48-hour escalation: a request backdated 49 hours moved to approver 2, approver 2 was notified, the audit entry was written.
- "Leaders can decide" switch: off refuses, on allows. Left off.
- Self-approval block (v6.313, applied live Dec 23): refused for the backup admin and for a brand-new super admin; allowed for the two people on
  `time_off_self_approvers`. The backup admin cannot add themselves to that list.
- Admin screens open cleanly for the super admin and the backup admin.

**Found and fixed in v6.314**
- The balance card said "Resets Jan 1 -- unused days are forfeited" while showing 2027 days. It now names the year.
- A crew member saw empty Approvals and Settings tabs whenever a coworker had a request waiting. One rule now (`showsApprovals`).
- The first sign-in alerts screen described sales swings and inventory to Time Off only people.
- Communications listed system text alerts (a phone carrier's email-to-text address) as a person with no name and a Fix email button.

**Open, owner's call:** one question about how much of a coworker's time off detail is readable at a store. Details are with the owner; settle it before invites.

**Could not be tested here:** real inboxes and real phones. The owner and the super admin each do one real sign-in before the first batch.

**Cleanup:** requests, steps, balances, routing, staged rows, admin rows, notices and email-log rows for the test accounts were deleted (back to 258 staged,
179 routing rules). The six accounts are kept but locked (`is_test`, disabled, banned) because the audit and access logs reference them, and log
entries were not deleted.
