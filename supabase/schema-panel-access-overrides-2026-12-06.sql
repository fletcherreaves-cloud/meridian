-- Panel access overrides -- per-user and per-role scoped panel allow/deny, on top of the
-- existing role-template + disabledPanels gate. Design fully written up beforehand in
-- memory/plan-panel-access-overrides-2026-12-05.md (Priya, 2026-12-05) -- this migration runs
-- exactly the schema proposed there (§2), unchanged. Owner approved running it live 2026-12-06,
-- including §6's open question: ship the coarser "actor holds a managing role" write-policy
-- check now (not a SQL port of canManageRole's ladder-distance check), tighten later if needed.
--
-- One override row per (scope_type, scope_id, panel_id): a user-scoped row always outranks a
-- role-scoped row for the same panel (resolvePanelOverride, src/engine/permissions.js, already
-- written and tested). A DENY override wins even over a level-1 role's unconditional admin/owner
-- bypass -- the only reading of "restrict any panel for any specific person" that does what was
-- asked. An ALLOW override grants a panel beyond what disabledPanels/the role template permit.

create table if not exists public.panel_access_overrides (
  id          uuid        default gen_random_uuid() primary key,
  scope_type  text        not null check (scope_type in ('user','role')),
  scope_id    text        not null,
  panel_id    text        not null,
  mode        text        not null check (mode in ('allow','deny')),
  note        text,
  created_by  uuid        references public.profiles(id),
  created_at  timestamptz not null default now(),
  tenant_id   uuid
);

create unique index if not exists panel_access_overrides_scope_panel_uniq
  on public.panel_access_overrides (scope_type, scope_id, panel_id);

alter table public.panel_access_overrides enable row level security;

drop trigger if exists set_tenant_id_trg on public.panel_access_overrides;
create trigger set_tenant_id_trg before insert on public.panel_access_overrides
  for each row execute function public.set_tenant_id();

drop policy if exists "panel_access_overrides: tenant select" on public.panel_access_overrides;
drop policy if exists "panel_access_overrides: managers write" on public.panel_access_overrides;

create policy "panel_access_overrides: tenant select" on public.panel_access_overrides
  for select using (tenant_id = public.current_tenant_id());

create policy "panel_access_overrides: managers write" on public.panel_access_overrides
  for all using (
    tenant_id = public.current_tenant_id()
    and public.get_my_role() in ('admin','owner','vp','do','om','area_supervisor')
  )
  with check (tenant_id = public.current_tenant_id());
