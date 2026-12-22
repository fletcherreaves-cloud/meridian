-- Approval chain (owner, 2026-12-22: "All 3 is good. But 2nd and third approvers should be able to approve at any point
-- in the process").
--   1. is_active_time_off_approver: every step on the chain may decide, not only Primary and Secondary. This one function
--      is what the request read/update policies, the step policies, the balance policies and the
--      time_off_requests_authority trigger all call, so nothing else changes. Self-approval stays blocked by that
--      trigger, and the first decision still wins.
--   2. Escalation: every routing step that had no wait time gets 48 hours. The last step has nobody after it, so its
--      wait time does nothing until a later step is added.
-- Applies to requests submitted from now on (a request copies its chain when it is submitted). Safe to run twice.
-- ROLLBACK: re-run section 2 of schema-time-off-teams-enforcement-2026-12-07.sql (restores "step_order in (1, 2)"), and
--   update public.time_off_approval_routing set escalate_after_hours = null where escalate_after_hours = 48;
begin;
create or replace function public.is_active_time_off_approver(p_loc text, p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1 from public.time_off_approval_routing r
      where r.approver_person_id = auth.uid()
        and (
          r.person_id = p_person_id
          or (r.loc is not null and p_loc is not null and ltrim(r.loc, '0') = ltrim(p_loc, '0'))
          or (r.patch is not null and p_loc is not null and
              ltrim(p_loc, '0') in (select ltrim(x, '0') from unnest(coalesce(r.patch_locs, '{}'::text[])) as x))
        )
    )
    or exists (
      select 1 from public.time_off_temp_coverage c
      where c.covering_person_id = auth.uid()
        and current_date between c.start_date and c.end_date
        and (
          (c.scope_type = 'person' and c.person_id = p_person_id)
          or (c.scope_type = 'store' and c.loc is not null and p_loc is not null and ltrim(c.loc, '0') = ltrim(p_loc, '0'))
          or (c.scope_type = 'patch' and p_loc is not null and
              ltrim(p_loc, '0') in (select ltrim(x, '0') from unnest(coalesce(c.patch_locs, '{}'::text[])) as x))
        )
    );
$$;
comment on function public.is_active_time_off_approver(text, uuid) is
  'TRUE if auth.uid() is on the approval chain (time_off_approval_routing, any step) or an active temp-coverage approver for the given request person_id/loc. Any step may decide at any point (owner, 2026-12-22).';

update public.time_off_approval_routing set escalate_after_hours = 48, updated_at = now() where escalate_after_hours is null;
commit;
