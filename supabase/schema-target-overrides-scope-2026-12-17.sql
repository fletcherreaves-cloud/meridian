-- Scoped target overrides (card req-1797474900011, 2026-12-17). APPLIED live 2026-12-17 by Mise via the Management API (verified: columns, constraints, policies; bonus and no-period inserts refused with 23514).
--
-- What this changes on public.target_overrides (measured 2026-12-17 with the service role: 0 rows):
--   1. Adds year (int) and month (int 1-12). Every override is tied to one scope (store/patch/state/
--      company) AND one year + month, so an override set for January 2027 has no effect on February
--      2027 or January 2028. Columns are nullable so the ALTER cannot fail on an existing row; the
--      app ignores any row without both (never reads it as "all periods").
--   2. New rows must carry a valid year + month (CHECK ... NOT VALID: enforced on every insert/update,
--      existing rows are not re-validated).
--   3. A bonus field can never be stored: field must not contain 'bonus' (CHECK ... NOT VALID, same
--      mechanics). Bonus targets come only from the yearly file.
--   4. Unique key becomes (tenant, scope_type, scope_id, field, year, month) instead of without the
--      period. The saveTargetOverride upsert uses exactly these columns for onConflict.
--   5. Writes sit behind the official-targets gate: only a user holding an active 'official-targets'
--      panel_owner_grants row (can_edit_official_targets()) may insert/update/delete. RESTRICTIVE
--      policies AND with the existing permissive tenant policy, so reads for every tenant user are
--      unchanged (a GM must still see a patch-wide override that applies to their store). Service-role
--      writers bypass RLS and are unaffected.
-- App code works before and after: before, rows have no year/month so no override applies and saving
-- shows a "database update needed" message; after, scoped overrides work.

alter table public.target_overrides add column if not exists year  integer;
alter table public.target_overrides add column if not exists month integer;

alter table public.target_overrides drop constraint if exists target_overrides_period_valid;
alter table public.target_overrides add constraint target_overrides_period_valid
  check (year is not null and month is not null and year between 2000 and 2100 and month between 1 and 12) not valid;

alter table public.target_overrides drop constraint if exists target_overrides_no_bonus;
alter table public.target_overrides add constraint target_overrides_no_bonus
  check (field !~* 'bonus') not valid;

alter table public.target_overrides drop constraint if exists target_overrides_tenant_id_scope_type_scope_id_field_key;
alter table public.target_overrides drop constraint if exists target_overrides_scope_period_key;
alter table public.target_overrides add constraint target_overrides_scope_period_key
  unique (tenant_id, scope_type, scope_id, field, year, month);

-- Same function the monthly/yearly gate uses (schema-targets-editor-rls-2026-12-16.sql); re-stated so
-- this file stands alone. Idempotent.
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

drop policy if exists target_overrides_editor_insert on public.target_overrides;
create policy target_overrides_editor_insert on public.target_overrides
  as restrictive for insert to public with check (public.can_edit_official_targets());
drop policy if exists target_overrides_editor_update on public.target_overrides;
create policy target_overrides_editor_update on public.target_overrides
  as restrictive for update to public
  using (public.can_edit_official_targets()) with check (public.can_edit_official_targets());
drop policy if exists target_overrides_editor_delete on public.target_overrides;
create policy target_overrides_editor_delete on public.target_overrides
  as restrictive for delete to public using (public.can_edit_official_targets());

create index if not exists target_overrides_period_idx on public.target_overrides (year, month);

comment on column public.target_overrides.year  is 'Year this override applies to (with month). Rows without year+month are ignored by the app.';
comment on column public.target_overrides.month is 'Month 1-12 this override applies to (with year).';
