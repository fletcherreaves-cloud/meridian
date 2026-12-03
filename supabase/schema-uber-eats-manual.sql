-- Uber Eats manual-upload reconciliation tables (2026-12-03, owner request — reconcile
-- DoorDash/Uber Eats marketplace data against POS/QSRSoft readings).
--
-- Neither DoorDash nor Uber Eats has a Claude connector or an approved API/developer
-- relationship yet (owner: "no API access yet, will explore developer access later") — these
-- tables hold the owner's own manual CSV exports from the Uber Eats merchant portal, same
-- "manual upload now, automate later if API access comes through" pattern this app already
-- uses everywhere else (see CLAUDE.md's "Manual sourcing is always temporary" rule).
--
-- Two real export types confirmed from owner-supplied samples (2026-12-03):
--   1. Payout summary — one row per (store, payout period). ~37 columns, financial rollup.
--   2. Order detail   — one row per order (sometimes per order-item-line). ~63 columns.
-- Column names below are snake_case renderings of the real CSV headers, captured directly —
-- not guessed or abbreviated, so a future column addition stays a straight 1:1 mapping.
--
-- No `tenant_id` / no auto-pull counterpart at this grain (same precedent as qsr_pmix_manual/
-- qsr_dar_manual, the most recent manual-upload tables added to this schema) — public
-- read/write RLS, same policy shape every other manual table already carries.

create table if not exists public.uber_eats_payout_summary (
  loc                              text    not null,
  store_name                       text,
  store_uuid                       text,
  order_count                      numeric,
  count_of_misc_payment            numeric,
  currency_code                    text,
  sales_excl_tax                   numeric,
  tax_on_sales                     numeric,
  sales_incl_tax                   numeric,
  chargeback_amount                numeric,
  tax_on_chargeback_amount         numeric,
  chargeback_amount_incl_tax       numeric,
  price_adjustments_excl_tax       numeric,
  tax_on_price_adjustments         numeric,
  price_adjustments_incl_tax       numeric,
  offers_on_items_incl_tax         numeric,
  tax_on_offers_on_items           numeric,
  delivery_offer_redemptions_incl_tax numeric,
  tax_on_delivery_offer_redemptions   numeric,
  offer_redemption_fee             numeric,
  marketing_adjustment             numeric,
  bag_fee                          numeric,
  marketplace_fee                  numeric,
  tax_on_marketplace_fee           numeric,
  delivery_network_fee             numeric,
  tax_on_delivery_network_fee      numeric,
  order_processing_fee             numeric,
  total_sales_after_adjustments_incl_tax numeric,
  capital_payments                 numeric,
  container_deposit_fee            numeric,
  other_payments                   numeric,
  marketplace_facilitator_tax_adjustment numeric,
  marketplace_facilitator_tax      numeric,
  backup_withholding_tax           numeric,
  garnishment                      numeric,
  total_payout                     numeric,
  payout_date                      date,
  payout_reference_id              text    not null,
  updated_at                       timestamptz default now(),
  primary key (loc, payout_reference_id)
);
alter table public.uber_eats_payout_summary enable row level security;
drop policy if exists "uber_eats_payout_summary: public read" on public.uber_eats_payout_summary;
create policy "uber_eats_payout_summary: public read" on public.uber_eats_payout_summary for select using (true);
drop policy if exists "uber_eats_payout_summary: public write" on public.uber_eats_payout_summary;
create policy "uber_eats_payout_summary: public write" on public.uber_eats_payout_summary for all using (true);
create index if not exists uber_eats_payout_summary_date_idx on public.uber_eats_payout_summary (payout_date, loc);

-- Order detail: no single column (or small combination) is guaranteed unique across real
-- exports -- Order ID may repeat across multiple item lines for the same order, with item-
-- level fields populated differently per row but the order-level financial columns repeated
-- identically. A generated identity key avoids guessing that grain wrong; the composite
-- unique constraint below makes a re-upload of the SAME file idempotent in the common case
-- (one row per order, no item-level split) without blocking on the rarer multi-line case
-- (a genuine duplicate line there inserts again rather than silently colliding/overwriting --
-- an acceptable tradeoff for an audit-detail table that reconciliation math doesn't key off
-- of; see uber_eats_payout_summary for the table reconciliation actually sums against).
create table if not exists public.uber_eats_order_detail (
  id                                bigint generated always as identity primary key,
  loc                               text    not null,
  store_name                        text,
  store_uuid                        text,
  order_id                          text    not null,
  workflow_id                       text,
  item_name                         text,
  item_priced_by                    text,
  unit_sold_by                      text,
  estimated_average_weight          numeric,
  requested_weight                  numeric,
  final_weight                      numeric,
  requested_count                   numeric,
  final_count                       numeric,
  requested_quantity                numeric,
  final_quantity                    numeric,
  unit_price                        numeric,
  external_id                       text,
  dining_mode                       text,
  payment_mode                      text,
  order_channel                     text,
  order_status                      text,
  order_date                        date,
  order_accept_time                 text,
  order_completion_time             timestamptz,
  customer_uber_membership_status   text,
  currency_code                     text,
  sales_excl_tax                    numeric,
  tax_on_sales                      numeric,
  sales_incl_tax                    numeric,
  chargeback_amount                 numeric,
  tax_on_chargeback_amount          numeric,
  chargeback_amount_incl_tax        numeric,
  price_adjustments_excl_tax        numeric,
  tax_on_price_adjustments          numeric,
  offers_on_items_incl_tax          numeric,
  tax_on_offers_on_items            numeric,
  delivery_offer_redemptions_incl_tax numeric,
  tax_on_delivery_offer_redemptions   numeric,
  offer_redemption_fee              numeric,
  bag_fee                           numeric,
  marketing_adjustment              numeric,
  total_sales_after_adjustments_incl_tax numeric,
  marketplace_fee                   numeric,
  marketplace_fee_pct               numeric,
  tax_on_marketplace_fee            numeric,
  delivery_network_fee              numeric,
  tax_on_delivery_network_fee       numeric,
  order_processing_fee              numeric,
  delivery_fee                      numeric,
  tax_on_delivery_fee               numeric,
  tips                              numeric,
  capital_payments                  numeric,
  container_deposit_fee             numeric,
  other_payments_description        text,
  other_payments                    numeric,
  marketplace_facilitator_tax_adjustment numeric,
  marketplace_facilitator_tax        numeric,
  backup_withholding_tax            numeric,
  garnishment                       numeric,
  total_payout                      numeric,
  payout_date                       date,
  markup_amount                     numeric,
  markup_tax                        numeric,
  retailer_loyalty_id               text,
  payout_reference_id               text,
  updated_at                        timestamptz default now(),
  unique (loc, order_id, item_name, requested_quantity, unit_price)
);
alter table public.uber_eats_order_detail enable row level security;
drop policy if exists "uber_eats_order_detail: public read" on public.uber_eats_order_detail;
create policy "uber_eats_order_detail: public read" on public.uber_eats_order_detail for select using (true);
drop policy if exists "uber_eats_order_detail: public write" on public.uber_eats_order_detail;
create policy "uber_eats_order_detail: public write" on public.uber_eats_order_detail for all using (true);
create index if not exists uber_eats_order_detail_date_idx on public.uber_eats_order_detail (order_date, loc);
create index if not exists uber_eats_order_detail_order_idx on public.uber_eats_order_detail (loc, order_id);
