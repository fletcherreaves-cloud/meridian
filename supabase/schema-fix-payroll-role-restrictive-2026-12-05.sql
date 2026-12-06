-- SECURITY FIX (2026-12-05) -- restore `as restrictive` on the 4 wage-adjacent tables' role
-- gate, accidentally dropped by schema-payroll-view-add-vp-2026-11-11.sql.
--
-- That migration's own stated goal was ONLY to add 'vp' to the role array (raising VP to DO's
-- level on payroll.view, owner-authorized 2026-11-11) -- it recreated the policy with
-- `full qual text preserved verbatim from live pg_policies` per its own comment, but the
-- replacement dropped the `as restrictive` keyword the original had. Confirmed live via
-- pg_policies (2026-12-05): all 4 policies read back as PERMISSIVE. Combined with each table's
-- always-true `tenant` PERMISSIVE policy (single-tenant: tenant_id = current_tenant_id() is
-- true for every authenticated row), Postgres ORs permissive policies together, so the role
-- check contributed nothing -- any authenticated role could read wage data for stores in their
-- own accessible_locs, not just admin/owner/vp/do as intended. The per-location RESTRICTIVE
-- policy (unaffected by that migration) still narrowed it to accessible_locs, so this was never
-- a company-wide open read -- but it was real over-exposure of wage/pay-rate data to every
-- manager-tier role, not just the 4 intended ones.
--
-- This migration changes nothing about WHO is allowed (still admin/owner/vp/do, same array,
-- 'vp' correctly included) -- it only restores the RESTRICTIVE keyword so the role check is
-- ANDed with the other policies again, instead of being silently OR'd away. Idempotent.

drop policy if exists "employee_pay_rate_changes: role" on public.employee_pay_rate_changes;
create policy "employee_pay_rate_changes: role" on public.employee_pay_rate_changes
  as restrictive for select to authenticated
  using (get_my_role() = any (array['admin','owner','vp','do']));

drop policy if exists "lifelenz_employee_roster: role" on public.lifelenz_employee_roster;
create policy "lifelenz_employee_roster: role" on public.lifelenz_employee_roster
  as restrictive for select to authenticated
  using (get_my_role() = any (array['admin','owner','vp','do']));

drop policy if exists "lifelenz_shift_pay: role" on public.lifelenz_shift_pay;
create policy "lifelenz_shift_pay: role" on public.lifelenz_shift_pay
  as restrictive for select to authenticated
  using (get_my_role() = any (array['admin','owner','vp','do']));

drop policy if exists "qsr_employee_pay_period_history: role" on public.qsr_employee_pay_period_history;
create policy "qsr_employee_pay_period_history: role" on public.qsr_employee_pay_period_history
  as restrictive for select to authenticated
  using (get_my_role() = any (array['admin','owner','vp','do']));
