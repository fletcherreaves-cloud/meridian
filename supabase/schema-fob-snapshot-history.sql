-- FOB snapshot history (2026-12-17). Run once in the Supabase SQL editor. Additive and idempotent: no column is dropped or retyped,
-- every existing reader keeps working, and the app saves fine both before and after this runs (saveFobRows retries without the new
-- columns if they are missing).
--
-- fob_rows already keeps one row per store per upload day (key loc,date). This adds what a "which report matches this window" search needs:
--   as_of_date   the date the snapshot's numbers run THROUGH. The Operations Report FOB sheet is month-to-date through the day BEFORE it was
--                generated, whatever end date was picked, so this is not the report's end date.
--   report_from / report_to   the date range picked on the report itself (kept for audit; the FOB sheet ignores it).
--   source       'manual' (Data Manager upload) today; the emailed Operations Report does not write fob_rows.
--   uploaded_at  when the FOB save ran. updated_at cannot serve: the Purchase Ledger pipeline upserts into the same rows and bumps it.
alter table public.fob_rows add column if not exists as_of_date   date;
alter table public.fob_rows add column if not exists report_from  date;
alter table public.fob_rows add column if not exists report_to    date;
alter table public.fob_rows add column if not exists source       text;
alter table public.fob_rows add column if not exists uploaded_at  timestamptz;

create index if not exists fob_rows_loc_asof_idx on public.fob_rows (loc, as_of_date);

-- Backfill only rows that carry FOB data. Purchase-Ledger-only rows (every FOB field NULL, just ops_supplies) are not snapshots and stay NULL.
-- as_of rule is the same one the app uses (src/engine/fob-snapshots.js fobAsOf): 1st-stamped legacy monthly row = that month's end (or the day before its upload if it was saved mid-month);
-- last-day-stamped = itself; any other date = upload-day snapshot = date - 1.
update public.fob_rows set
  as_of_date = case
    -- legacy 1st-stamped row = the closed month, unless it was saved while that month was still open (2026-11-01 rows were uploaded Nov 17)
    when extract(day from date) = 1 and updated_at::date >= date and updated_at::date < (date_trunc('month', date) + interval '1 month - 1 day')::date then updated_at::date - 1
    when extract(day from date) = 1 then (date_trunc('month', date) + interval '1 month - 1 day')::date
    when date = (date_trunc('month', date) + interval '1 month - 1 day')::date then date
    else date - 1
  end,
  source = coalesce(source, 'manual'),
  uploaded_at = coalesce(uploaded_at, case when updated_at::date = date then updated_at end)
where as_of_date is null
  and (coalesce(sales, 0) > 0 or coalesce(base_food_pct, 0) <> 0 or coalesce(fob_pct, 0) <> 0 or coalesce(pl_food_pct, 0) <> 0);

-- Verify (expect 0 FOB-data rows with a NULL as_of_date):
-- select count(*) from public.fob_rows where as_of_date is null and coalesce(sales,0) > 0;
