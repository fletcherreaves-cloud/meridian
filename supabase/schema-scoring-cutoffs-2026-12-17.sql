-- Scoring cutoffs (card req-1797474900005, first slice, 2026-12-17). APPLIED LIVE 2026-12-17 ~03:30 UTC by Mise (Management API): 4 policies, RLS on; no-grant insert refused 42501, editor insert allowed (rolled back).
--
-- What this adds: ONE new table, public.scoring_cutoffs. It holds the "Yellow up to" column of the monthly
-- workbook's Settings tab, one row per (metric, year, month). The value is stored exactly as the workbook
-- shows it (percent metrics in points, TPPH as a number, Ops Supplies as percent over target dollars);
-- src/engine/scoring-rulebook.js converts to the app's units when it reads. A NULL yellow_up_to means the
-- workbook cell is blank: that metric then has NO yellow band (green or red only).
--
-- Nothing existing is altered. The app works before and after: until this table exists, loadScoringCutoffs
-- returns nothing and every cutoff reads as "not uploaded" (the rulebook's own starting bands, or no yellow).
--
-- Writes sit behind the same official-targets gate as the target tables: only a user holding an active
-- 'official-targets' panel_owner_grants row (can_edit_official_targets()) may insert/update/delete.
-- RESTRICTIVE policies AND with the permissive tenant policy, so reads for every tenant user are unchanged.
-- Service-role writers bypass RLS.

create table if not exists public.scoring_cutoffs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  metric        text not null,                    -- rulebook metric id (e.g. 'labor', 'tpph') or 'label:<slug>' when unmapped
  year          integer not null check (year between 2000 and 2100),
  month         integer not null check (month between 1 and 12),
  yellow_up_to  double precision,                 -- NULL = blank cell = no yellow
  source_label  text,                             -- the Settings-tab row label as uploaded
  source        text not null default 'upload',
  updated_at    timestamptz default now(),
  updated_by    uuid references public.profiles(id),
  unique (tenant_id, metric, year, month)
);

alter table public.scoring_cutoffs enable row level security;

drop policy if exists scoring_cutoffs_tenant on public.scoring_cutoffs;
create policy scoring_cutoffs_tenant on public.scoring_cutoffs
  for all to authenticated
  using (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid)
  with check (tenant_id = '00000000-0000-0000-0000-000000000001'::uuid);

-- Same function the target tables use (schema-targets-editor-rls-2026-12-16.sql); re-stated so this file
-- stands alone. Idempotent.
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

drop policy if exists scoring_cutoffs_editor_insert on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_insert on public.scoring_cutoffs
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists scoring_cutoffs_editor_update on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_update on public.scoring_cutoffs
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists scoring_cutoffs_editor_delete on public.scoring_cutoffs;
create policy scoring_cutoffs_editor_delete on public.scoring_cutoffs
  as restrictive for delete to public using (public.can_edit_official_targets());

create index if not exists scoring_cutoffs_period_idx on public.scoring_cutoffs (year, month);

comment on table public.scoring_cutoffs is
  'Settings-tab "Yellow up to" cutoffs from the monthly workbook, one row per metric and month. NULL = blank = no yellow. Read by src/engine/scoring-rulebook.js. Card req-1797474900005.';
