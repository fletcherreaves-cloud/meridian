-- QSRSoft-side delivery reconciliation data (2026-12-03, owner request -- cross-check Uber
-- Eats/DoorDash's own reported numbers against what QSRSoft, the actual POS, independently
-- recorded). See memory/plan-delivery-platform-reconciliation-2026-12-03.md, Phase 6.
--
-- Two real QSRSoft export types confirmed from owner-supplied samples (2026-12-03):
--   1. Tax Details (monthly, per store) -- Eat In/TakeOut/Mobile tax + a per-delivery-platform
--      split, each platform further split into a plain ('3PO') column and a separate "1-AD"
--      (GMA Delivery/Uber Direct -- an order placed through the MERCHANT's own channel but
--      delivered via that platform's courier network) column. MEASURED: the plain
--      "Delivery UberEats Tax" column reconciles closely against both Uber's own order-level
--      tax total AND the Transactions export below for the one store/month checked (an earlier
--      draft of this comment mis-transposed two adjacent columns and wrongly called this
--      column unreliable -- corrected 2026-12-03, see memory/plan-delivery-platform-
--      reconciliation-2026-12-03.md Phase 6). Monthly grain only, so stored for reference but
--      not read by the day-level engine check -- Transactions already gives the same number at
--      finer grain. The "1-AD" columns are NOT comparable against Uber's own export at all
--      (that export never covers 1-AD orders in the first place -- see Transactions below).
--   2. Transactions (monthly, per store, one row per raw POS transaction) -- explicitly tagged
--      by Vendor (DoorDash/UberEats/GrubHub, each split into a plain '3PO' variant and a
--      '<VENDOR>-1AD' / 'GMA Delivery' channel variant) and Channel. MEASURED to reconcile
--      closely against Uber's own order-level tax total for the one store/month checked (within
--      a few percent) -- this is the real day-level cross-check source. Aggregated to (loc,
--      date, vendor, channel) daily totals at parse time, not stored as 36k+ raw rows/month/
--      store -- no per-register/per-manager-name analytic need exists anywhere in this app, and
--      the daily aggregate is exactly the grain the reconciliation engine (src/engine/delivery-
--      reconciliation.js) needs to match against uber_eats_order_detail's own per-day totals.
--
-- No `tenant_id` / no auto-pull counterpart (manual upload only, same precedent as
-- qsr_pmix_manual/uber_eats_payout_summary) -- public read/write RLS, same policy shape every
-- other recent manual-upload table already carries.

create table if not exists public.qsr_tax_details_monthly (
  loc                          text    not null,
  month                        date    not null,
  eat_in_tax_amt               numeric,
  takeout_tax_amt              numeric,
  fee_1_amount                 numeric,
  fee_2_amount                 numeric,
  deposit_amt                  numeric,
  mobile_eat_in_tax_total      numeric,
  mobile_takeout_tax_total     numeric,
  delivery_tax_total           numeric,
  delivery_doordash_tax        numeric,
  delivery_doordash_1ad_tax    numeric,
  delivery_ubereats_tax        numeric,
  delivery_ubereats_1ad_tax    numeric,
  delivery_grubhub_tax         numeric,
  delivery_grubhub_1ad_tax     numeric,
  updated_at                   timestamptz default now(),
  primary key (loc, month)
);
alter table public.qsr_tax_details_monthly enable row level security;
drop policy if exists "qsr_tax_details_monthly: public read" on public.qsr_tax_details_monthly;
create policy "qsr_tax_details_monthly: public read" on public.qsr_tax_details_monthly for select using (true);
drop policy if exists "qsr_tax_details_monthly: public write" on public.qsr_tax_details_monthly;
create policy "qsr_tax_details_monthly: public write" on public.qsr_tax_details_monthly for all using (true);

create table if not exists public.qsr_delivery_transactions_daily (
  loc                 text    not null,
  date                date    not null,
  vendor              text    not null,
  channel             text    not null,
  net_delivery_sales  numeric,
  amount              numeric,
  tax                 numeric,
  delivery_fee        numeric,
  txn_count           integer,
  updated_at          timestamptz default now(),
  primary key (loc, date, vendor, channel)
);
alter table public.qsr_delivery_transactions_daily enable row level security;
drop policy if exists "qsr_delivery_transactions_daily: public read" on public.qsr_delivery_transactions_daily;
create policy "qsr_delivery_transactions_daily: public read" on public.qsr_delivery_transactions_daily for select using (true);
drop policy if exists "qsr_delivery_transactions_daily: public write" on public.qsr_delivery_transactions_daily;
create policy "qsr_delivery_transactions_daily: public write" on public.qsr_delivery_transactions_daily for all using (true);
create index if not exists qsr_delivery_transactions_daily_date_idx on public.qsr_delivery_transactions_daily (date, loc);
