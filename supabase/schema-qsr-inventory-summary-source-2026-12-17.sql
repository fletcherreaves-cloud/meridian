-- qsr_inventory_summary.source -- tells a retired-pull row from a manual-upload row.
-- Additive and idempotent. Same shape as qsr_onhand/qsr_variance_stat's `source` column
-- (default 'auto'): every row already in the table was written by the retired QSRSoft pull, so the
-- default makes them read 'auto' with no table rewrite; the manual writers (in-app upload and the
-- email-parse 'inventory' handler) tag 'manual'. APPLY BEFORE MERGING the code that writes it.
alter table public.qsr_inventory_summary add column if not exists source text default 'auto';
