-- ops_sales_daily -- the Operations Report SALES sheet, one row per (store, business day).
-- (2026-12-15, owner: "lots of great data there to be saved and used"; memory/finding-ops-sales-daily-2026-12-15.md)
--
-- WHY A NEW TABLE (not labor_rows): labor_rows is the manual-fed Labor Analysis stream (id-keyed, report_date,
-- floor-hours/labor %/TPPH legacy fields; 9 readers incl. the Labor panel loaders, classified manual in
-- metric-source's MANUAL_FED_SOURCES). The Sales sheet has no labor fields, arrives by email, and carries the
-- report's own LY columns; folding it into labor_rows would put an auto stream in a manual-classified table and
-- widen every labor_rows reader. Same sibling naming as sales_ledger_daily / ctrl_rows.
--
-- Written by scripts/qsrsoft-email-parse.mjs (service role, the 'ops_report' handler -- same downloaded workbook
-- that already feeds ops_rows/ctrl_rows), by scripts/backfill-ops-sales-daily.mjs, and by the Data Manager manual
-- Operations Report upload (authenticated, tenant-scoped). DAILY rows only -- period-summary exports are refused
-- by the parser, so a period total can never land here as one day.
--
-- Values are the report's own numbers: product_sales = "Product Sales", all_net_sales = "All Net Sales",
-- stw_gc = "STW GC", *_ly = the report's LY columns. NULL = the sheet had no value (never a fabricated 0).
create table if not exists public.ops_sales_daily (
  tenant_id        uuid        not null default '00000000-0000-0000-0000-000000000001',
  loc              text        not null,   -- short form ('3708'), like sales_ledger_daily / ctrl_rows
  date             date        not null,   -- business date
  product_sales    numeric,
  product_sales_ly numeric,
  all_net_sales    numeric,
  all_net_sales_ly numeric,
  stw_gc           numeric,
  stw_gc_ly        numeric,
  avg_check        numeric,
  avg_check_ly     numeric,
  bf_sales numeric, bf_sales_ly numeric, bf_gc numeric, bf_gc_ly numeric,   -- Breakfast
  dt_sales numeric, dt_sales_ly numeric, dt_gc numeric, dt_gc_ly numeric,   -- Drive-thru
  deliv_sales numeric, deliv_sales_ly numeric, deliv_gc numeric, deliv_gc_ly numeric,   -- McDelivery
  eat_in_sales numeric, eat_in_sales_ly numeric, eat_in_gc numeric, eat_in_gc_ly numeric,   -- Eat-in
  kiosk_sales numeric, kiosk_sales_ly numeric, kiosk_gc numeric, kiosk_gc_ly numeric,   -- Kiosk
  in_store_sales numeric, in_store_sales_ly numeric, in_store_gc numeric, in_store_gc_ly numeric,   -- In-store
  fc_sales numeric, fc_sales_ly numeric, fc_gc numeric, fc_gc_ly numeric,   -- Front counter
  mop_sales numeric, mop_sales_ly numeric, mop_gc numeric, mop_gc_ly numeric,   -- Mobile order & pay
  takeout_sales numeric, takeout_sales_ly numeric, takeout_gc numeric, takeout_gc_ly numeric,   -- Takeout
  source           text,                    -- 'ops_report_email' | 'manual_upload' | 'backfill'
  report_asof_date date,                      -- 2026-12-17: date of the report the values came from (newest report wins)
  updated_at       timestamptz not null default now(),
  primary key (tenant_id, loc, date)
);
create index if not exists ops_sales_daily_date_idx on public.ops_sales_daily (date desc);

alter table public.ops_sales_daily enable row level security;
-- One permissive ALL policy scoped to the caller's tenant, like the live siblings (ctrl_rows / ops_rows /
-- sales_ledger_daily): tenant_id = current_tenant_id(), no hardcoded tenant literal in any policy. Reads AND the
-- Data Manager manual upload (written from the signed-in client, like ctrl_rows/fob_rows) go through it. Write scope is
-- deliberately the SAME as ctrl_rows/ops_rows: any authenticated user of the tenant, within their my_locs() scope (the
-- restrictive policy below). Service-role writers (email handler, backfill) bypass RLS and pass tenant_id explicitly.
drop policy if exists "ops_sales_daily: tenant read" on public.ops_sales_daily;
drop policy if exists "ops_sales_daily: tenant write" on public.ops_sales_daily;
drop policy if exists "ops_sales_daily_tenant" on public.ops_sales_daily;
create policy "ops_sales_daily_tenant" on public.ops_sales_daily
  for all to authenticated
  using (tenant_id = public.current_tenant_id())
  with check (tenant_id = public.current_tenant_id());
-- Table privileges, matching the live siblings: anon gets nothing at all, and authenticated cannot TRUNCATE (RLS does not
-- apply to TRUNCATE, so without this any signed-in user could empty the table).
revoke select, insert, update, delete, truncate on public.ops_sales_daily from anon;
revoke truncate on public.ops_sales_daily from authenticated;
-- Store scoping, same restrictive policy every loc-keyed stream carries (schema-rls-phase2-loc.sql).
drop policy if exists "ops_sales_daily: loc scope" on public.ops_sales_daily;
create policy "ops_sales_daily: loc scope" on public.ops_sales_daily
  as restrictive for all to authenticated
  using (
    (select public.my_locs()) is null
    or ltrim(loc, '0') in (select unnest((select public.my_locs())))
  )
  with check (
    (select public.my_locs()) is null
    or ltrim(loc, '0') in (select unnest((select public.my_locs())))
  );
comment on table public.ops_sales_daily is
  'QSRSoft Operations Report SALES sheet, one row per (loc, date): Product Sales / All Net Sales / STW GC with the report''s own LY columns, plus per-channel sales+GC (breakfast, DT, McDelivery, eat-in, kiosk, in-store, front counter, MOP, takeout) and LY. Daily rows only. Written by the ops_report email-parse handler, the backfill script and the Data Manager manual upload.';
