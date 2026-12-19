-- Prewired Teams rules (owner ask 2026-12-19: "noone of them do, that's why i am suggesting we prewire it").
-- Approval rules can now name people who have not signed in yet. A rule stores the approver's email
-- (and, for a person-specific rule, the requester's email). The profile id is filled in the moment
-- that person's profile is created at first sign-in, and the rule starts working then. Until then the
-- app treats it as waiting (src/engine/time-off.js isWaitingRoutingRow) and the next live rule, or the
-- org-wide default, covers the request. is_active_time_off_approver() needs no change: a waiting row
-- has a null approver_person_id / person_id, so it matches nobody.

alter table public.time_off_approval_routing add column if not exists approver_email text;
alter table public.time_off_approval_routing add column if not exists person_email text;
alter table public.time_off_approval_routing alter column approver_person_id drop not null;
alter table public.time_off_approval_routing drop constraint if exists time_off_approval_routing_approver_present;
alter table public.time_off_approval_routing add constraint time_off_approval_routing_approver_present
  check (approver_person_id is not null or nullif(btrim(approver_email), '') is not null);

create index if not exists time_off_approval_routing_approver_email_idx
  on public.time_off_approval_routing (lower(approver_email)) where approver_person_id is null;
create index if not exists time_off_approval_routing_person_email_idx
  on public.time_off_approval_routing (lower(person_email)) where person_id is null;

-- Activate any waiting rules for a newly created profile (first sign-in). Separate from
-- handle_new_user() on purpose, so that function is not rewritten here.
create or replace function public.activate_prewired_time_off_routing()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_email text;
begin
  select lower(u.email) into v_email from auth.users u where u.id = new.id;
  if v_email is null then return new; end if;
  update public.time_off_approval_routing
     set approver_person_id = new.id, updated_at = now()
   where approver_person_id is null and lower(approver_email) = v_email;
  update public.time_off_approval_routing
     set person_id = new.id, updated_at = now()
   where person_id is null and lower(person_email) = v_email;
  return new;
end;
$$;
revoke all on function public.activate_prewired_time_off_routing() from public, anon, authenticated;

drop trigger if exists activate_prewired_time_off_routing on public.profiles;
create trigger activate_prewired_time_off_routing
  after insert on public.profiles
  for each row execute function public.activate_prewired_time_off_routing();
