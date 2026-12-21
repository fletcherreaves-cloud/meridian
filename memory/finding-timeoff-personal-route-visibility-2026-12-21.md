---
name: finding-timeoff-personal-route-visibility-2026-12-21
description: Personal (loc NULL) Time Off approval routes were invisible to the employee and to non-admin approvers through RLS, so the app fell back to the store chain. Found on the owner's phone test; fixed live with one permissive read policy.
metadata:
  node_type: finding
  type: finding
---

# Personal approval routes were invisible to the people on them (fixed 2026-12-21)

**Found:** the owner signed in on his phone with his Time Off-only test account (SM/AM/DM at 3708, personal route to the
owner). "Who will review this" showed the store chain (the Area Supervisor), not the owner.

**Cause (measured through real RLS, `set local role authenticated` + `request.jwt.claims`):** the staging sheet's personal
approvers are stored as `time_off_approval_routing` rows with `loc` NULL (110 rows). The only permissive read policy,
`time_off_approval_routing_read_scope`, requires `ltrim(loc,'0') in my_locs()`, so a NULL-loc row matched for no one except
admins/owners (via the `admin write` policy) and `my_locs() IS NULL` users. The employee therefore loaded only the store rows,
and `resolveApprovalChain` correctly fell back to the store chain. A request would have notified the store chain, not the named
approver. Admins never saw the problem because they read everything.

**Fix (applied live, owner OK'd the exact command):** `supabase/schema-timeoff-routing-own-read-2026-12-21.sql`, one permissive
SELECT policy: readable by the routed person (id, or email before first sign-in) and the named approver (id or email). The
restrictive `time_off_approval_routing_loc_scope` already allows `loc IS NULL`.

**Measured:** test account before 3 visible rows / 0 personal; after 4 / 1 (its own route, step 1, approver set). It still sees
no other person's personal route.

**Not measurable yet:** a non-admin approver named only by email (no account yet). The Area Supervisor used as a second probe is
also a Time Off admin, so he already saw all 119 rows before and after; not a useful control. Re-check with the first non-admin
named approver who signs in.

**Prewired rows:** until both the person and the approver have signed in, `isWaitingRoutingRow` drops the rule and the store
chain applies by design; the database fills `person_id` / `approver_person_id` at first sign-in.
