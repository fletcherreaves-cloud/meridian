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

## Follow-up (same day, v6.295): approver NAME, and the sign-in order

After v6.294 the owner's phone showed the right chain but the step read "Assigned approver". Cause: the
requester could read the routing rule but not the approver's profile. `profiles: scoped read` only lets a
non-admin read profiles whose `accessible_locs` overlap theirs, and the test approver (an admin with no store
list) has none. `previewApprovalChain` falls back to `APPROVER_NOT_VISIBLE_NAME` by design (RLS hardening D).

Fix: `supabase/schema-timeoff-approver-names-2026-12-21.sql` adds `public.time_off_my_approver_names()`
(SECURITY DEFINER, returns id + name only, for approvers on rules the caller can already read plus steps on
the caller's own requests, same tenant). `loadTimeOffApprovalRouting` attaches `approverName`;
`approverNamesFromRouting` feeds `previewApprovalChain`'s new third argument. The loader tolerates the
function being absent, so the client can ship before the DDL runs.

Measured live (Management API, service connection), Dec 21, against `time_off_approval_routing`:
- 9 of 170 rules have an approver who has signed in (5 personal store-scoped, 1 personal admin = the test
  route, 3 store). 161 rules (104 personal / 11 approvers, 57 store / 26 approvers) wait for an approver
  whose first sign-in has not happened; none of those 37 approver addresses has a login yet.
- A waiting rule is dropped (`isWaitingRoutingRow`), so until an approver signs in, their people's
  requests go to the org-wide catch-all (one rule, an office_staff approver with a store list).
- Go-live consequence: invite approvers before their crews, or early requests land on the catch-all.
  Added to the go/no-go checklist as an ordering item.

Also in v6.295: the End box still overflowed on iPhone. iOS Safari sizes a date input to its content while
its native appearance is on, ignoring width:100% and minWidth 0. The inputs now use appearance:none (16px
font so iOS does not zoom on focus), and the row wraps to one column below 2 x 150px.
