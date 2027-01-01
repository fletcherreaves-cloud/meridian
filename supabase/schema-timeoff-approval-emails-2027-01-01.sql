-- Approval emails (owner, 2027-01-01: an email to an office admin for every approval). Adds who gets them to the existing
-- time_off_comm_settings row, so its policies already cover it: a Time Off admin reads, only a super admin writes.
-- Empty = nobody, so adding the column changes nothing by itself.
-- time_off_approval_email_info() is what the approver's own session asks right after an approval. An approver cannot read the
-- settings row, so it answers only for a request that is approved and that the caller may decide, and returns who to tell and
-- the two names the email needs. It leaves out the caller and the person the request is for; both already know.
-- ROLLBACK: drop function if exists public.time_off_approval_email_info(uuid);
--           alter table public.time_off_comm_settings drop column if exists approval_email_ids;
alter table public.time_off_comm_settings
  add column if not exists approval_email_ids uuid[] not null default '{}';

create or replace function public.time_off_approval_email_info(p_request_id uuid)
returns table(recipient_id uuid, person_name text, approver_name text)
language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
  select c.id, rp.name, ap.name
  from public.time_off_requests r
  join public.profiles rp on rp.id = r.person_id and rp.tenant_id = public.current_tenant_id()
  join public.time_off_comm_settings s on s.tenant_id = rp.tenant_id
  cross join lateral unnest(s.approval_email_ids) as x(id)
  join public.profiles c on c.id = x.id and c.tenant_id = rp.tenant_id and c.disabled_at is null and c.merged_into is null
  left join public.profiles ap on ap.id = auth.uid()
  where r.id = p_request_id
    and r.status = 'approved'
    and auth.uid() is not null
    and c.id <> auth.uid()
    and c.id <> r.person_id
    and (public.is_time_off_admin() or public.can_decide_time_off(r.loc, r.person_id));
$$;
revoke all on function public.time_off_approval_email_info(uuid) from public, anon;
grant execute on function public.time_off_approval_email_info(uuid) to authenticated;
