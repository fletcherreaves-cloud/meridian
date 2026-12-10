-- Panel access overrides: WRITE access narrowed to profiles.is_developer (owner scope note,
-- 2026-12-10, received mid-dispatch on dec-panel-override-admin-bypass-2026-12-05): "I think
-- long term this is the answer [admin/owner unconditionally un-restrictable AS TARGETS]. For
-- now, only me as developer have ability to restrict. I want to make sure once invited all they
-- see are vetted and solid panels."
--
-- Two separate axes, only one changed:
--   1. Who can be the TARGET of a DENY -- still never admin/owner. Unchanged, enforced app-side
--      by canSeePanel's precedence (src/engine/permissions.js) -- this table has no opinion on it.
--   2. Who can WRITE an override row at all -- THIS migration. Was any of
--      ('admin','owner','vp','do','om','area_supervisor'); now gated to the same
--      `profiles.is_developer` boolean that already gates the Panel Manager kill switch, the
--      Settings "🛠 Dev" tab, and Feature Requests' dev_notes field (App.js's `isDeveloper`,
--      threaded the same way into the new src/views/admin.js gate on "🧩 Panel Access"). Today
--      that is exactly one profile.
--
-- Also closes a real pre-existing gap, not introduced by this migration but exposed by writing
-- a real WITH CHECK for the first time: Postgres RLS applies a `FOR ALL` policy's USING clause
-- to SELECT/UPDATE/DELETE only -- INSERT is governed by WITH CHECK alone. The original policy's
-- WITH CHECK checked only `tenant_id = current_tenant_id()`, with no role check at all, so ANY
-- signed-in member of the tenant could already INSERT a panel_access_overrides row regardless of
-- role -- the "managers write" role list only ever restricted SELECT/UPDATE/DELETE. This
-- migration's WITH CHECK adds `is_my_developer()` so INSERT is actually gated too, not just read
-- back out through the narrower policy on the next page load.
create or replace function public.is_my_developer()
returns boolean language sql security definer stable as $$
  select coalesce(is_developer, false) from public.profiles where id = auth.uid();
$$;

drop policy if exists "panel_access_overrides: managers write" on public.panel_access_overrides;
drop policy if exists "panel_access_overrides: developer write" on public.panel_access_overrides;

create policy "panel_access_overrides: developer write" on public.panel_access_overrides
  for all using (
    tenant_id = public.current_tenant_id()
    and public.is_my_developer()
  )
  with check (
    tenant_id = public.current_tenant_id()
    and public.is_my_developer()
  );

-- "tenant select" (unchanged, not touched by this migration) still lets every tenant member READ
-- rows -- UserProfileReportModal's read-only "📋 Report" stays available to any fullAccess admin,
-- matching the app-side split (read vs. write) this same dispatch's admin.js change makes.
