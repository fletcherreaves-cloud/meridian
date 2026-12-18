-- Month-end inventory detail, manual-export tables (card req-1797520000001, 2026-12-17).
-- The retired QSRSoft login pulls fed qsr_transfers / qsr_waste / qsr_raw_item_detail; all three froze
-- at 2026-11-14. The owner's own manual exports of the same QSRSoft screens now land in three PARALLEL
-- tables (the frozen ones are never touched), and the loaders in src/lib/supabase.js read both:
--
--   qsr_transfers_manual        one row per transfer LINE (the export has no transfer id; lines of one
--                               transfer share entered_at+dir+counterparty -- the loader groups on that)
--   qsr_waste_period_manual     one row per (item, unit cost) PER REPORT PERIOD. The waste exports are
--                               PERIOD TOTALS with no per-row dates, so they cannot live in the event-level
--                               qsr_waste (one row per entry, with a day, a time and a manager)
--   qsr_raw_item_detail_manual  one row per (loc, period, wrin) with the same `history` jsonb shape as
--                               qsr_raw_item_detail; the loader unions the two with mergeRawItemHistory
--
-- loc is the 7-char zero-padded NSN like every qsr_* table. tenant_id is stamped by set_tenant_id();
-- RLS = tenant policies + a RESTRICTIVE per-loc policy (CLAUDE.md data-access rule, 2026-12-16), copied from
-- qsr_raw_item_info. Idempotent.

create table if not exists public.qsr_transfers_manual (
  loc           text      not null,
  entered_at    timestamp not null,            -- store-local wall clock, as exported (no tz)
  dir           text      not null,            -- 'In' | 'Out'
  counterparty  text      not null,            -- other store number
  wrin          text      not null,
  line_seq      int       not null default 1,  -- disambiguates a repeated identical line inside one file
  approved_at   timestamp,
  busn_dt       date,                          -- 4am business day of entered_at (businessDate())
  period        text,                          -- 'YYYY-MM' of busn_dt
  manager       text,
  approval_type text,
  cls           text,
  descr         text,
  cases         numeric,
  inners        numeric,
  loose         numeric,
  units         numeric,                       -- the export's Total column
  line_amt      numeric,                       -- the export's Cost column
  period_start  date,                          -- coverage of the report this row came from
  period_end    date,
  source_file   text,
  tenant_id     uuid,
  updated_at    timestamptz default now(),
  primary key (loc, entered_at, dir, counterparty, wrin, line_seq)
);
create index if not exists qsr_transfers_manual_period_idx on public.qsr_transfers_manual (period, loc);

create table if not exists public.qsr_waste_period_manual (
  loc           text    not null,
  wtype         text    not null,              -- 'raw' (Raw Waste & Promo Detail) | 'completed' (Completed Waste Detail)
  period_start  date    not null,
  period_end    date    not null,
  item_key      text    not null,              -- WRIN (raw) or Menu Item Number (completed)
  unit_cost     numeric not null,
  descr         text,
  waste_units   numeric,
  waste_cost    numeric,
  promo_units   numeric,
  promo_cost    numeric,
  source_file   text,
  tenant_id     uuid,
  updated_at    timestamptz default now(),
  primary key (loc, wtype, period_start, period_end, item_key, unit_cost)
);
create index if not exists qsr_waste_period_manual_loc_idx on public.qsr_waste_period_manual (loc, period_end);

create table if not exists public.qsr_raw_item_detail_manual (
  loc         text    not null,
  period      text    not null,
  wrin        text    not null,
  descr       text,
  item_class  text,
  history     jsonb   not null default '[]'::jsonb,
  source_file text,
  tenant_id   uuid,
  updated_at  timestamptz default now(),
  primary key (loc, period, wrin)
);
create index if not exists qsr_raw_item_detail_manual_period_idx on public.qsr_raw_item_detail_manual (period, loc);

do $$
declare t text;
begin
  foreach t in array array['qsr_transfers_manual','qsr_waste_period_manual','qsr_raw_item_detail_manual'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists set_tenant_id_trg on public.%I', t);
    execute format('create trigger set_tenant_id_trg before insert on public.%I for each row execute function public.set_tenant_id()', t);
    execute format('drop policy if exists %I on public.%I', t || ': tenant select', t);
    execute format('drop policy if exists %I on public.%I', t || ': tenant insert', t);
    execute format('drop policy if exists %I on public.%I', t || ': tenant update', t);
    execute format('drop policy if exists %I on public.%I', t || ': tenant delete', t);
    execute format('create policy %I on public.%I for select using (tenant_id = public.current_tenant_id())', t || ': tenant select', t);
    execute format('create policy %I on public.%I for insert with check (tenant_id = public.current_tenant_id())', t || ': tenant insert', t);
    execute format('create policy %I on public.%I for update using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', t || ': tenant update', t);
    execute format('create policy %I on public.%I for delete using (tenant_id = public.current_tenant_id())', t || ': tenant delete', t);
    execute format('drop policy if exists %I on public.%I', t || '_loc_scope', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated '
      'using ( (select public.my_locs()) is null or ltrim(loc, ''0'') in (select unnest((select public.my_locs()))) ) '
      'with check ( (select public.my_locs()) is null or ltrim(loc, ''0'') in (select unnest((select public.my_locs()))) )',
      t || '_loc_scope', t);
  end loop;
end $$;
