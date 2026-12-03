-- Per-store sales-tax reference data (owner request, 2026-12-03) -- owner's own tax-rate
-- research, added as new columns to the Organization Structure workbook's "Locations" sheet
-- (State_Tax_Rate/County_Local_Rate/Municipal_Rate/Combined_Sales_Tax_Rate/RFM Tax Rate/
-- Tax Match?/Has DoorDash/Has Uber Eats/Has Grub Hub). Feeds the DoorDash/Uber Eats tax-
-- reconciliation work (memory/plan-delivery-platform-reconciliation-2026-12-03.md) -- the
-- expected per-store combined sales tax rate to compare against each real marketplace order's
-- own (tax_on_sales / sales_excl_tax). One row per store, re-upserted whenever the Organization
-- Structure workbook is re-uploaded (owner's own source of truth, not derived from any pull).

create table if not exists public.store_tax_rates (
  loc                    text    primary key,
  state_tax_rate         numeric,
  county_local_rate      numeric,
  municipal_rate         numeric,
  state_local_breakdown  text,
  combined_sales_tax_rate numeric,
  rfm_tax_rate           numeric,
  tax_match              boolean,
  has_doordash           boolean,
  has_uber_eats          boolean,
  has_grub_hub           boolean,
  updated_at             timestamptz default now()
);
alter table public.store_tax_rates enable row level security;
drop policy if exists "store_tax_rates: public read" on public.store_tax_rates;
create policy "store_tax_rates: public read" on public.store_tax_rates for select using (true);
drop policy if exists "store_tax_rates: public write" on public.store_tax_rates;
create policy "store_tax_rates: public write" on public.store_tax_rates for all using (true);
