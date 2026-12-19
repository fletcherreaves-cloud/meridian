-- ============================================================================================
-- DRAFT -- NOT RUN. Dry run only: every statement below ends in ROLLBACK. Nothing here was applied.
-- Time Off per-store approval routing (readiness audit S10, 2026-12-19). No names, emails or ids in
-- this file: approvers are derived at run time from staff_assignments joined to profiles.person.
--
-- Why: live routing is ONE org-wide default row (store/patch/person all NULL). The default approver is
-- an area_supervisor limited to one store. public.is_active_time_off_approver() only matches a row
-- with a person_id, a loc, or a patch (step_order 1-2) -- never the org-wide default -- so for the
-- other 26 stores the routed approver can neither see nor decide the request, and the only
-- notification goes to them. Store-scoped rows make is_active_time_off_approver() true, and the
-- time_off_requests SELECT and UPDATE policies share that same clause, so SELECT needs no widening
-- for the requests themselves.
--
-- Not fixed by this file (flagged in the PR): profiles "scoped read" and time_off_balances
-- "self or overseer read" key on my_locs() only, so a routing-only approver (accessible_locs not
-- covering the store) sees the request but not the requester's profile name or balance. Give routed
-- approvers accessible_locs for the stores they approve (the staged invites already carry them), or
-- widen those two policies -- a separate, owner-approved RLS change, not drafted here.
--
-- Scope of what is derivable: staff_assignments names a store holder (area_supervisor / om) for only
-- some stores; the rest cannot be derived and are listed by the final SELECT for the owner to assign.
-- MEASURED 2026-12-19 (read-only run of the SELECT below): 0 of 27 stores derivable, because every live
-- profiles.person is NULL, so no staff_assignments holder joins to a login. Until profiles.person is
-- populated (or the owner supplies a store -> approver list), this preview reports all 27 as gaps.
-- A holder with no profiles.person match (no login yet) is also listed -- re-run after they sign in.
-- ============================================================================================
begin;

with stores(loc) as (values
  ('3708'),('5183'),('5985'),('6178'),('6838'),('6972'),('10034'),('10422'),('10915'),('11657'),
  ('13113'),('20475'),('24471'),('29760'),('31357'),('32525'),('33109'),('33222'),('33704'),('34222'),
  ('35064'),('35242'),('37566'),('38609'),('43380'),('43701'),('44689')
),
holder as (  -- current direct holder of each store, preferring area_supervisor over om
  select distinct on (ltrim(sa.target,'0')) ltrim(sa.target,'0') as loc, sa.person, sa.role
  from public.staff_assignments sa
  where sa.target_type = 'store' and sa.role in ('area_supervisor','om')
    and (sa.end_date is null or sa.end_date >= current_date)
  order by ltrim(sa.target,'0'), case sa.role when 'area_supervisor' then 0 else 1 end, sa.start_date desc
),
step1 as (
  select s.loc, p.id as approver_id, h.role as holder_role
  from stores s join holder h on h.loc = s.loc
  join public.profiles p on lower(btrim(p.person)) = lower(btrim(h.person))
),
step2 as (   -- whoever holds the step-1 person (DO/OM above the AS), when that person also has a login
  select s1.loc, p2.id as approver_id
  from step1 s1
  join public.profiles p1 on p1.id = s1.approver_id
  join public.staff_assignments up on up.target_type = 'person' and lower(btrim(up.target)) = lower(btrim(p1.person))
    and (up.end_date is null or up.end_date >= current_date)
  join public.profiles p2 on lower(btrim(p2.person)) = lower(btrim(up.person))
  where p2.id <> s1.approver_id
)
-- Preview of what would be inserted (this is the dry run; swap `select` for the insert below to apply).
select 'would_insert' as kind, loc, 1 as step_order, holder_role as approver_role from step1
union all
select 'would_insert', s2.loc, 2, pr.role from step2 s2 join public.profiles pr on pr.id = s2.approver_id
union all
select 'gap_no_derivable_approver', s.loc, null, null from stores s where s.loc not in (select loc from step1)
order by 1, 2, 3;

-- To apply (owner go required; run in a live session, then re-run the measurement script):
--   insert into public.time_off_approval_routing (loc, step_order, approver_person_id)
--   select loc, 1, approver_id from step1
--   where not exists (select 1 from public.time_off_approval_routing r where r.loc = step1.loc and r.person_id is null and r.patch is null and r.step_order = 1);
--   (same for step2 with step_order 2). Keep the org-wide default row as the fallback for the gap stores.
-- Then verify with: node scripts/time-off-routing-dryrun.mjs  (expect store_override for each covered store).

rollback;
