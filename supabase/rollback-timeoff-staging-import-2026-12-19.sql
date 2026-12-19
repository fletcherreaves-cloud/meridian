-- Rollback for schema-timeoff-staging-import-2026-12-19.sql. Restores handle_new_user() exactly as it was
-- live on 2026-12-19 (read via pg_get_functiondef before the draft was written), then drops the additions.
-- Dropping the table discards any staged approver chains that were not yet applied.

begin;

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

  insert into public.profiles (id, email, name, role, accessible_locs, position_tag, tenant_id)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    case when pending.email is not null then coalesce(pending.role, 'manager') else null end,
    case when pending.email is not null then pending.accessible_locs else array['__none__']::text[] end,
    pending.position_tag,
    case when pending.email is not null then '00000000-0000-0000-0000-000000000001'::uuid else null end
  )
  on conflict (id) do nothing;

  if pending.email is not null and pending.staged_grant_year is not null and pending.staged_loc is not null then
    if pending.staged_vacation_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'vacation', pending.staged_grant_year, pending.staged_vacation_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_pto_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'pto', pending.staged_grant_year, pending.staged_pto_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
    if pending.staged_holiday_days is not null then
      insert into public.time_off_balances (person_id, loc, bucket, year, granted_days, grant_source)
      values (new.id, pending.staged_loc, 'holiday', pending.staged_grant_year, pending.staged_holiday_days, 'auto')
      on conflict (person_id, bucket, year) do nothing;
    end if;
  end if;

  if pending.email is not null then
    update public.pending_invites set consumed_at = now() where email = pending.email;
  end if;

  return new;
end;
$function$;

drop table if exists public.time_off_staged_approvers;
alter table public.pending_invites drop constraint if exists pending_invites_staged_grant_source_check;
alter table public.pending_invites drop column if exists staged_grant_source;
alter table public.pending_invites drop column if exists staged_job_title_code;
alter table public.pending_invites drop column if exists staged_hire_date;

commit;
