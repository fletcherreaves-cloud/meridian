-- 2026-12-16 data-access hardening, part A (owner list items 1 and 4). Applied live 2026-12-16.
-- Measured baseline first (REST, anon key + a signed-in GM/OM JWT, real RLS): the GM test login could read the
-- review at store 20475 (outside its store 3708), and read every profile row including the admin's timeoff_pin_hash.

-- ITEM 1: reviews. The permissive tenant_* policies let any signed-in user of the tenant read/edit/delete/insert any
-- review at any store, which made every role/store policy beside them decorative (permissive policies OR together).
-- The role+store read policies, "reviews: authenticated write/update" (reviews_write_allowed) and admin/owner policies stay.
drop policy if exists tenant_select on public.reviews;
drop policy if exists tenant_update on public.reviews;
drop policy if exists tenant_delete on public.reviews;
drop policy if exists tenant_insert on public.reviews;

-- reviews_write_allowed: its third branch let a NULL accessible_locs mean "every store" for a non-admin role. With the
-- my_locs() change (part B) that no longer holds anywhere else, so close it here too. admin/owner pass on the first branch.
create or replace function public.reviews_write_allowed(loc text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select
    public.get_my_role() in ('admin', 'owner')
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.person is not null and trim(p.person) <> ''
        and public.person_oversees_loc(p.person, loc)
    )
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and (p.person is null or trim(p.person) = '')
        and public.get_my_role() in
          ('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'manager')
        and p.accessible_locs is not null
        and loc = any(p.accessible_locs)
    );
$function$;

-- ITEM 4: cash_sheet_daily + dar_rows are source rows. Only the import job (service role, bypasses RLS) and admin/owner write them.
-- The old permissive ALL "<t>_tenant_loc_scope" policy also granted store users insert/update/delete on their stores, so it goes too;
-- reads stay on tenant_select, narrowed by the existing restrictive "<t>_loc_scope".
drop policy if exists tenant_update on public.cash_sheet_daily;
drop policy if exists tenant_delete on public.cash_sheet_daily;
drop policy if exists tenant_insert on public.cash_sheet_daily;
drop policy if exists cash_sheet_daily_tenant_loc_scope on public.cash_sheet_daily;
drop policy if exists cash_sheet_daily_admin_write on public.cash_sheet_daily;
create policy cash_sheet_daily_admin_write on public.cash_sheet_daily for all to authenticated
  using (public.get_my_role() in ('admin','owner') and tenant_id = public.current_tenant_id())
  with check (public.get_my_role() in ('admin','owner') and tenant_id = public.current_tenant_id());

drop policy if exists tenant_update on public.dar_rows;
drop policy if exists tenant_delete on public.dar_rows;
drop policy if exists tenant_insert on public.dar_rows;
drop policy if exists dar_rows_tenant_loc_scope on public.dar_rows;
drop policy if exists dar_rows_admin_write on public.dar_rows;
create policy dar_rows_admin_write on public.dar_rows for all to authenticated
  using (public.get_my_role() in ('admin','owner') and tenant_id = public.current_tenant_id())
  with check (public.get_my_role() in ('admin','owner') and tenant_id = public.current_tenant_id());
