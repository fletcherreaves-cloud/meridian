-- ============================================================================
-- Time Off Teams -- REAL approval-authorization enforcement (owner direct
-- confirmation, 2026-12-07, same night as schema-time-off-teams-2026-12-07.sql:
-- "Close the real gap > let's go this route for sure"). That file's own header
-- said the Teams/routing config stayed informational, keyed entirely off
-- profiles.accessible_locs via public.my_locs() -- this migration is the
-- reversal of that specific paragraph, done with the owner's own direct
-- confirmation in-session (not a relayed instruction -- see
-- memory/plan-time-off-teams-2026-12-07.md's course-correction section for why
-- the first attempt to relay this to the build station was correctly declined,
-- and memory/plan-time-off-teams-enforcement-2026-12-07.md for this migration's
-- own design + verification record).
--
-- Design: ADDITIVE, not a replacement. The existing my_locs()-based "self or
-- overseer" grant on time_off_requests/time_off_approval_steps keeps working
-- exactly as before -- removing it outright would lock EVERY current approver
-- out the moment this runs, since time_off_approval_routing/time_off_temp_coverage
-- are both empty today (the owner populates real Teams assignments by hand,
-- after this ships, through the UI priya already built). This migration adds a
-- SECOND path: anyone named as an ACTIVE Primary/Secondary approver
-- (time_off_approval_routing, step_order 1 or 2 only -- deeper legacy escalation
-- steps stay informational) or an ACTIVE temp-coverage assignment
-- (time_off_temp_coverage, today between start_date/end_date) for a request's
-- person/store/patch scope can now see and decide that request, REGARDLESS of
-- their own accessible_locs. The two paths are OR'd together at the policy
-- level -- either one alone is sufficient.
-- ============================================================================

-- ── 1. patch_locs: the resolved store list for a patch-scoped row, written by
-- the client at save time from the SAME buildLocationHierarchy()/_locTree the
-- rest of the app already uses for patch membership (src/components/
-- PanelControls.js). Postgres has no independent copy of INV_ORG_COORDS/
-- supervisorOf() to resolve "which stores are in patch X" on its own, so the
-- resolved list travels with the row instead of being re-derived server-side.
-- Tradeoff, stated plainly: a patch_locs array goes stale if the org's real
-- patch membership changes later and this row isn't re-saved -- acceptable
-- here (same re-save-on-org-change tradeoff every other routing row already
-- has), not something this migration tries to solve with a live DB-side patch
-- mirror.
alter table public.time_off_approval_routing add column if not exists patch_locs text[];
alter table public.time_off_temp_coverage add column if not exists patch_locs text[];

comment on column public.time_off_approval_routing.patch_locs is
  'Resolved store list for a patch-scoped row (patch is not null), written client-side from the same org-structure patch grouping the rest of the app uses. Null/irrelevant for loc- or person-scoped rows.';
comment on column public.time_off_temp_coverage.patch_locs is
  'Resolved store list for a patch-scoped row (scope_type=''patch''), same convention as time_off_approval_routing.patch_locs.';

-- ── 2. The enforcement function. SECURITY DEFINER + explicit search_path per
-- this repo's own established pattern (public.my_locs(), public.is_time_off_admin())
-- so it can read time_off_approval_routing/time_off_temp_coverage regardless of
-- the CALLER's own RLS visibility into those tables (both are public-read
-- already, so this isn't actually widening anything -- just being consistent
-- with the house pattern and avoiding a double-RLS-evaluation footgun).
-- STABLE, not IMMUTABLE (reads current_date and table state), wrapped by
-- callers as (select public.is_active_time_off_approver(...)) for the same
-- InitPlan-once-per-statement reasoning documented on public.my_locs().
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
        and r.step_order in (1, 2)  -- Primary/Secondary only; deeper legacy escalation steps stay informational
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

revoke all on function public.is_active_time_off_approver(text, uuid) from public;
grant execute on function public.is_active_time_off_approver(text, uuid) to authenticated;

comment on function public.is_active_time_off_approver(text, uuid) is
  'TRUE if auth.uid() is the active Primary/Secondary Teams approver (time_off_approval_routing, step_order 1/2) or an active temp-coverage approver (time_off_temp_coverage, within its date window) for the given request person_id/loc. ADDITIVE to the existing my_locs()-based grant on time_off_requests/time_off_approval_steps -- never the sole gate.';

-- ── 3. Extend the 4 existing policies with OR (select public.is_active_time_off_approver(loc, person_id))
-- time_off_requests: self or overseer read/update
drop policy if exists "time_off_requests: self or overseer read" on public.time_off_requests;
create policy "time_off_requests: self or overseer read" on public.time_off_requests for select
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs())))
          or (select public.is_active_time_off_approver(loc, person_id)) );

drop policy if exists "time_off_requests: self or overseer update" on public.time_off_requests;
create policy "time_off_requests: self or overseer update" on public.time_off_requests for update
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs())))
          or (select public.is_active_time_off_approver(loc, person_id)) );

-- time_off_approval_steps: via parent request / overseer decide
drop policy if exists "time_off_approval_steps: via parent request" on public.time_off_approval_steps;
create policy "time_off_approval_steps: via parent request" on public.time_off_approval_steps for select
  using ( exists (
    select 1 from public.time_off_requests r
    where r.id = time_off_approval_steps.request_id
      and ( r.person_id = auth.uid()
            or (select public.my_locs()) is null
            or ltrim(r.loc, '0') in (select unnest((select public.my_locs())))
            or (select public.is_active_time_off_approver(r.loc, r.person_id)) )
  ) );

drop policy if exists "time_off_approval_steps: overseer decide" on public.time_off_approval_steps;
create policy "time_off_approval_steps: overseer decide" on public.time_off_approval_steps for all
  using ( exists (
    select 1 from public.time_off_requests r
    where r.id = time_off_approval_steps.request_id
      and ( (select public.my_locs()) is null
            or ltrim(r.loc, '0') in (select unnest((select public.my_locs())))
            or (select public.is_active_time_off_approver(r.loc, r.person_id)) )
  ) );

-- ── 4. enforce_time_off_balance() must be SECURITY DEFINER too -- found live while verifying
-- the above. This trigger's own internal `select`/`update` against time_off_balances were
-- running under the ACTING user's RLS visibility, not the row owner's. Invisible until now
-- because every existing "overseer" grant was accessible_locs-based, and accessible_locs
-- covering a request's loc always also covered the balance row (same loc) -- so the trigger's
-- internal query always happened to see the row it needed. A Teams-only approver (granted via
-- is_active_time_off_approver(), NOT via accessible_locs) has no such coverage: without this
-- fix, approving a request they can only act on through Teams would raise "No <bucket> balance
-- on file" -- not because the balance is missing, but because RLS hid it from the trigger's own
-- query. Verified live in a rolled-back transaction: before this fix, the exact Teams-approver
-- scenario failed inside this trigger with that error; after, it books the balance correctly.
-- See memory/plan-time-off-teams-enforcement-2026-12-07.md for the full verification record.
create or replace function public.enforce_time_off_balance()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  bal record;
  yr  int;
begin
  -- Only vacation/pto buckets draw down a balance; unpaid and admin-awarded requests are exempt.
  if NEW.bucket = 'unpaid' or NEW.paid = false or NEW.awarded_by is not null then
    return NEW;
  end if;

  yr := extract(year from NEW.start_date);

  -- Transition INTO approved: enforce the floor, then book the days used.
  if NEW.status = 'approved' and (TG_OP = 'INSERT' or OLD.status is distinct from 'approved') then
    select * into bal from public.time_off_balances
      where person_id = NEW.person_id and bucket = NEW.bucket and year = yr
      for update;
    if bal is null then
      raise exception 'No % balance on file for % in %', NEW.bucket, NEW.person_id, yr;
    end if;
    if (bal.granted_days + bal.carried_in_days + bal.adjusted_days - bal.used_days) < NEW.days_requested then
      raise exception 'Insufficient % balance: % available, % requested', NEW.bucket,
        (bal.granted_days + bal.carried_in_days + bal.adjusted_days - bal.used_days), NEW.days_requested;
    end if;
    update public.time_off_balances set used_days = used_days + NEW.days_requested, updated_at = now()
      where person_id = NEW.person_id and bucket = NEW.bucket and year = yr;

  -- Transition OUT of approved (a later cancellation) -- give the days back.
  elsif TG_OP = 'UPDATE' and OLD.status = 'approved' and NEW.status <> 'approved' then
    update public.time_off_balances set used_days = used_days - OLD.days_requested, updated_at = now()
      where person_id = OLD.person_id and bucket = OLD.bucket and year = extract(year from OLD.start_date);
  end if;

  return NEW;
end;
$function$;
