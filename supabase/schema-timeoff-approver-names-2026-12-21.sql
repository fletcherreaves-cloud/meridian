-- Time Off: names of the people on the caller's own approval path (2026-12-21).
--
-- Why: Request Time Off's "Who will review this" showed "Assigned approver" instead of a name
-- whenever the approver's profile sits outside the requester's readable set. Since RLS hardening D
-- (2026-12-16) a non-admin reads only their own profile plus profiles whose stores overlap theirs,
-- so an approver with no store list (an owner/admin) or one at other stores is unreadable, even
-- though the requester can read the routing rule that names them. Found on the owner's phone test.
--
-- What it returns: (person_id, name) only. No email, role, stores or anything else. Only for people
-- who are approvers on a rule the caller could already read, or on a step of the caller's own
-- requests:
--   * the caller's own personal rule (person_id = caller, or person_email = caller's email);
--   * the org-wide catch-all (no store, no person, no patch);
--   * store rules for the caller's stores (all stores for an admin/owner, whose my_locs() is NULL);
--   * patch rules whose stores overlap the caller's;
--   * approval steps on requests the caller made.
-- Same tenant only. Owner rule 2026-11-11: names follow the existing role/scope gates, and a
-- requester seeing who reviews their own request creates no new exposure.
--
-- Rollback: drop function public.time_off_my_approver_names();

create or replace function public.time_off_my_approver_names()
returns table (person_id uuid, name text)
language sql
stable
security definer
set search_path to 'public'
as $$
  with me as (
    select auth.uid() as uid,
           lower(coalesce(auth.jwt()->>'email', '')) as email,
           public.my_locs() as locs,
           public.current_tenant_id() as tenant
  ),
  approver_ids as (
    select r.approver_person_id as id
    from public.time_off_approval_routing r, me
    where r.approver_person_id is not null
      and (
        r.person_id = me.uid
        or (me.email <> '' and lower(r.person_email) = me.email)
        or (r.loc is null and r.person_id is null and r.person_email is null and r.patch is null and r.patch_locs is null)
        or (r.loc is not null and r.person_id is null and r.person_email is null
            and (me.locs is null or ltrim(r.loc, '0') = any(me.locs)))
        or (r.patch_locs is not null and r.person_id is null and r.person_email is null
            and (me.locs is null or (select array_agg(ltrim(x, '0')) from unnest(r.patch_locs) x) && me.locs))
      )
    union
    select s.approver_person_id
    from public.time_off_approval_steps s
    join public.time_off_requests q on q.id = s.request_id, me
    where q.person_id = me.uid and s.approver_person_id is not null
  )
  select p.id, p.name
  from public.profiles p, me
  where p.id in (select id from approver_ids)
    and p.tenant_id = me.tenant
    and me.uid is not null
$$;

revoke all on function public.time_off_my_approver_names() from public, anon;
grant execute on function public.time_off_my_approver_names() to authenticated;
