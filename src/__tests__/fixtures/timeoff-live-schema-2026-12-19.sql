-- Faithful PGlite copy of the LIVE time-off schema as read through the Management API on 2026-12-19
-- (tables/constraints/indexes/policies/triggers/functions of the time_off_* objects this migration touches).
-- Test fixture only -- never applied anywhere.  Supabase's auth.uid() and roles are stubbed at the top.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table public.profiles (
  id uuid primary key, role text not null default 'manager', accessible_locs text[], merged_into uuid, disabled_at timestamptz);

create table public.time_off_admins (
  person_id uuid primary key references public.profiles(id) on delete cascade,
  super_admin boolean not null default false, granted_by uuid, granted_at timestamptz default now());
create table public.time_off_approval_routing (
  id uuid primary key default gen_random_uuid(), loc text, person_id uuid, step_order integer not null,
  approver_person_id uuid not null, escalate_after_hours numeric, updated_at timestamptz default now(),
  patch text, patch_locs text[]);
create table public.time_off_temp_coverage (
  id uuid primary key default gen_random_uuid(), scope_type text, loc text, patch text, person_id uuid,
  covering_person_id uuid, start_date date, end_date date, reason text, created_at timestamptz, updated_at timestamptz, patch_locs text[]);

create table public.time_off_requests (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.profiles(id) on delete cascade,
  loc text not null,
  bucket text not null check (bucket = any (array['vacation','pto','unpaid','holiday'])),
  start_date date not null, end_date date not null,
  days_requested numeric not null,
  note text,
  status text not null default 'pending',
  current_step integer not null default 1,
  awarded_by uuid references public.profiles(id),
  paid boolean not null default true,
  created_at timestamptz default now(), decided_at timestamptz,
  constraint time_off_requests_check check (end_date >= start_date),
  constraint time_off_requests_check1 check (bucket <> 'unpaid' or paid = false),
  constraint time_off_requests_days_requested_check check (days_requested > 0),
  constraint time_off_requests_holiday_month_check check (bucket <> 'holiday' or extract(month from start_date) = any (array[5,11,12])),
  constraint time_off_requests_holiday_one_day_check check (bucket <> 'holiday' or (start_date = end_date and days_requested = 1)),
  constraint time_off_requests_status_check check (status = any (array['pending','approved','denied','cancelled'])));
create unique index time_off_requests_holiday_one_per_month_idx on public.time_off_requests
  (person_id, extract(year from start_date), extract(month from start_date))
  where bucket = 'holiday' and status = any (array['pending','approved']);
create index time_off_requests_loc_idx on public.time_off_requests (loc);
create index time_off_requests_person_idx on public.time_off_requests (person_id);

create table public.time_off_balances (
  person_id uuid not null references public.profiles(id) on delete cascade,
  loc text not null,
  bucket text not null check (bucket = any (array['vacation','pto','holiday'])),
  year integer not null,
  granted_days numeric not null default 0, carried_in_days numeric not null default 0,
  used_days numeric not null default 0, adjusted_days numeric not null default 0,
  updated_at timestamptz default now(),
  grant_source text not null default 'manual' check (grant_source = any (array['auto','manual'])),
  primary key (person_id, bucket, year));

create table public.time_off_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  action text not null, target_type text not null, target_id text,
  before_data jsonb, after_data jsonb, device_info text, created_at timestamptz default now());
create index time_off_audit_log_actor_idx on public.time_off_audit_log (actor_id);
create index time_off_audit_log_target_idx on public.time_off_audit_log (target_type, target_id);

create table public.time_off_balance_change_requests (
  id uuid primary key default gen_random_uuid(), proposer_id uuid not null, target_person_id uuid not null,
  loc text, bucket text not null, year integer not null,
  proposed_granted_days numeric, proposed_carried_in_days numeric, proposed_adjusted_days numeric,
  reason text, status text not null default 'pending', decided_by uuid, decided_at timestamptz,
  decision_note text, created_at timestamptz default now());

CREATE OR REPLACE FUNCTION public.is_time_off_admin(uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin','owner'))
      or exists (select 1 from public.time_off_admins ta where ta.person_id = uid);
$function$;

CREATE OR REPLACE FUNCTION public.is_time_off_super_admin(uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin','owner'))
      or exists (select 1 from public.time_off_admins ta where ta.person_id = uid and ta.super_admin);
$function$;

CREATE OR REPLACE FUNCTION public.my_locs()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
           when p.merged_into is not null or p.disabled_at is not null then '{}'::text[]
           when p.accessible_locs is null or cardinality(p.accessible_locs) = 0
                then (case when p.role in ('admin','owner') then null else '{}'::text[] end)
           else (select array_agg(ltrim(x, '0')) from unnest(p.accessible_locs) as t(x))
         end
  from public.profiles p
  where p.id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION public.is_active_time_off_approver(p_loc text, p_person_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.is_time_off_balance_approver(uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (select 1 from public.profiles p where p.id = uid and p.role in ('admin', 'owner', 'vp', 'do', 'om'))
      or public.is_time_off_admin(uid);
$function$;

CREATE OR REPLACE FUNCTION public.enforce_time_off_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

CREATE OR REPLACE FUNCTION public.enforce_holiday_adjacency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if NEW.bucket <> 'holiday' or NEW.status not in ('pending','approved') then
    return NEW;
  end if;
  if exists (
    select 1 from public.time_off_requests r
    where r.person_id = NEW.person_id
      and r.id <> NEW.id
      and r.bucket in ('vacation','pto')
      and r.status in ('pending','approved')
      and r.start_date <= (NEW.end_date + 1)
      and r.end_date >= (NEW.start_date - 1)
  ) then
    raise exception 'Holiday requests cannot be adjacent to a vacation or PTO request';
  end if;
  return NEW;
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_time_off_request_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
end; $function$;

-- triggers (live)
create trigger time_off_requests_balance_floor before insert or update on public.time_off_requests
  for each row execute function enforce_time_off_balance();
create trigger time_off_requests_holiday_adjacency before insert or update on public.time_off_requests
  for each row execute function enforce_holiday_adjacency();
create trigger time_off_requests_update_guard before update on public.time_off_requests
  for each row execute function guard_time_off_request_update();

-- RLS + policies (live, from pg_policies)
alter table public.time_off_admins enable row level security;
alter table public.time_off_approval_routing enable row level security;
alter table public.time_off_temp_coverage enable row level security;
alter table public.time_off_requests enable row level security;
alter table public.time_off_balances enable row level security;
alter table public.time_off_audit_log enable row level security;
alter table public.time_off_balance_change_requests enable row level security;

create policy "time_off_admins_read_scope" on public.time_off_admins for select to authenticated using (true);
create policy "time_off_admins: super admin writes" on public.time_off_admins for all using (is_time_off_super_admin()) with check (is_time_off_super_admin());
create policy "time_off_approval_routing_read_scope" on public.time_off_approval_routing for select to authenticated using (true);
create policy "time_off_temp_coverage_read_scope" on public.time_off_temp_coverage for select to authenticated using (true);

create policy "time_off_requests: admin insert" on public.time_off_requests for insert with check (is_time_off_admin());
create policy "time_off_requests: self insert" on public.time_off_requests for insert
  with check (person_id = (select auth.uid()) and status = 'pending' and awarded_by is null and current_step = 1);
create policy "time_off_requests: self or overseer read" on public.time_off_requests for select
  using (person_id = (select auth.uid()) or (select my_locs()) is null
         or ltrim(loc, '0') in (select unnest((select my_locs())))
         or (select is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id)));
create policy "time_off_requests: self or overseer update" on public.time_off_requests for update
  using (person_id = (select auth.uid()) or (select my_locs()) is null
         or ltrim(loc, '0') in (select unnest((select my_locs())))
         or (select is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id)));

create policy "time_off_balances: self or overseer read" on public.time_off_balances for select
  using (person_id = (select auth.uid()) or (select my_locs()) is null or ltrim(loc, '0') in (select unnest((select my_locs()))));
create policy "time_off_balances: overseer write" on public.time_off_balances for all
  using ((select my_locs()) is null or ltrim(loc, '0') in (select unnest((select my_locs()))))
  with check ((select my_locs()) is null or ltrim(loc, '0') in (select unnest((select my_locs()))));

create policy "time_off_audit_log: admin or self read" on public.time_off_audit_log for select
  using (is_time_off_admin() or actor_id = (select auth.uid()));
create policy "time_off_audit_log: self insert" on public.time_off_audit_log for insert
  with check (actor_id = (select auth.uid()) or actor_id is null);

create policy "time_off_balance_change_requests: approver decide" on public.time_off_balance_change_requests for update
  using (is_time_off_balance_approver() or is_time_off_admin()) with check (is_time_off_balance_approver() or is_time_off_admin());
create policy "time_off_balance_change_requests: proposer target approver read" on public.time_off_balance_change_requests for select
  using (proposer_id = (select auth.uid()) or target_person_id = (select auth.uid()) or is_time_off_balance_approver() or is_time_off_admin());
create policy "time_off_balance_change_requests: self propose" on public.time_off_balance_change_requests for insert
  with check (proposer_id = (select auth.uid()) and proposer_id <> target_person_id and status = 'pending' and decided_by is null and decided_at is null);

grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;
grant all on all tables in schema public to service_role;
