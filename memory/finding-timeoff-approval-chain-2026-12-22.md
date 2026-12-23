---
name: finding-timeoff-approval-chain-2026-12-22
description: Owner decision that every Time Off approval step may decide at any point, plus 48-hour escalation and a Change button; two chain-numbering bugs found on the way.
metadata:
  node_type: finding
  type: finding
---

# Time Off approval chain: who may decide, and when it escalates

**Owner decision, 2026-12-22.** "All 3 is good. But 2nd and third approvers should be able to approve at any point."
This replaces the earlier rule that only Primary and Secondary could act.

- **Who may decide:** anyone on the chain, any step, any time while the request is pending. One database function,
  `is_active_time_off_approver`, is what the request, step and balance policies and the authority trigger call. The SQL is
  `supabase/schema-timeoff-approval-chain-2026-12-22.sql`; its header holds the rollback. First decision wins and
  self-approval stays blocked.
- **Escalation is only about who gets told.** After `escalate_after_hours` (48 by default, `DEFAULT_ESCALATE_HOURS`) the
  next step gets a bell and an email. The last step has nobody after it.
- **Change** updates the rule row in place. Requests already submitted keep their copied steps, so a pending request
  still escalates to the person copied at submit; the new approver can act on it right away.

**Measured before the change (Management API, read only):** 170 rules, none with a wait time, so nothing had ever
escalated. 161 were waiting for a first sign-in.

**Two bugs fixed in `sortChainRows`.** Requests start at `current_step` 1, but a copied chain kept the rule's own number.
1. Requester is the Primary, or the Primary has not signed in: no step 1 existed, so it never escalated.
2. Two rules on the same step number (two live chains): the unique constraint rejected every step row.
Steps are now numbered 1..n by position.

**Escalation email:** sent by `scripts/time-off-escalate.mjs` itself, because `send-push` needs a signed-in user. It uses
the shared Time Off gate, so it goes to the owner only until `TIMEOFF_EMAIL_MODE=recipient`.

## Leaders over the store can decide too (same day, v6.311)

**Owner:** "anyone with admin, or rights over the individual requesting time off should also be able to grant it as well.
Unless you think that is a bad idea."

- **Rule:** Time Off admin, or on the chain, or a leader over the store who outranks the requester (`can_decide_time_off`).
  SQL: `supabase/schema-timeoff-overseers-decide-2026-12-22.sql`.
- **Why the rank limit:** store access alone is not authority. 215 of the invited people are shift managers with access to
  their store; without the limit they could approve each other or their GM.
- **Decisions only.** Balance editing keeps the narrower chain rule. Notices still go to the chain.
- **Approvals tab:** the main list stays "routed to me" (owner, 2026-12-20); the others are in their own section.
- **Known limit:** a regular (not super) Time Off admin sees only their own stores' requests, so they can decide only those.
- **Closed Dec 23 (v6.313):** an admin could approve their own request at the database level. See below.

## It is a setting, off by default (same day, v6.312)

**Owner:** "for additional leaders to be able to approve ... make that an option in admin settings to enable."
`time_off_policies.leaders_can_decide`, switch in Settings > Teams, SQL `schema-timeoff-leaders-setting-2026-12-22.sql`.
It has its own save (`setTimeOffLeadersCanDecide`), kept out of `saveTimeOffPolicies` on purpose: that form sends every
field it loaded, so an old open page could switch an access rule back.

## Admins and their own time off (Dec 23, v6.313)

**Owner:** block the backup admin "and any future admins from approving his own time off, leave me and [the super admin] as is."

- `time_off_self_approvers` lists who may approve their own. It was filled once with the two enabled top-level admins of that
  day. It has no write policy, so nobody can add themselves; a new name goes in by SQL on the owner's word.
- A list, not a role check, because "future admins" includes people with the owner role (4 are staged) and new super admins.
- Trigger `time_off_requests_b_no_self_approval` covers both routes: deciding a pending request, and recording time off as
  already approved. SQL: `supabase/schema-timeoff-no-self-approval-2026-12-23.sql`.
- Left alone: a Time Off admin can still edit their own balance. Using it still needs someone else's approval.
