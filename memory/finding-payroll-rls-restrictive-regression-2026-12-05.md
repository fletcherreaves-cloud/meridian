---
name: finding-payroll-rls-restrictive-regression-2026-12-05
description: A Nov 11 migration adding VP to the payroll.view role array silently dropped the `as restrictive` keyword on 4 wage-adjacent tables' role-gate RLS policy, converting it from an AND-condition to a no-op OR-condition. Confirmed live via pg_policies, then fixed and re-verified live same day.
metadata:
  type: finding
---

# Payroll RLS restrictive-keyword regression (2026-12-05)

## What happened

Found incidentally by the Operations/People batch of the 2026-12-05 RBAC panel audit
(`memory/finding-rbac-panel-audit-batch4-operations-people-2026-12-05.md`), then independently
confirmed live before any fix was written, per the standing "measure it, don't reason about it"
rule.

`supabase/schema-payroll-view-add-vp-2026-11-11.sql` recreated the role-gate SELECT policy on
four wage-adjacent tables (`employee_pay_rate_changes`, `lifelenz_employee_roster`,
`lifelenz_shift_pay`, `qsr_employee_pay_period_history`) to add `'vp'` to the allowed-role array
(owner-authorized the same day, raising VP to DO's level). Its own comment says the qual text was
"preserved verbatim from live pg_policies, nothing else changed" -- true for the `using()` clause,
but the replacement `create policy` statements omitted `as restrictive`, which the original
policies had. Default Postgres policies are PERMISSIVE.

## Why this mattered live, not just in theory

Each of the 4 tables also carries a PERMISSIVE `tenant` policy (`tenant_id = current_tenant_id()`)
that is true for every row in this single-tenant deployment. Postgres ORs all PERMISSIVE policies
for a command together, then ANDs the result with all RESTRICTIVE policies. Once the role policy
became PERMISSIVE, the effective SELECT check collapsed to `(tenant-true) OR (role-check)` = always
true, ANDed only with the unaffected per-location RESTRICTIVE policy. Net effect, confirmed live via
`pg_policies` on 2026-12-05 (not assumed): **any authenticated role -- not just admin/owner/vp/do --
could read wage-rate-change history, LifeLenz roster/shift-pay data, and QSRSoft pay-period history
for any store inside their own `accessible_locs`.** The per-location boundary still held, so this was
never a company-wide open read, but it was real over-exposure of wage data to every manager-tier
role for their own store(s).

## The fix

`supabase/schema-fix-payroll-role-restrictive-2026-12-05.sql` -- recreates the same 4 policies with
`as restrictive` restored, same role array, nothing else changed. Owner approved running it
immediately given live exposure; ran it via the Supabase Management API's SQL endpoint, then
re-queried `pg_policies` and confirmed all 4 read back `permissive: RESTRICTIVE`. Fixed and verified
live the same day it was found.

## Standing takeaway

`schema-payroll-view-add-vp-2026-11-11.sql`'s own comment is a cautionary example: "full qual text
preserved verbatim" described the `using()` clause accurately but didn't account for the policy's
other attributes (PERMISSIVE vs RESTRICTIVE is a separate keyword, not part of `qual`). Any future
`drop policy / create policy` replacement of an existing RESTRICTIVE policy must copy the
`as restrictive` keyword explicitly -- it is easy to drop silently because the replacement still
"looks right" (same table, same role list, compiles and runs with no error) and nothing in Postgres
warns that a dropped keyword changed the combination semantics.
