-- Time Off: only Time Off admins change a balance (owner, 2026-12-28: "no balance changes except admin right now").
-- RESTRICTIVE policies, so they only ever narrow. Approving a request still takes the days off: enforce_time_off_balance() is a definer
-- trigger and is not affected. To undo, drop the policies named here. Safe to run more than once.
begin;

drop policy if exists "time_off_balances: admin only insert" on public.time_off_balances;
create policy "time_off_balances: admin only insert" on public.time_off_balances as restrictive for insert to authenticated
  with check ((select public.is_time_off_admin()));
drop policy if exists "time_off_balances: admin only update" on public.time_off_balances;
create policy "time_off_balances: admin only update" on public.time_off_balances as restrictive for update to authenticated
  using ((select public.is_time_off_admin())) with check ((select public.is_time_off_admin()));

drop policy if exists "time_off_balance_change_requests: admin only insert" on public.time_off_balance_change_requests;
create policy "time_off_balance_change_requests: admin only insert" on public.time_off_balance_change_requests as restrictive for insert to authenticated
  with check ((select public.is_time_off_admin()));
drop policy if exists "time_off_balance_change_requests: admin only update" on public.time_off_balance_change_requests;
create policy "time_off_balance_change_requests: admin only update" on public.time_off_balance_change_requests as restrictive for update to authenticated
  using ((select public.is_time_off_admin())) with check ((select public.is_time_off_admin()));

-- Org assignments are edited by the full app and by Time Off admins, never from a Time Off only sign-in.
drop policy if exists "staff_assignments: timeoff_only no insert" on public.staff_assignments;
create policy "staff_assignments: timeoff_only no insert" on public.staff_assignments as restrictive for insert to authenticated
  with check (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "staff_assignments: timeoff_only no update" on public.staff_assignments;
create policy "staff_assignments: timeoff_only no update" on public.staff_assignments as restrictive for update to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()))
  with check (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "staff_assignments: timeoff_only no delete" on public.staff_assignments;
create policy "staff_assignments: timeoff_only no delete" on public.staff_assignments as restrictive for delete to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));

commit;
