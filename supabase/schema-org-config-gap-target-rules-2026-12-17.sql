-- Gap-target rules (card req-1797474900003 follow-up A, owner 2026-12-17). NOT APPLIED -- Mise applies DDL.
--
-- The Smart Targets "Gap target rules" block (cash O/S floor, cash O/S cap, peer-flag percent) is stored in org_config under
-- key 'gap_target_rules'. Measured read-only 2026-12-17 on the live project: org_config's write policies admit get_my_role()
-- in ('admin','area_supervisor') and ('admin','supervisor') only, so role 'owner' and an official-targets grant holder
-- cannot write it today. Reads are already open to every signed-in user of the tenant.
--
-- This adds ONE extra permissive write policy, limited to that single key, for admin, owner, or a holder of the
-- official-targets grant (the same can_edit_official_targets() the target_overrides policies use). Other org_config keys and
-- the existing policies are untouched. Until it is applied the screen shows the database's refusal instead of looking saved,
-- and reads still work (missing row = defaults).
drop policy if exists "config: gap target rules write" on public.org_config;
create policy "config: gap target rules write" on public.org_config
  for all to authenticated
  using (key = 'gap_target_rules' and tenant_id = public.current_tenant_id()
         and (public.get_my_role() in ('admin','owner') or public.can_edit_official_targets()))
  with check (key = 'gap_target_rules' and tenant_id = public.current_tenant_id()
         and (public.get_my_role() in ('admin','owner') or public.can_edit_official_targets()));
