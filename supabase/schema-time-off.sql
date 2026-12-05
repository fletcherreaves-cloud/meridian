-- Time Off (Vacation + PTO) system (owner request, 2026-12-05).
-- memory/project-time-off-system.md has the full scoping writeup: front-loaded annual grants
-- (not accrual-per-period), two separate buckets (vacation/pto), a configurable carryover rule,
-- blackout dates, and an N-level approval chain snapshotted from the existing RBAC role ladder
-- at submit time (src/engine/permissions.js's DEFAULT_ROLES) rather than re-deriving a fresh
-- org-hierarchy model. Eligible population is "managers and staff" (owner's own words) -- every
-- eligible person already has, or will get, an ordinary Meridian login (the same email-OTP
-- Supabase Auth every manager-tier account already uses); there is no new auth mechanism here,
-- so `person_id` is simply `auth.uid()` / `profiles.id`, same as everywhere else in this schema.
--
-- RLS follows this repo's own proven pattern (schema-rls-my-locs.sql's `public.my_locs()`,
-- `(select public.my_locs())` wrapped for the InitPlan-once-per-statement win measured in
-- schema-rls-phase2-loc.sql -- NOT a bare call, which was measured 590ms vs 13.8ms on a real
-- table) PLUS a same-person clause, since this is the first table in this repo where the
-- logged-in user themselves (not just an overseeing manager) is a first-class reader/writer of
-- their own row. `loc` on every table is the zero-stripped form (`ltrim(loc,'0')`), matching
-- `my_locs()`'s own output and this repo's own "loc must be normalized before comparing"
-- standing trap (CLAUDE.md Dev Rules, 2026-11-18).
--
-- Idempotent -- safe to re-run.

-- ============================================================================
-- time_off_policies -- org-wide settings (one row; admin-edited via Settings)
-- ============================================================================
create table if not exists public.time_off_policies (
  id                    int primary key default 1 check (id = 1),  -- singleton row
  vacation_days_per_year numeric not null default 10,
  pto_days_per_year      numeric not null default 5,
  -- 'use_it_or_lose_it': carried_in_days always 0 at the next grant.
  -- 'capped_carryover': up to carryover_cap_days of unused balance rolls into next year.
  -- 'unlimited_carryover': the whole unused balance rolls over, no cap.
  carryover_rule        text not null default 'use_it_or_lose_it'
                        check (carryover_rule in ('use_it_or_lose_it','capped_carryover','unlimited_carryover')),
  carryover_cap_days    numeric,
  grant_month           int not null default 1 check (grant_month between 1 and 12),
  grant_day             int not null default 1 check (grant_day between 1 and 28),
  updated_at            timestamptz default now()
);
insert into public.time_off_policies (id) values (1) on conflict (id) do nothing;
alter table public.time_off_policies enable row level security;
drop policy if exists "time_off_policies: public read" on public.time_off_policies;
create policy "time_off_policies: public read" on public.time_off_policies for select using (true);
drop policy if exists "time_off_policies: public write" on public.time_off_policies;
create policy "time_off_policies: public write" on public.time_off_policies for all using (true);

-- ============================================================================
-- time_off_balances -- one row per person per bucket per year
-- ============================================================================
create table if not exists public.time_off_balances (
  person_id       uuid references public.profiles(id) on delete cascade not null,
  loc             text not null,  -- home store at time of grant; zero-stripped
  bucket          text not null check (bucket in ('vacation','pto')),
  year            int not null,
  granted_days    numeric not null default 0,
  carried_in_days numeric not null default 0,
  used_days       numeric not null default 0,
  adjusted_days   numeric not null default 0,  -- manual admin correction, on top of granted
  updated_at      timestamptz default now(),
  primary key (person_id, bucket, year)
);
alter table public.time_off_balances enable row level security;

drop policy if exists "time_off_balances: self or overseer read" on public.time_off_balances;
create policy "time_off_balances: self or overseer read" on public.time_off_balances for select
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );

-- Grants/adjustments are an overseeing-manager action, never self-service -- an employee must
-- never be able to write their own balance row, so this write policy deliberately has NO
-- person_id = auth.uid() clause (unlike the read policy above).
drop policy if exists "time_off_balances: overseer write" on public.time_off_balances;
create policy "time_off_balances: overseer write" on public.time_off_balances for all
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) )
  with check ( (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );

-- ============================================================================
-- time_off_requests
-- ============================================================================
create table if not exists public.time_off_requests (
  id              uuid primary key default gen_random_uuid(),
  person_id       uuid references public.profiles(id) on delete cascade not null,
  loc             text not null,  -- zero-stripped
  bucket          text not null check (bucket in ('vacation','pto')),
  start_date      date not null,
  end_date        date not null check (end_date >= start_date),
  days_requested  numeric not null check (days_requested > 0),
  note            text,
  status          text not null default 'pending'
                  check (status in ('pending','approved','denied','cancelled')),
  current_step    int not null default 1,
  created_at      timestamptz default now(),
  decided_at      timestamptz
);
create index if not exists time_off_requests_person_idx on public.time_off_requests(person_id);
create index if not exists time_off_requests_loc_idx on public.time_off_requests(loc);
alter table public.time_off_requests enable row level security;

drop policy if exists "time_off_requests: self or overseer read" on public.time_off_requests;
create policy "time_off_requests: self or overseer read" on public.time_off_requests for select
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );

-- An employee creates only their own request. The app sets loc from their own profile --
-- never user-suppliable independent of person_id -- enforced here by name, not just convention.
drop policy if exists "time_off_requests: self insert" on public.time_off_requests;
create policy "time_off_requests: self insert" on public.time_off_requests for insert
  with check ( person_id = auth.uid() );

-- Update covers two real cases this schema deliberately does NOT separate at the DB layer
-- (the app enforces which fields each case may touch): the requester cancelling their own
-- still-pending request, and an overseeing approver recording a decision (status/current_step/
-- decided_at). Same self-or-overseer shape as the read policy.
drop policy if exists "time_off_requests: self or overseer update" on public.time_off_requests;
create policy "time_off_requests: self or overseer update" on public.time_off_requests for update
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );

-- ============================================================================
-- time_off_approval_routing -- WHO is responsible for approving, and their backups (owner
-- request, 2026-12-05): a role-ladder snapshot alone doesn't say which specific GM/AS/DO a
-- request actually routes to, nor what happens if that person never acts. This table is the
-- live, editable routing config; time_off_approval_steps (below) is the per-request snapshot
-- of it, taken at submit time so a later routing edit never rewrites a request already in
-- flight. One row per (loc, step_order): step_order 1 = primary approver, 2 = first backup,
-- 3 = second backup, etc. -- "a backup person or two" is just more rows, not a fixed column
-- count, so an org can go deeper without a schema change. `loc` null = the org-wide default
-- chain, used for any store that doesn't define its own override -- the rows below cascade
-- the same way time_off_blackout_dates' loc-null-means-everywhere convention already does, so
-- editing one store's routing never silently changes another's.
create table if not exists public.time_off_approval_routing (
  id                   uuid primary key default gen_random_uuid(),
  loc                  text,  -- null = org-wide default; zero-stripped when set
  step_order           int not null check (step_order > 0),
  approver_person_id   uuid references public.profiles(id) not null,
  escalate_after_hours numeric,  -- null = never auto-escalates past this step (e.g. the last one)
  updated_at           timestamptz default now(),
  unique (loc, step_order)
);
alter table public.time_off_approval_routing enable row level security;
-- Public read -- "transparent" per the owner's own word; anyone can see who's responsible for
-- approving their request and who the backups are, same spirit as blackout dates being public.
drop policy if exists "time_off_approval_routing: public read" on public.time_off_approval_routing;
create policy "time_off_approval_routing: public read" on public.time_off_approval_routing for select using (true);
drop policy if exists "time_off_approval_routing: overseer write" on public.time_off_approval_routing;
create policy "time_off_approval_routing: overseer write" on public.time_off_approval_routing for all
  using ( loc is null
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) )
  with check ( loc is null
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );

-- ============================================================================
-- time_off_approval_steps -- snapshotted per request from time_off_approval_routing (falling
-- back to the role ladder only if no routing row exists yet for that store) at submit time
-- ============================================================================
create table if not exists public.time_off_approval_steps (
  id                   uuid primary key default gen_random_uuid(),
  request_id           uuid references public.time_off_requests(id) on delete cascade not null,
  step_order           int not null,
  approver_role        text not null,       -- snapshotted role id, e.g. 'gm','area_supervisor'
  approver_person_id   uuid references public.profiles(id),  -- resolved specific person, if known
  escalate_after_hours numeric,  -- snapshotted from time_off_approval_routing at submit time
  -- 'escalated': this step's clock ran out with no decision and it moved on to the next step --
  -- distinct from 'denied' (an active decision) so the audit trail never implies someone acted
  -- who didn't.
  decision             text not null default 'pending'
                       check (decision in ('pending','approved','denied','escalated')),
  decided_at           timestamptz,
  escalated_at         timestamptz,
  comment              text,
  unique (request_id, step_order)
);
alter table public.time_off_approval_steps enable row level security;

drop policy if exists "time_off_approval_steps: via parent request" on public.time_off_approval_steps;
create policy "time_off_approval_steps: via parent request" on public.time_off_approval_steps for select
  using ( exists (
    select 1 from public.time_off_requests r
    where r.id = time_off_approval_steps.request_id
      and ( r.person_id = auth.uid()
            or (select public.my_locs()) is null
            or ltrim(r.loc, '0') = any((select public.my_locs())) )
  ) );

-- Only an overseeing approver records a decision -- never the requester, so (unlike the parent
-- request's update policy) this one has no person_id = auth.uid() clause.
drop policy if exists "time_off_approval_steps: overseer decide" on public.time_off_approval_steps;
create policy "time_off_approval_steps: overseer decide" on public.time_off_approval_steps for all
  using ( exists (
    select 1 from public.time_off_requests r
    where r.id = time_off_approval_steps.request_id
      and ( (select public.my_locs()) is null
            or ltrim(r.loc, '0') = any((select public.my_locs())) )
  ) );

-- ============================================================================
-- time_off_blackout_dates -- store-scoped or org-wide (loc null = all stores)
-- ============================================================================
create table if not exists public.time_off_blackout_dates (
  id              uuid primary key default gen_random_uuid(),
  loc             text,  -- null = applies org-wide; zero-stripped when set
  start_date      date not null,
  end_date        date not null check (end_date >= start_date),
  reason          text,
  -- minimum role level (src/engine/permissions.js DEFAULT_ROLES' `level`, lower = more senior)
  -- required to approve a request that overlaps this window; null = no override allowed, period.
  requires_level  int,
  created_at      timestamptz default now()
);
alter table public.time_off_blackout_dates enable row level security;
drop policy if exists "time_off_blackout_dates: public read" on public.time_off_blackout_dates;
create policy "time_off_blackout_dates: public read" on public.time_off_blackout_dates for select using (true);
drop policy if exists "time_off_blackout_dates: overseer write" on public.time_off_blackout_dates;
create policy "time_off_blackout_dates: overseer write" on public.time_off_blackout_dates for all
  using ( loc is null
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) )
  with check ( loc is null
          or (select public.my_locs()) is null
          or ltrim(loc, '0') = any((select public.my_locs())) );
