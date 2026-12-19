-- DRAFT -- NOT APPLIED. Time Off staging import (owner ask, 2026-12-19: "build the staging import with
-- LifeLenz email default"). Bulk Import's staging preview works without this; its Stage button stays off
-- until this has run (src/lib/timeoff-staging-io.js probes for it). Rollback:
-- supabase/rollback-timeoff-staging-import-2026-12-19.sql. Design: memory/plan-timeoff-staging-import-2026-12-19.md.
--
-- Three parts, all additive:
--   1. pending_invites gets staged_hire_date, staged_job_title_code, staged_grant_source.
--   2. A new admin-only table, time_off_staged_approvers: one row per (person email, step 1-3) holding the
--      approver's email. Most people and approvers have no account yet, so routing rows (which need two
--      profiles ids) cannot be written at import time. Bulk Import's "Apply approver routing" writes
--      person-level time_off_approval_routing rows from this table once both accounts exist.
--   3. handle_new_user() -- same as the live definition read 2026-12-19, plus two changes:
--      a. profiles.hire_date / job_title_code are set from the staged columns (the grant engine reads them);
--      b. staged balances use coalesce(staged_grant_source,'auto') instead of the hardcoded 'auto', so a
--         2027 override from the owner's sheet lands as 'manual' and Apply Auto Grants never overwrites it
--         (applyAutoGrant only skips grant_source='manual' rows).
--   is_active_time_off_approver() is NOT changed: steps 1 and 2 can approve, step 3 stays escalation-only.

begin;

-- 1. pending_invites: staged hire date, job code, grant source ----------------------------------------
alter table public.pending_invites add column if not exists staged_hire_date date;
alter table public.pending_invites add column if not exists staged_job_title_code text;
alter table public.pending_invites add column if not exists staged_grant_source text;
alter table public.pending_invites drop constraint if exists pending_invites_staged_grant_source_check;
alter table public.pending_invites add constraint pending_invites_staged_grant_source_check
  check (staged_grant_source is null or staged_grant_source in ('auto', 'manual'));
comment on column public.pending_invites.staged_hire_date is
  'Hire date from the staging sheet. handle_new_user() copies it to profiles.hire_date. 2026-12-19.';
comment on column public.pending_invites.staged_job_title_code is
  'LifeLenz job code from the staging sheet. handle_new_user() copies it to profiles.job_title_code. 2026-12-19.';
comment on column public.pending_invites.staged_grant_source is
  'grant_source for the staged balances: manual for an owner override (Apply Auto Grants leaves manual rows alone). NULL = auto. 2026-12-19.';

-- 2. time_off_staged_approvers -------------------------------------------------------------------------
create table if not exists public.time_off_staged_approvers (
  email          text not null,
  step_order     integer not null check (step_order between 1 and 3),
  approver_email text not null,
  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (email, step_order),
  check (email = lower(email) and approver_email = lower(approver_email)),
  check (email <> approver_email)
);
comment on table public.time_off_staged_approvers is
  'Approver chain staged from the Time Off staging sheet, by email, before accounts exist. Bulk Import''s "Apply approver routing" turns rows whose person AND approver both have profiles into person-level time_off_approval_routing rows (idempotent). Step 3 is escalation only under is_active_time_off_approver(). 2026-12-19.';

alter table public.time_off_staged_approvers enable row level security;
-- Same shape as pending_invites: admin/owner only, plus the restrictive Time-Off-only read guard.
drop policy if exists "time_off_staged_approvers: admin all" on public.time_off_staged_approvers;
create policy "time_off_staged_approvers: admin all" on public.time_off_staged_approvers for all
  using ((select public.get_my_role()) in ('admin', 'owner'))
  with check ((select public.get_my_role()) in ('admin', 'owner'));
drop policy if exists "time_off_staged_approvers: timeoff_only admin only" on public.time_off_staged_approvers;
create policy "time_off_staged_approvers: timeoff_only admin only" on public.time_off_staged_approvers
  as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
revoke select, insert, update, delete, truncate on public.time_off_staged_approvers from anon;

-- 3. handle_new_user() ---------------------------------------------------------------------------------
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  pending public.pending_invites%rowtype;
begin
  select * into pending from public.pending_invites
    where lower(email) = lower(new.email) and consumed_at is null
    order by created_at desc limit 1;

  insert into public.profiles (id, email, name, role, accessible_locs, position_tag, tenant_id, hire_date, job_title_code)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    case when pending.email is not null then coalesce(pending.role, 'manager') else null end,
    case when pending.email is not null then pending.accessible_locs else array['__none__']::text[] end,
    pending.position_tag,
    case when pending.email is not null then '00000000-0000-0000-0000-000000000001'::uuid else null end,
    pending.staged_hire_date,
    pending.staged_job_title_code
  )
  on conflict (id) do nothing;

  if pending.email is not null and pending.staged_grant_year is not null and pending.staged_loc is not null then
    if pending.staged_vacation_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'vacation', pending.staged_grant_year, pending.staged_vacation_days, coalesce(pending.staged_grant_source, 'auto'))
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_pto_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'pto', pending.staged_grant_year, pending.staged_pto_days, coalesce(pending.staged_grant_source, 'auto'))
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_holiday_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'holiday', pending.staged_grant_year, pending.staged_holiday_days, coalesce(pending.staged_grant_source, 'auto'))
      on conflict (person_id, bucket, year) do nothing;
    end if;
  end if;

  if pending.email is not null then
    update public.pending_invites set consumed_at = now() where email = pending.email;
  end if;

  return new;
end;
$function$;

commit;

-- Verify after applying (read-only):
--   select column_name from information_schema.columns where table_schema='public' and table_name='pending_invites'
--     and column_name in ('staged_hire_date','staged_job_title_code','staged_grant_source');            -- 3 rows
--   select relrowsecurity from pg_class where oid='public.time_off_staged_approvers'::regclass;          -- true
--   select count(*) from pg_policies where tablename='time_off_staged_approvers';                         -- 2
--   select privilege_type from information_schema.role_table_grants
--     where table_name='time_off_staged_approvers' and grantee='anon';                                   -- 0 rows
--   select pg_get_functiondef('public.handle_new_user'::regproc) ~ 'staged_grant_source';               -- true
