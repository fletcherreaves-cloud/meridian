-- Provenance for the two tables the owner's manual exports now also feed (card req-1797520000011).
-- Reported Product Outage -> qsr_product_outage; RFM Price Comparison -> qsr_menu_price_comparison. Same shape and key as the retired
-- login pulls wrote, so the loaders and the Pricing Engine read them unchanged; `source` only says where a row came from.
-- Existing rows default to 'auto'. Idempotent; a nullable column with a constant default is a metadata-only change on current Postgres.
alter table public.qsr_product_outage          add column if not exists source text default 'auto';
alter table public.qsr_menu_price_comparison   add column if not exists source text default 'auto';
