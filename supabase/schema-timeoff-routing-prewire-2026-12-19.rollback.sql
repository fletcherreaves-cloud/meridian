-- Rollback for schema-timeoff-routing-prewire-2026-12-19.sql. Delete waiting rules first
-- (approver_person_id is null), since the column goes back to NOT NULL.
drop trigger if exists activate_prewired_time_off_routing on public.profiles;
drop function if exists public.activate_prewired_time_off_routing();
delete from public.time_off_approval_routing where approver_person_id is null or (person_email is not null and person_id is null);
alter table public.time_off_approval_routing drop constraint if exists time_off_approval_routing_approver_present;
alter table public.time_off_approval_routing alter column approver_person_id set not null;
drop index if exists time_off_approval_routing_approver_email_idx;
drop index if exists time_off_approval_routing_person_email_idx;
alter table public.time_off_approval_routing drop column if exists person_email;
alter table public.time_off_approval_routing drop column if exists approver_email;
