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
-- Eligible-candidate sourcing (owner decision, 2026-12-05): the Users & Balances / Sync
-- Exceptions screens pre-populate from TWO sources, not one -- "source from lifelenz and our org
-- roster [and] in app assignments, denoting with an info hover over where the data came from."
--   1. lifelenz_employee_contact / lifelenz_employee_roster -- store-level manager-tier staff
--      (GM/SM/AM/DM), keyed by person_key (= LifeLenz's own employment id, a.k.a. geid).
--   2. staff_assignments (schema.sql) -- the app's OWN org-assignment system of record, keyed by
--      the SAME identity space (person = geid for GM/AM/DM/SM, a plain name string for AS/OM/DO).
--      This is what catches patch/district-tier people (Area Supervisor/OM/DO) that LifeLenz has
--      no reason to know about at all, since they aren't scheduled at a single store.
-- This is deliberately an APP-LAYER union, not a SQL view: staff_assignments' "current holder"
-- resolution (latest start_date wins, end_date never consulted, reports-to graph for AS/OM/DO
-- scope) already exists and is non-trivial -- src/engine/assignment-graph.js's
-- currentHolderOfTarget()/resolveScope(). Re-deriving that same logic in SQL would be exactly the
-- "two files that can disagree" trap this repo's own Dev Rules warn about (see CLAUDE.md's
-- 2026-08-17 feedback). The real loader reuses those functions directly; nothing here reimplements
-- them. Per-person provenance ('lifelenz' | 'staff_assignment' | 'both') is computed by that same
-- union step and is what drives the ⓘ hover shown next to each name in the mockup.

-- Idempotent -- safe to re-run.

-- ============================================================================
-- time_off_admins -- WHO may edit Policies (grant amounts, carryover, approval routing,
-- blackout dates), separate from the main RBAC role ladder (owner decision, 2026-12-05):
-- "Only Time Off Admin should be allowed to make those decisions. Make one Time Off Super Admin
-- who can grant that ability to other Time Off Admin if desired. I want my primary role to simply
-- remain able to access everything in app." The last sentence is already true for free --
-- src/engine/permissions.js's hasPermission() already lets level-1 roles (admin/owner) bypass
-- every permission check, so the owner's own account needs no row here at all; is_time_off_admin()
-- below mirrors that same bypass server-side rather than re-deriving a second "who's the boss"
-- rule. Everyone else needs an explicit row, granted by a super_admin (or by admin/owner).
-- ============================================================================
create table if not exists public.time_off_admins (
  person_id   uuid primary key references public.profiles(id) on delete cascade,
  super_admin boolean not null default false,  -- can grant/revoke OTHER people's time_off_admins rows
  granted_by  uuid references public.profiles(id),
  granted_at  timestamptz default now()
);
alter table public.time_off_admins enable row level security;
-- Public read -- same "transparent" convention as approval routing and blackout dates: anyone can
-- see who currently has Policies authority.
drop policy if exists "time_off_admins: public read" on public.time_off_admins;
create policy "time_off_admins: public read" on public.time_off_admins for select using (true);
drop policy if exists "time_off_admins: super admin writes" on public.time_off_admins;
create policy "time_off_admins: super admin writes" on public.time_off_admins for all
  using ( exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','owner'))
          or exists (select 1 from public.time_off_admins ta where ta.person_id = auth.uid() and ta.super_admin) )
  with check ( exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','owner'))
          or exists (select 1 from public.time_off_admins ta where ta.person_id = auth.uid() and ta.super_admin) );

-- Server-side mirror of "who may touch Policies" -- used by every Policies-adjacent write policy
-- below instead of each one re-deriving the admin/owner-bypass + time_off_admins check inline.
create or replace function public.is_time_off_admin(uid uuid default auth.uid())
returns boolean
language sql stable
as $$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin','owner'))
      or exists (select 1 from public.time_off_admins ta where ta.person_id = uid);
$$;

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
  -- New-hire proration (owner decision, 2026-12-05): a mid-year hire shouldn't get the full
  -- annual grant. 'full_grant_day_one' keeps today's behavior; the other two are the formula the
  -- grant job applies at hire time. 'adjusted_days' on time_off_balances is the deliberate escape
  -- hatch on top of whichever formula runs -- the owner's own words: "allow a simple override or
  -- input to establish awarded time off values" -- so a formula result is never the only way in.
  proration_method      text not null default 'full_grant_day_one'
                        check (proration_method in ('full_grant_day_one','prorated_by_month','prorated_by_day')),
  updated_at            timestamptz default now()
);
insert into public.time_off_policies (id) values (1) on conflict (id) do nothing;
alter table public.time_off_policies enable row level security;
drop policy if exists "time_off_policies: public read" on public.time_off_policies;
create policy "time_off_policies: public read" on public.time_off_policies for select using (true);
-- Locked to Time Off Admins (owner decision, 2026-12-05) -- this used to be `using (true)`, i.e.
-- any authenticated user could rewrite grant amounts/carryover for the whole org. That was a
-- placeholder from before time_off_admins existed above, not an intended final state.
drop policy if exists "time_off_policies: public write" on public.time_off_policies;
drop policy if exists "time_off_policies: admin write" on public.time_off_policies;
create policy "time_off_policies: admin write" on public.time_off_policies for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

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
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- Grants/adjustments are an overseeing-manager action, never self-service -- an employee must
-- never be able to write their own balance row, so this write policy deliberately has NO
-- person_id = auth.uid() clause (unlike the read policy above).
drop policy if exists "time_off_balances: overseer write" on public.time_off_balances;
create policy "time_off_balances: overseer write" on public.time_off_balances for all
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) )
  with check ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- ============================================================================
-- time_off_requests
-- ============================================================================
create table if not exists public.time_off_requests (
  id              uuid primary key default gen_random_uuid(),
  person_id       uuid references public.profiles(id) on delete cascade not null,
  loc             text not null,  -- zero-stripped
  -- 'unpaid' (new, owner decision 2026-12-05) is never balance-backed -- it exists for the same
  -- admin-awarded-exception case `awarded_by`/`paid` below cover, not for ordinary self-service.
  bucket          text not null check (bucket in ('vacation','pto','unpaid')),
  start_date      date not null,
  end_date        date not null check (end_date >= start_date),
  days_requested  numeric not null check (days_requested > 0),
  note            text,
  status          text not null default 'pending'
                  check (status in ('pending','approved','denied','cancelled')),
  current_step    int not null default 1,
  -- Admin-awarded supplemental time off (owner decision, 2026-12-05): "No, they can not [go
  -- negative]. The balance is the balance. You can, however, leave the ability to award
  -- provisional or additional time off to admin... include the option to make the additional
  -- time off request paid vs unpaid." `awarded_by` non-null marks a request as exactly that kind
  -- of exception -- see enforce_time_off_balance() below for exactly what it's exempt from.
  awarded_by      uuid references public.profiles(id),  -- null = ordinary self-service request
  paid            boolean not null default true,
  check ( bucket <> 'unpaid' or paid = false ),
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
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- An employee creates only their own request. The app sets loc from their own profile --
-- never user-suppliable independent of person_id -- enforced here by name, not just convention.
drop policy if exists "time_off_requests: self insert" on public.time_off_requests;
create policy "time_off_requests: self insert" on public.time_off_requests for insert
  with check ( person_id = auth.uid() );

-- Admin-awarded supplemental time off (owner decision, 2026-12-05 -- "leave the ability to award
-- provisional or additional time off to admin") needs a SEPARATE insert policy: the self-insert
-- policy above requires person_id = auth.uid(), which an admin awarding time off to someone ELSE
-- can never satisfy. Found while writing the real award-time-off loader (src/lib/supabase.js),
-- not caught when this table was first drafted -- additive (both policies are PERMISSIVE, so
-- either satisfies the INSERT check), nothing above changes.
drop policy if exists "time_off_requests: admin insert" on public.time_off_requests;
create policy "time_off_requests: admin insert" on public.time_off_requests for insert
  with check ( public.is_time_off_admin() );

-- Update covers two real cases this schema deliberately does NOT separate at the DB layer
-- (the app enforces which fields each case may touch): the requester cancelling their own
-- still-pending request, and an overseeing approver recording a decision (status/current_step/
-- decided_at). Same self-or-overseer shape as the read policy.
drop policy if exists "time_off_requests: self or overseer update" on public.time_off_requests;
create policy "time_off_requests: self or overseer update" on public.time_off_requests for update
  using ( person_id = auth.uid()
          or (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

-- ============================================================================
-- Balance floor enforcement (owner decision, 2026-12-05): "No, they can not [approve past zero].
-- The balance is the balance." -- enforced here, in the database, not left to the app to remember
-- on every approval path. `used_days` becomes a DERIVED, trigger-maintained total rather than
-- something the app updates by hand -- that's what makes the floor check trustworthy: the balance
-- a request is checked against is always the balance as of right now, not whatever the client
-- last computed. An admin-awarded request (`awarded_by is not null`) is the one deliberate
-- exception -- that's the whole point of the owner's "award provisional or additional time off"
-- answer -- and an 'unpaid' request never touches a balance at all, same reasoning as paid=false.
-- ============================================================================
create or replace function public.enforce_time_off_balance()
returns trigger
language plpgsql
as $$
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
$$;

drop trigger if exists time_off_requests_balance_floor on public.time_off_requests;
create trigger time_off_requests_balance_floor
  before insert or update on public.time_off_requests
  for each row execute function public.enforce_time_off_balance();

-- ============================================================================
-- time_off_overlap_count -- owner decision, 2026-12-05: "let's not have the submitting person
-- able to see who else has time off requested, but do leave the part visible that 2 teammates
-- already have these dates. On approver level for that individual, continue to show the names
-- though." A UI label alone does NOT enforce this -- the requester's own `accessible_locs`
-- almost certainly already covers their own store (that's what lets Main.dc.html/Calendar.dc.html
-- show "Off this week"/the team calendar at all), so a raw select against time_off_requests
-- already returns other people's names to them under the existing RLS above. Hiding the name in
-- the Request form's own markup would be cosmetic only -- open dev tools and the name is still
-- sitting in the network response. This function is the actual boundary: it returns a COUNT,
-- never a row, so there is no name to find regardless of what the client renders. The overseer
-- (approver) path does NOT call this -- it reads time_off_requests directly, which already
-- returns full rows (names included) to anyone RLS already treats as an overseer for that loc;
-- that path is correct as-is and deliberately unchanged.
create or replace function public.time_off_overlap_count(
  p_loc        text,
  p_start_date date,
  p_end_date   date,
  p_exclude_person_id uuid default auth.uid()
)
returns int
language sql stable security definer
set search_path = public
as $$
  select count(*)::int
  from public.time_off_requests r
  where ltrim(r.loc, '0') = ltrim(p_loc, '0')
    and r.person_id <> coalesce(p_exclude_person_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and r.status in ('pending', 'approved')
    and r.start_date <= p_end_date
    and r.end_date >= p_start_date;
$$;
-- SECURITY DEFINER so it can count across people regardless of the caller's own accessible_locs
-- or RLS visibility -- intentional, since the whole point is counting without exposing rows the
-- caller may not otherwise be able to read. revoke/grant make that explicit rather than implicit.
revoke all on function public.time_off_overlap_count(text, date, date, uuid) from public;
grant execute on function public.time_off_overlap_count(text, date, date, uuid) to authenticated;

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
-- `person_id` (new, 2026-12-05) is the individual-override tier the mockup's Policies screen
-- shows ("Org-wide default / Store override / Individual override"): non-null means this row
-- applies to exactly that one person, taking precedence over both their store's routing and the
-- org default -- "we need to be able to adjust based on each employee though" (owner). A row has
-- EITHER a loc OR a person_id set, never neither and never both (see the check below) -- a
-- person-level row is intentionally not also store-scoped, so it can't silently apply to anyone
-- else. Resolution order the app applies at submit time: person_id match, else loc match, else
-- the org-wide default (loc is null and person_id is null).
--
-- Multi-store / district-tier people (owner decision, 2026-12-05): Area Supervisors, OMs and DOs
-- don't have a single `loc` -- Ashley Podroza is OM over 10 OK stores (and still Supervisor over
-- 3 of them), Hugh Bonner is DO over the other 10 OK stores and VP over all of OK, Brad Denley is
-- DO over all 7 FL stores and Supervisor over 3 of them. A loc-keyed routing row can't represent
-- "who approves Ashley's OWN time off" -- that has to resolve through the real org hierarchy
-- (reports to their OM, then their DO, per the owner's stated chain), which already lives in
-- `settings.supervisorGroups` / `.operators` / `.doGroups` / `.omGroups` (src/constants.js, with
-- the effective-dated version of record in Supabase `org_config`/`app_settings`) -- NOT a second,
-- Time-Off-specific org map. A district/patch-tier person therefore resolves through that existing
-- hierarchy unless an explicit person_id override row exists for them above. Flagged for the real
-- build, not solved by this table alone: `omGroups` in constants.js is seeded EMPTY today ("no OM
-- names seeded yet") even though Ashley Podroza's OM role is real per the owner -- that has to be
-- populated in the app's own org settings first; Time Off reads it, it doesn't own it.
create table if not exists public.time_off_approval_routing (
  id                   uuid primary key default gen_random_uuid(),
  loc                  text,  -- null = org-wide default (when person_id is also null); zero-stripped when set
  person_id            uuid references public.profiles(id),  -- individual override; see note above
  step_order           int not null check (step_order > 0),
  approver_person_id   uuid references public.profiles(id) not null,
  escalate_after_hours numeric,  -- null = never auto-escalates past this step (e.g. the last one)
  updated_at           timestamptz default now(),
  check ( loc is null or person_id is null ),  -- never both scoped at once
  unique (loc, person_id, step_order)
);
create index if not exists time_off_approval_routing_person_idx on public.time_off_approval_routing(person_id);
alter table public.time_off_approval_routing enable row level security;
-- Public read -- "transparent" per the owner's own word; anyone can see who's responsible for
-- approving their request and who the backups are, same spirit as blackout dates being public.
drop policy if exists "time_off_approval_routing: public read" on public.time_off_approval_routing;
create policy "time_off_approval_routing: public read" on public.time_off_approval_routing for select using (true);
-- Locked to Time Off Admins (owner decision, 2026-12-05) -- this used to be any store-scoped
-- "overseer" (anyone whose accessible_locs covered the row), which is too loose for something
-- that decides who holds paid-time-off approval authority; see time_off_admins above.
drop policy if exists "time_off_approval_routing: overseer write" on public.time_off_approval_routing;
drop policy if exists "time_off_approval_routing: admin write" on public.time_off_approval_routing;
create policy "time_off_approval_routing: admin write" on public.time_off_approval_routing for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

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
            or ltrim(r.loc, '0') in (select unnest((select public.my_locs()))) )
  ) );

-- Only an overseeing approver records a decision -- never the requester, so (unlike the parent
-- request's update policy) this one has no person_id = auth.uid() clause.
drop policy if exists "time_off_approval_steps: overseer decide" on public.time_off_approval_steps;
create policy "time_off_approval_steps: overseer decide" on public.time_off_approval_steps for all
  using ( exists (
    select 1 from public.time_off_requests r
    where r.id = time_off_approval_steps.request_id
      and ( (select public.my_locs()) is null
            or ltrim(r.loc, '0') in (select unnest((select public.my_locs()))) )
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
-- Locked to Time Off Admins (owner decision, 2026-12-05) -- same reasoning as the routing and
-- policies tables above: a blackout window's `requires_level` decides who can override it, which
-- is exactly the kind of authority-granting edit this decision restricts.
drop policy if exists "time_off_blackout_dates: overseer write" on public.time_off_blackout_dates;
drop policy if exists "time_off_blackout_dates: admin write" on public.time_off_blackout_dates;
create policy "time_off_blackout_dates: admin write" on public.time_off_blackout_dates for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

-- ============================================================================
-- time_off_audit_log -- "who changed whose routing, and when... possibly from what device...
-- requests to changing settings and awarding time off and anything else" (owner decision,
-- 2026-12-05). Append-only by design: there is no update or delete policy at all, not even for
-- Time Off Admins, because an audit log that can be edited after the fact isn't one. Covers
-- EVERY write surface in this file -- request submit/cancel/approve/deny, drafts (including ones
-- never submitted, per the owner's explicit ask), balance adjustments and awards, routing edits
-- (single and mass-edit), policy/blackout edits, and time_off_admins grants/revokes. The app
-- writes a row alongside each of those actions; this table does not enforce that on its own
-- (Postgres can't know what the app "meant" to log), so it is a discipline the app code has to
-- keep, same as any audit log.
-- ============================================================================
create table if not exists public.time_off_audit_log (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid references public.profiles(id),  -- null = system/automated (e.g. an escalation firing)
  action      text not null,   -- e.g. 'request.submit' / 'request.draft_save' / 'request.draft_expired' /
                                -- 'request.approve' / 'request.deny' / 'request.cancel' / 'request.award' /
                                -- 'balance.adjust' / 'routing.edit' / 'routing.mass_edit' / 'policy.edit' /
                                -- 'blackout.edit' / 'admin.grant' / 'admin.revoke'
  target_type text not null,   -- the table the action touched, e.g. 'time_off_requests'
  target_id   text,            -- that row's id/pk as text -- kept loose since PK shapes vary across these tables
  before_data jsonb,
  after_data  jsonb,
  device_info text,            -- client-supplied user-agent, best-effort -- NOT a security boundary, just a record
  created_at  timestamptz default now()
);
create index if not exists time_off_audit_log_actor_idx on public.time_off_audit_log(actor_id);
create index if not exists time_off_audit_log_target_idx on public.time_off_audit_log(target_type, target_id);
alter table public.time_off_audit_log enable row level security;
drop policy if exists "time_off_audit_log: admin or self read" on public.time_off_audit_log;
create policy "time_off_audit_log: admin or self read" on public.time_off_audit_log for select
  using ( public.is_time_off_admin() or actor_id = auth.uid() );
drop policy if exists "time_off_audit_log: self insert" on public.time_off_audit_log;
create policy "time_off_audit_log: self insert" on public.time_off_audit_log for insert
  with check ( actor_id = auth.uid() or actor_id is null );

-- ============================================================================
-- time_off_request_drafts -- an in-progress Request form that was never submitted (owner
-- decision, 2026-12-05, answering what happens if someone starts a request and walks away): the
-- session timing out must NOT silently discard what they typed, and must NOT silently submit it
-- either. "send notification to the individual that their session expired and copy what they had
-- entered and offer a one-click solution to take them back to the same spot." One row per person
-- -- each autosave overwrites the last -- and the app logs every save AND every expiry to
-- time_off_audit_log above (action 'request.draft_save' / 'request.draft_expired'), so an
-- abandoned draft is still part of the audit trail even though it never became a real request.
-- ============================================================================
create table if not exists public.time_off_request_drafts (
  person_id   uuid primary key references public.profiles(id) on delete cascade,
  payload     jsonb not null,  -- whatever the Request form had entered: bucket/dates/note/etc.
  updated_at  timestamptz default now()
);
alter table public.time_off_request_drafts enable row level security;
drop policy if exists "time_off_request_drafts: self only" on public.time_off_request_drafts;
create policy "time_off_request_drafts: self only" on public.time_off_request_drafts for all
  using ( person_id = auth.uid() ) with check ( person_id = auth.uid() );

-- ============================================================================
-- time_off_account_status / time_off_exception_dismissals -- Sync Exceptions guardrails (owner
-- decision, 2026-12-05): "I want to make sure if someone is marked inactive by mistake it is
-- easily recoverable by admin and all other actions logged appropriately" -- applied to BOTH
-- exception directions (new/possibly-eligible, and flagged-inactive), not just one.
--
-- The shared principle both tables below implement: nothing here is a one-way door. Deactivating
-- someone doesn't delete anything -- it flips a status field that flips back exactly as easily as
-- it was set, with the full history still on the row. Dismissing a new-candidate suggestion
-- doesn't drop them -- it hides them from the list until undone, and the dismissal row itself is
-- never deleted, only marked undone. Logging isn't left to the app to remember to call: a trigger
-- on each table writes to time_off_audit_log itself, so a write to either table is ALWAYS logged,
-- not logged-if-the-call-site-remembered-to.
-- ============================================================================

-- One row per person who has ever had their Time Off account's status touched. Absent = never
-- deactivated (the common case) -- the Sync Exceptions "flagged inactive" flow only inserts/
-- updates a row here once an admin actually acts (Deactivate), never automatically.
create table if not exists public.time_off_account_status (
  person_id    uuid primary key references public.profiles(id) on delete cascade,
  status       text not null default 'active' check (status in ('active','deactivated')),
  reason       text,  -- free text -- e.g. "LifeLenz shows inactive since Dec 3, no termination_date on file"
  changed_by   uuid references public.profiles(id),
  changed_at   timestamptz default now()
);
alter table public.time_off_account_status enable row level security;
drop policy if exists "time_off_account_status: self or admin read" on public.time_off_account_status;
create policy "time_off_account_status: self or admin read" on public.time_off_account_status for select
  using ( person_id = auth.uid() or public.is_time_off_admin() );
drop policy if exists "time_off_account_status: admin write" on public.time_off_account_status;
create policy "time_off_account_status: admin write" on public.time_off_account_status for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

create or replace function public.log_time_off_account_status()
returns trigger
language plpgsql
as $$
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    coalesce(NEW.changed_by, auth.uid()),
    case when NEW.status = 'active' then 'account.reactivate' else 'account.deactivate' end,
    'time_off_account_status',
    NEW.person_id::text,
    case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end,
    to_jsonb(NEW)
  );
  return NEW;
end;
$$;
drop trigger if exists time_off_account_status_audit on public.time_off_account_status;
create trigger time_off_account_status_audit
  after insert or update on public.time_off_account_status
  for each row execute function public.log_time_off_account_status();

-- One row per (store, candidate) a Sync Exceptions "new/possibly eligible" suggestion was
-- dismissed for. `candidate_key` matches whatever identifies that row in the exceptions report --
-- a LifeLenz person_key when resolved, else the same synthetic 'name:<normalized>' fallback
-- scripts/lifelenz-pull.mjs's resolveRosterPersonKeys() already uses, so this never needs its own
-- separate identity scheme. A row here is NEVER deleted -- undone_at/undone_by record a reversal
-- in place, same reasoning as time_off_account_status never deleting history.
create table if not exists public.time_off_exception_dismissals (
  id            uuid primary key default gen_random_uuid(),
  loc           text not null,  -- zero-stripped
  candidate_key text not null,
  reason        text,
  dismissed_by  uuid references public.profiles(id),
  dismissed_at  timestamptz default now(),
  undone_by     uuid references public.profiles(id),
  undone_at     timestamptz,
  unique (loc, candidate_key)
);
create index if not exists time_off_exception_dismissals_loc_idx on public.time_off_exception_dismissals(loc);
alter table public.time_off_exception_dismissals enable row level security;
drop policy if exists "time_off_exception_dismissals: admin only" on public.time_off_exception_dismissals;
create policy "time_off_exception_dismissals: admin only" on public.time_off_exception_dismissals for all
  using ( public.is_time_off_admin() ) with check ( public.is_time_off_admin() );

create or replace function public.log_time_off_exception_dismissal()
returns trigger
language plpgsql
as $$
begin
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (
    coalesce(NEW.undone_by, NEW.dismissed_by, auth.uid()),
    case when NEW.undone_at is not null then 'exception.dismiss_undo' else 'exception.dismiss' end,
    'time_off_exception_dismissals',
    NEW.id::text,
    case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end,
    to_jsonb(NEW)
  );
  return NEW;
end;
$$;
drop trigger if exists time_off_exception_dismissals_audit on public.time_off_exception_dismissals;
create trigger time_off_exception_dismissals_audit
  after insert or update on public.time_off_exception_dismissals
  for each row execute function public.log_time_off_exception_dismissal();
