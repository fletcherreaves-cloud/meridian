-- APPLIED LIVE 2026-12-21 (owner-approved, live session). Rollback: drop policy "time_off_approval_routing: own or approver read" on public.time_off_approval_routing;
--
-- Why: person-level routing rows (the staging sheet's personal approvers, 110 rows) have loc NULL. The only permissive read
-- policy (time_off_approval_routing_read_scope) requires loc to be in my_locs(), so a non-admin employee could not see their
-- own personal route and the app fell back to the store chain: the owner's Time Off-only test account showed the Area
-- Supervisor as reviewer instead of the owner, and its request would have notified the wrong person. Non-admin approvers named
-- on personal routes could not see those rows either.
--
-- This adds one permissive SELECT policy: a row is readable by the person it routes (by id, or by email before first sign-in)
-- and by the approver named on it (by id or email). The restrictive time_off_approval_routing_loc_scope policy already allows
-- loc IS NULL rows, so nothing else is needed. No other row becomes visible to anyone.
--
-- Measured through real RLS (set local role authenticated + request.jwt.claims), owner's test account (SM/AM/DM, 3708):
--   before: 3 rows visible, 0 person-level;  after: 4 visible, 1 person-level (its own route, step 1, approver set).
create policy "time_off_approval_routing: own or approver read" on public.time_off_approval_routing for select to authenticated using (
  person_id = (select auth.uid()) or approver_person_id = (select auth.uid())
  or lower(person_email) = lower((select auth.jwt()->>'email'))
  or lower(approver_email) = lower((select auth.jwt()->>'email')));
