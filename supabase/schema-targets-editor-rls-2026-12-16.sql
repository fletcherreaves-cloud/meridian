-- Official targets: one designated editor, assigned by an admin (owner decision 2026-12-16,
-- card req-1797474900010, database side item 1).
--
-- Owner, verbatim: "I write them and propose to operators monthly/yearly and make changes only on
-- their explicit request ... If future orgs onboard, this would need to be setup for admin with
-- ability to designate someone in charge. You do not need multiple hands with ability to change
-- this whenever."
--
-- So: nobody writes monthly_targets / yearly_targets by role alone -- not owner, not admin. Only a
-- user holding an active panel_owner_grants row in zone 'official-targets' may insert, update or
-- delete them. Only role 'admin' may create or change grants in that zone. Reads are unchanged.
-- The import scripts write with the service role, which bypasses RLS, so they are unaffected.
--
-- Permissive policies OR together, so the narrowing is done with RESTRICTIVE per-command policies;
-- the existing tenant and my_locs() policies stay as they are.

create or replace function public.can_edit_official_targets()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.panel_owner_grants g
    where g.tenant_id = public.current_tenant_id()
      and g.panel_id = 'official-targets'
      and g.user_id = auth.uid()
      and g.revoked_at is null
  );
$$;
revoke all on function public.can_edit_official_targets() from public;
grant execute on function public.can_edit_official_targets() to authenticated;

-- monthly_targets
drop policy if exists monthly_targets_editor_insert on public.monthly_targets;
create policy monthly_targets_editor_insert on public.monthly_targets
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists monthly_targets_editor_update on public.monthly_targets;
create policy monthly_targets_editor_update on public.monthly_targets
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists monthly_targets_editor_delete on public.monthly_targets;
create policy monthly_targets_editor_delete on public.monthly_targets
  as restrictive for delete to public using (public.can_edit_official_targets());

-- yearly_targets
drop policy if exists yearly_targets_editor_insert on public.yearly_targets;
create policy yearly_targets_editor_insert on public.yearly_targets
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists yearly_targets_editor_update on public.yearly_targets;
create policy yearly_targets_editor_update on public.yearly_targets
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists yearly_targets_editor_delete on public.yearly_targets;
create policy yearly_targets_editor_delete on public.yearly_targets
  as restrictive for delete to public using (public.can_edit_official_targets());

-- panel_owner_grants: only an admin may assign or change the 'official-targets' zone. (Before this,
-- owner/vp/do -- and any existing grantee of a zone -- could write grants for any panel_id, so a VP
-- could have assigned themselves.) Other zones are unaffected.
drop policy if exists panel_owner_grants_official_targets_admin_insert on public.panel_owner_grants;
create policy panel_owner_grants_official_targets_admin_insert on public.panel_owner_grants
  as restrictive for insert to public
  with check (panel_id <> 'official-targets' or public.get_my_role() = 'admin');
drop policy if exists panel_owner_grants_official_targets_admin_update on public.panel_owner_grants;
create policy panel_owner_grants_official_targets_admin_update on public.panel_owner_grants
  as restrictive for update to public
  using (panel_id <> 'official-targets' or public.get_my_role() = 'admin')
  with check (panel_id <> 'official-targets' or public.get_my_role() = 'admin');

-- Seed (run once, live, 2026-12-16; kept here as a record, guarded so a re-run adds nothing):
-- the owner's account is the designated editor for tenant 1.
insert into public.panel_owner_grants (panel_id, user_id, user_label, granted_by, tenant_id)
select 'official-targets', 'c71d28f2-a210-42b3-8dfd-c872045010d5', 'Fletcher Reaves',
       'c71d28f2-a210-42b3-8dfd-c872045010d5', '00000000-0000-0000-0000-000000000001'
where not exists (
  select 1 from public.panel_owner_grants
  where panel_id = 'official-targets' and user_id = 'c71d28f2-a210-42b3-8dfd-c872045010d5' and revoked_at is null
);
