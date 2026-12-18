-- Waste ENTRIES (QSRSoft "Waste", Group By: By Time), manual export -- 2026-12-18, owner-approved ("probably gives us more
-- information, such as dates and who entered"). One row per entry: when, who, type, source, $. This is the event-level waste
-- stream the retired pull fed into qsr_waste; it goes in a PARALLEL table (the frozen qsr_waste and the period-total
-- qsr_waste_period_manual are untouched), alongside qsr_transfers_manual. Same RLS shape as the siblings: tenant policies plus a
-- RESTRICTIVE per-loc policy; loc is the 7-char padded NSN.
--   entered_at   store-local wall clock as exported (no tz)
--   busn_dt      the DAY HEADER the entry sits under = the 4am business day (cross-checked against businessDate() at parse time)
--   wtype        'raw' | 'completed' | 'promo' (Raw Promo)
--   submitted_by the string exactly as exported, employee id included ("Name - e1234567")
--   period_start/period_end   coverage of the file the row came from (replace-window + newest-report-wins)
create table if not exists public.qsr_waste_entries_manual (
  loc           text      not null,
  entered_at    timestamp not null,
  wtype         text      not null,
  submitted_by  text      not null default '',
  source        text      not null default '',      -- BOS | Web | MobileApp
  line_seq      int       not null default 1,       -- disambiguates identical entries in the same minute
  busn_dt       date      not null,
  amount        numeric   not null,
  period_start  date,
  period_end    date,
  source_file   text,
  tenant_id     uuid,
  updated_at    timestamptz default now(),
  primary key (loc, entered_at, wtype, submitted_by, source, line_seq)
);
create index if not exists qsr_waste_entries_manual_busn_idx on public.qsr_waste_entries_manual (loc, busn_dt);

do $$
declare t text := 'qsr_waste_entries_manual';
begin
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
end $$;
