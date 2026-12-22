-- Leaders outside the approval chain: an admin setting, off until turned on (owner, 2026-12-22: "make that an option in
-- admin settings to enable"). Settings > Teams > "Leaders outside the chain can approve".
--   Off: Time Off admins and the approval chain decide. On: a GM or above over the store who outranks the requester can
--   too (schema-timeoff-overseers-decide-2026-12-22.sql). Only a Time Off admin can write time_off_policies.
-- Same function as that file with one condition added in front. Applying this turns the rule OFF. Safe to run twice (it
-- keeps the setting). ROLLBACK: re-run oversees_time_off_requester from that file; the column can stay.
begin;
alter table public.time_off_policies add column if not exists leaders_can_decide boolean not null default false;

create or replace function public.oversees_time_off_requester(p_loc text, p_person_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select leaders_can_decide from public.time_off_policies where id = 1), false)
    and coalesce(p_person_id <> auth.uid()
    and ltrim(coalesce(p_loc, ''), '0') <> ''
    and ltrim(p_loc, '0') = any (public.my_locs())
    and exists (
      select 1 from public.profiles me, public.profiles them
      where me.id = auth.uid() and them.id = p_person_id
        and public.time_off_role_rank(me.role) <= 6
        and public.time_off_role_rank(me.role) < public.time_off_role_rank(them.role)), false);
$$;
comment on function public.oversees_time_off_requester(text, uuid) is
  'TRUE if the leaders_can_decide setting is on and auth.uid() is a GM-or-above over the request''s store who outranks the requester (owner, 2026-12-22).';
commit;
