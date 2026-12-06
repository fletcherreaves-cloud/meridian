-- ============================================================================================
-- APPLIED LIVE 2026-12-06 via the Supabase Management API, owner-approved (Tier C: RLS/security
-- posture on a live table). Time Off stress-test dispatch found this; the owner reviewed the
-- finding and approved applying it the same session. Verified live afterward: the tightened
-- "time_off_requests: self insert" policy and the time_off_requests_update_guard trigger both
-- exist with the exact definitions below (pg_policy/pg_trigger check, not just "the query ran").
-- ============================================================================================
-- Closes four holes in time_off_requests, each REPRODUCED against the real schema-time-off.sql
-- (plus the 2026-12-06 recursion fix) in an embedded Postgres with RLS enforced, acting as an
-- ordinary GM through the anon/authenticated path -- see scripts/time-off-sql-probe.mjs, which
-- re-runs every case below with and without this file:
--
--   1. "self insert" only checks person_id = auth.uid(), so a requester can INSERT their own row
--      already status='approved' AND awarded_by=<their own id>. enforce_time_off_balance() exempts
--      any awarded_by-not-null row from the floor, so this is unlimited, unbooked, auto-approved
--      paid time off. Measured: a GM with 5 days left inserted an approved 30-day "award" -- accepted.
--   2. The same policy lets a requester insert status='approved' WITHOUT awarded_by -- skipping the
--      approval chain entirely (the floor still applies).
--   3. "self or overseer update" lets the requester flip their own pending row to 'approved'.
--      The policy comment says "the app enforces which fields each case may touch" -- but RLS is
--      the boundary, and a requester can call PostgREST directly.
--   4. The balance trigger only re-books on a status TRANSITION. A requester can edit an
--      already-approved row's end_date/days_requested (5 -> 30 days off, still 5 booked), and a
--      later cancel refunds the NEW days_requested. Measured: used_days went to -25, i.e. the
--      requester minted 25 days of balance.
--
-- Every legitimate path still works with this applied (verified by the probe): self-submit as
-- pending, overseer approve/deny, requester cancel (including cancelling an approved request,
-- refunded exactly), Time Off Admin award (paid and unpaid). No current app code path does
-- anything this blocks: submitTimeOffRequest() never sends status/awarded_by, ApprovalsTab and
-- the Team Calendar both exclude the viewer's own requests from approve/deny, and nothing edits an
-- approved row's dates.
--
-- NOT addressed here, product decisions flagged separately in the PR:
--   - days_requested is never checked against the date range (a 31-day absence can be booked as
--     1 day). Needs a decision on calendar-day vs. business-day counting before a CHECK is safe.
--   - a request spanning Dec 31 books entirely to its start year.

drop policy if exists "time_off_requests: self insert" on public.time_off_requests;
create policy "time_off_requests: self insert" on public.time_off_requests for insert
  with check ( person_id = auth.uid() and status = 'pending' and awarded_by is null and current_step = 1 );

create or replace function public.guard_time_off_request_update()
returns trigger language plpgsql as $$
begin
  -- A booked (approved) request's booking fields are frozen: cancel/deny it and submit a new one.
  if OLD.status = 'approved' and NEW.status = 'approved' and (
       NEW.days_requested is distinct from OLD.days_requested or NEW.start_date is distinct from OLD.start_date
    or NEW.end_date is distinct from OLD.end_date or NEW.bucket is distinct from OLD.bucket
    or NEW.person_id is distinct from OLD.person_id or NEW.paid is distinct from OLD.paid
    or NEW.awarded_by is distinct from OLD.awarded_by) then
    raise exception 'An approved time off request cannot be edited; cancel it and submit a new one';
  end if;
  -- awarded_by is set only by a Time Off Admin.
  if NEW.awarded_by is distinct from OLD.awarded_by and not public.is_time_off_admin() then
    raise exception 'Only a Time Off Admin can award time off';
  end if;
  -- The requester may only cancel their own request -- never decide it.
  if NEW.person_id = auth.uid() and NEW.status is distinct from OLD.status
     and NEW.status <> 'cancelled' and not public.is_time_off_admin() then
    raise exception 'You cannot approve or deny your own time off request';
  end if;
  return NEW;
end; $$;
drop trigger if exists time_off_requests_update_guard on public.time_off_requests;
create trigger time_off_requests_update_guard before update on public.time_off_requests
  for each row execute function public.guard_time_off_request_update();
