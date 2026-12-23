-- Time Off admins cannot approve their own time off (owner, 2026-12-23: "block [the backup admin] and any future admins
-- from approving [their] own time off, leave me and [the office super admin] as is").
--   Everyone else was already blocked. Admins were not: they could approve their own pending request, or record their own
--   time off as already approved.
--   Allowed: only the accounts in time_off_self_approvers. The first run fills it with the two enabled top-level admins of
--   that day. Anyone made an admin, super admin or owner later is NOT added, so they are blocked by default.
--   No one can change the list from the app: there is no write policy, so a new name is added by SQL on the owner's word.
--   Still allowed for everyone: asking for time off, editing a pending request, and cancelling.
-- Safe to run twice: the list is only filled while it is empty.
-- ROLLBACK: drop trigger time_off_requests_b_no_self_approval on public.time_off_requests;
begin;
create table if not exists public.time_off_self_approvers (
  person_id uuid primary key references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.time_off_self_approvers enable row level security;
revoke all on public.time_off_self_approvers from anon, authenticated;

insert into public.time_off_self_approvers (person_id)
select p.id from public.profiles p
where public.is_time_off_super_admin(p.id) and p.disabled_at is null and p.merged_into is null
  and not exists (select 1 from public.time_off_self_approvers);

create or replace function public.may_approve_own_time_off()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_time_off_admin() and exists (select 1 from public.time_off_self_approvers s where s.person_id = auth.uid());
$$;
comment on function public.may_approve_own_time_off() is
  'TRUE only for the Time Off admins on the owner''s list who may approve their own time off (owner, 2026-12-23).';
revoke all on function public.may_approve_own_time_off() from public, anon;
grant execute on function public.may_approve_own_time_off() to authenticated, service_role;

-- Not security definer: time_off_is_client() looks at the calling role, the same as the authority trigger. "b" in the name
-- makes it run right after time_off_requests_a_authority.
create or replace function public.time_off_no_self_approval()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not public.time_off_is_client() or NEW.person_id is distinct from auth.uid() then
    return NEW;
  end if;
  if ((TG_OP = 'INSERT' and NEW.status <> 'pending')
      or (TG_OP = 'UPDATE' and NEW.status is distinct from OLD.status and NEW.status <> 'cancelled'))
     and not public.may_approve_own_time_off() then
    raise exception 'You cannot approve or record your own time off. Send it as a request and another approver will decide.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;
drop trigger if exists time_off_requests_b_no_self_approval on public.time_off_requests;
create trigger time_off_requests_b_no_self_approval before insert or update on public.time_off_requests
  for each row execute function public.time_off_no_self_approval();
commit;
