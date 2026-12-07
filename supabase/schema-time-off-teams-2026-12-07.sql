-- ============================================================================
-- Time Off "Teams" -- extends time_off_approval_routing with a third scope type
-- (patch) and adds time_off_temp_coverage (owner ask, 2026-12-07: "a real Teams
-- feature for assigning approval responsibility"). Run live via the Supabase
-- Management API in this same session -- see memory/plan-time-off-teams-2026-12-07.md
-- for the design rationale and exactly what was verified after running this.
--
-- IMPORTANT, per the owner's own explicit sign-off (restated in the dispatch prompt):
-- this is INFORMATIONAL routing config, same as time_off_approval_routing already was.
-- It still does NOT gate the Decide-button (src/views/time-off.js's `canDecide`) or
-- the RLS UPDATE policies on time_off_requests/time_off_approval_steps
-- (supabase/schema-rls-my-locs.sql) -- those stay exactly as they are, keyed off
-- profiles.accessible_locs via public.my_locs(). See this dispatch's memory file for
-- why a mid-task message proposing to flip that boundary into real enforcement was
-- NOT acted on without the owner's own direct confirmation.
-- ============================================================================

-- ── 1. time_off_approval_routing: add `patch` as a third, mutually-exclusive scope ──
-- Was: check ( loc is null or person_id is null )  -- never both.
-- Now: at most ONE of loc/person_id/patch is set (all three null = the org-wide
-- default row, unchanged). `rank` (primary/secondary) is NOT a new column -- it is a
-- UI-level label over the existing step_order (1=Primary, 2=Secondary, 3+=legacy
-- escalation steps), see engine/time-off.js's rankLabelForStep(). This keeps
-- resolveApprovalChain()'s existing ordered-chain/escalation machinery completely
-- unchanged for every pre-existing row.
alter table public.time_off_approval_routing add column if not exists patch text;

alter table public.time_off_approval_routing drop constraint if exists time_off_approval_routing_check;
alter table public.time_off_approval_routing add constraint time_off_approval_routing_scope_check
  check (
    (case when loc is not null then 1 else 0 end)
    + (case when person_id is not null then 1 else 0 end)
    + (case when patch is not null then 1 else 0 end) <= 1
  );

alter table public.time_off_approval_routing drop constraint if exists time_off_approval_routing_loc_person_id_step_order_key;
alter table public.time_off_approval_routing add constraint time_off_approval_routing_scope_step_order_key
  unique (loc, person_id, patch, step_order);

create index if not exists time_off_approval_routing_patch_idx on public.time_off_approval_routing(patch);

-- ── 2. time_off_temp_coverage: time-boxed coverage, independent of the permanent chain ──
-- A separate table, not more rows on time_off_approval_routing, because it carries a
-- genuinely different shape (a date window, and a covering person who need not already
-- hold any permanent routing assignment). `person_id` here means the SAME thing it does
-- on time_off_approval_routing: the person WHOSE requests this scopes, not the covering
-- person. `covering_person_id` is who steps in -- "assignable to ANY person in the org,"
-- so no requirement that they already appear in time_off_approval_routing.
create table if not exists public.time_off_temp_coverage (
  id                   uuid primary key default gen_random_uuid(),
  scope_type           text not null check (scope_type in ('person','store','patch')),
  loc                  text,                            -- scope_type='store'; zero-stripped when set
  patch                text,                            -- scope_type='patch' (same id space as time_off_approval_routing.patch)
  person_id            uuid references public.profiles(id),  -- scope_type='person' -- whose requests are covered
  covering_person_id   uuid references public.profiles(id) not null,  -- who approves during the window
  start_date           date not null,
  end_date             date not null,
  reason               text,
  created_at           timestamptz default now(),
  updated_at           timestamptz default now(),
  check (end_date >= start_date),
  check (
    (scope_type = 'person' and person_id is not null and loc is null and patch is null) or
    (scope_type = 'store'  and loc is not null and person_id is null and patch is null) or
    (scope_type = 'patch'  and patch is not null and person_id is null and loc is null)
  )
);
create index if not exists time_off_temp_coverage_person_idx on public.time_off_temp_coverage(person_id);
create index if not exists time_off_temp_coverage_loc_idx on public.time_off_temp_coverage(loc);
create index if not exists time_off_temp_coverage_patch_idx on public.time_off_temp_coverage(patch);
create index if not exists time_off_temp_coverage_dates_idx on public.time_off_temp_coverage(start_date, end_date);

alter table public.time_off_temp_coverage enable row level security;
-- Public read -- same "transparent" rationale as time_off_approval_routing and
-- time_off_blackout_dates above it: anyone can see who's covering whom and when.
drop policy if exists "time_off_temp_coverage: public read" on public.time_off_temp_coverage;
create policy "time_off_temp_coverage: public read" on public.time_off_temp_coverage for select using (true);
-- Locked to Time Off Admins, same as time_off_approval_routing's write policy.
drop policy if exists "time_off_temp_coverage: admin write" on public.time_off_temp_coverage;
create policy "time_off_temp_coverage: admin write" on public.time_off_temp_coverage for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );
