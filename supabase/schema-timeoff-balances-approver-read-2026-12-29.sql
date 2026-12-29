-- An approver sees the days left of the people whose time off they approve, wherever that person is based (applied 2026-12-29).
-- Owner: approvers "can see days left", and only a Time Off admin changes them. time_off_requests already reads this way. Balances
-- also needed the person's home location in the approver's store list, which left out above-store people, whose home is the Office.
-- Read only: changing a balance still needs is_time_off_admin() (schema-timeoff-balances-admin-only-2026-12-28.sql).
drop policy if exists "time_off_balances: approver read" on public.time_off_balances;
create policy "time_off_balances: approver read" on public.time_off_balances
  for select to authenticated
  using ((select public.is_active_time_off_approver(loc, person_id)));
