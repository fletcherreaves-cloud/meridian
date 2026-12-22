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
