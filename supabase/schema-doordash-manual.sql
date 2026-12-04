-- DoorDash manual-upload reconciliation tables (2026-12-04, owner request -- the DoorDash
-- sibling to supabase/schema-uber-eats-manual.sql, now that a real DoorDash "FINANCIAL" export
-- exists -- memory/plan-delivery-platform-reconciliation-2026-12-03.md's own "Next step" line).
--
-- Real export measured directly (owner-supplied, November 2026, 4 CSVs, 25 real stores):
--   1. FINANCIAL_SIMPLIFIED_TRANSACTIONS -- 32,121 rows, one per real transaction.
--   2. FINANCIAL_DETAILED_TRANSACTIONS   -- 32,121 rows, the SAME transactions, more columns.
--   3. FINANCIAL_ERROR_CHARGES_AND_ADJUSTMENTS -- 1,155 rows, itemized reason text.
--   4. FINANCIAL_PAYOUT_SUMMARY          -- 238 rows, per (store, payout date, channel).
--
-- Measured (not assumed) before deciding what to build: Simplified's "DoorDash transaction ID"
-- set is IDENTICAL to Detailed's (32,120 unique ids, zero ids on either side the other lacks),
-- and Detailed carries every column Simplified does plus the ones that actually matter for tax
-- verification (`Subtotal for tax`, `Subtotal tax remitted by DoorDash to tax authorities`,
-- `Tax sourcing method`, `Delivery state code`/`city`/`zip`) that Simplified doesn't have at
-- all. Error Charges is likewise a byte-identical subset: all 1,154 of its (non-header) rows
-- matched a Detailed row with Transaction type IN ('Error Charge','Adjustment') on the SAME
-- DoorDash transaction ID with the SAME Description text, zero mismatches. So only ONE
-- per-transaction table is built (from Detailed) -- Simplified and Error Charges are
-- content-sniffed (src/parsers/index.js) and accepted as a no-op upload with a console note,
-- same "non-event" precedent as the Uber Eats Phase 5 duplicate-export finding, rather than
-- forcing two more tables that would carry zero data the Detailed table doesn't already have.
--
-- ⚠️ Real finding that corrects this project's own stated premise for building this table:
-- `Tax sourcing method` is 'N/A' for every single real Order transaction (30,966/30,966) in
-- this export -- the only non-'N/A' value, 'ORIGIN', appears on exactly 71 rows, and every one
-- of them is a $0-financial 'Adjustment'-type housekeeping row (Misc/C&R rebate), never a real
-- taxed order. `Delivery state code`/`Delivery city`/`Delivery zip` are 'N/A' on LITERALLY ALL
-- 32,120 data rows, with zero exceptions. So this real export does NOT let Meridian compute a
-- real destination-sourcing comparison the way the task brief hoped -- the columns are captured
-- below for forward-compatibility (a future DoorDash export, or a different merchant/period,
-- may populate them), but no engine logic in src/engine/delivery-reconciliation.js currently
-- depends on them being populated. See that file's own header comment for the full measurement.

create table if not exists public.doordash_transactions (
  doordash_transaction_id          text    primary key,
  loc                               text    not null, -- Merchant store ID -- confirmed to match store_tax_rates.loc directly (no zero-padding), by joining live store_tax_rates against this export's real Merchant store ID values (20475, 5985, 3708, ...).
  store_id                          text,   -- DoorDash's own internal numeric store id (e.g. 654476) -- NOT the same number as loc/Merchant store ID.
  store_name                        text,
  business_id                       text,
  business_name                    text,
  timestamp_utc_time                timestamptz,
  timestamp_utc_date                date,
  timestamp_local_time              timestamptz, -- naive local datetime, parsed with explicit Y/M/D/h/m/s components (see _ddDateTime) -- same convention as Uber Eats' order_completion_time, not a true timezone-aware value.
  timestamp_local_date              date,        -- this IS the real business/order date for this transaction -- the field this table's `loc`+date-range joins key off of.
  order_received_local_time         timestamptz,
  order_pickup_local_time           timestamptz,
  payout_time                       timestamptz,
  payout_date                       date,
  transaction_type                  text,   -- 'Order' | 'Error Charge' | 'Adjustment' (measured distinct values, 2026-12-04)
  delivery_uuid                     text,
  doordash_order_id                 text,
  merchant_delivery_id              text,
  pos_order_id                      text,
  channel                           text,   -- 'Marketplace' | 'Storefront' | null (measured distinct values)
  description                       text,
  final_order_status                text,   -- 'Delivered' | one of several 'Cancelled ...' reasons (measured distinct values, 2026-12-04)
  currency                           text,
  subtotal                          numeric,
  subtotal_tax_passed_to_merchant   numeric, -- measured $0.00 on every real Order row in this export (30,966/30,966) -- DoorDash is the full facilitator for this merchant/period, no Uber-style nonzero "Split Tax" observed. See checkDoorDashOrderTax's header comment.
  commission                        numeric,
  payment_processing_fee            numeric,
  marketing_fees                    numeric,
  customer_discounts_funded_by_you          numeric,
  customer_discounts_funded_by_doordash     numeric,
  customer_discounts_funded_by_third_party  numeric,
  doordash_marketing_credit         numeric,
  third_party_contribution          numeric,
  error_charges                     numeric,
  adjustments                       numeric,
  net_total                         numeric,
  pre_adjusted_subtotal             numeric,
  pre_adjusted_tax_subtotal         numeric,
  subtotal_for_tax                  numeric, -- the real taxABLE base (post-discount) -- measured to be the correct denominator for the per-order tax-rate check, not plain `subtotal`.
  subtotal_tax_remitted_by_doordash numeric, -- negative (withheld from payout) when DoorDash itself remits -- the DoorDash-equivalent of Uber's marketplace_facilitator_tax.
  tax_sourcing_method               text,   -- see the ⚠️ note above -- 'N/A' for every real order in this export.
  delivery_state_code               text,   -- see the ⚠️ note above -- 'N/A' on every row in this export.
  delivery_city                     text,
  delivery_zip                      text,
  payout_id                         text,   -- shared with doordash_payout_summary.payout_id -- the real join key for deriving a payout period's covered date range (same mechanism as Uber's Payout Reference ID).
  updated_at                        timestamptz default now()
);
alter table public.doordash_transactions enable row level security;
drop policy if exists "doordash_transactions: public read" on public.doordash_transactions;
create policy "doordash_transactions: public read" on public.doordash_transactions for select using (true);
drop policy if exists "doordash_transactions: public write" on public.doordash_transactions;
create policy "doordash_transactions: public write" on public.doordash_transactions for all using (true);
create index if not exists doordash_transactions_date_idx on public.doordash_transactions (timestamp_local_date, loc);
create index if not exists doordash_transactions_payout_idx on public.doordash_transactions (loc, payout_id);

-- Payout summary: per (store, payout date, channel) -- measured directly (2026-12-04) that a
-- (Store ID, Payout ID) group can legitimately hold 2-3 rows (one per Channel: 'Marketplace',
-- 'Storefront', null/misc), never more. `channel` is stored as the literal exported text,
-- INCLUDING the literal string 'NULL' DoorDash itself writes into that cell (not converted to
-- a real SQL null) specifically so this column can sit in a primary key -- Postgres forbids any
-- null in a primary key column, and a generated surrogate key (Uber Eats order_detail's own
-- precedent for "no small composite key is provably unique") isn't needed here since the real
-- grain genuinely is (loc, payout_id, channel), confirmed unique with zero exceptions.
create table if not exists public.doordash_payout_summary (
  loc                               text    not null,
  payout_id                         text    not null,
  channel                           text    not null default 'NULL',
  store_id                          text,
  store_name                        text,
  business_id                       text,
  business_name                    text,
  payout_date                       date,
  currency                           text,
  payout_status                     text,
  subtotal                          numeric,
  subtotal_tax_passed_to_merchant   numeric,
  commission                        numeric,
  payment_processing_fee            numeric,
  marketing_fees                    numeric,
  customer_discounts_funded_by_you          numeric,
  customer_discounts_funded_by_doordash     numeric,
  customer_discounts_funded_by_third_party  numeric,
  doordash_marketing_credit         numeric,
  third_party_contribution          numeric,
  error_charges                     numeric,
  adjustments                       numeric,
  net_total                         numeric,
  subtotal_for_tax                  numeric,
  subtotal_tax_remitted_by_doordash numeric,
  updated_at                        timestamptz default now(),
  primary key (loc, payout_id, channel)
);
alter table public.doordash_payout_summary enable row level security;
drop policy if exists "doordash_payout_summary: public read" on public.doordash_payout_summary;
create policy "doordash_payout_summary: public read" on public.doordash_payout_summary for select using (true);
drop policy if exists "doordash_payout_summary: public write" on public.doordash_payout_summary;
create policy "doordash_payout_summary: public write" on public.doordash_payout_summary for all using (true);
create index if not exists doordash_payout_summary_date_idx on public.doordash_payout_summary (payout_date, loc);
