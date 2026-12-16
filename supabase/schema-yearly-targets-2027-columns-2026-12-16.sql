-- Yearly targets, 2027 workbook (owner cards req-1797474900001 + req-1797474900007, 2026-12-16).
-- New, nullable columns only; nothing existing is changed or dropped. Each is its OWN field: a yearly
-- bonus / per-peak / total-day value is never written into a monthly field or into an existing yearly
-- column (oepe_pace, r2p_pace, labor_pct, fob_target_pct keep meaning "3 peaks combined" / "yearly").
-- saveYearlyTargets in src/lib/supabase.js tolerates these not existing yet (drops the column PostgREST
-- names and retries), so running this is what makes the values persist.
--   *_pk1/2/3   per-peak targets: 7am-9am, 11am-2pm, 5pm-7pm
--   *_day       total-day targets
--   bonus_*     bonus labor %, bonus FOB %, bonus OEPE w/o Park open-11pm (seconds)
--   year_*      yearly product sales ($) and guest count (kept apart from monthly sales_proj)
alter table public.yearly_targets add column if not exists oepe_pk1 double precision;
alter table public.yearly_targets add column if not exists oepe_pk2 double precision;
alter table public.yearly_targets add column if not exists oepe_pk3 double precision;
alter table public.yearly_targets add column if not exists r2p_pk1 double precision;
alter table public.yearly_targets add column if not exists r2p_pk2 double precision;
alter table public.yearly_targets add column if not exists r2p_pk3 double precision;
alter table public.yearly_targets add column if not exists kvs_pk1 double precision;
alter table public.yearly_targets add column if not exists kvs_pk2 double precision;
alter table public.yearly_targets add column if not exists kvs_pk3 double precision;
alter table public.yearly_targets add column if not exists kvs_usage_pk1 double precision;
alter table public.yearly_targets add column if not exists kvs_usage_pk2 double precision;
alter table public.yearly_targets add column if not exists kvs_usage_pk3 double precision;
alter table public.yearly_targets add column if not exists park_pk1 double precision;
alter table public.yearly_targets add column if not exists park_pk2 double precision;
alter table public.yearly_targets add column if not exists park_pk3 double precision;
alter table public.yearly_targets add column if not exists oepe_day double precision;
alter table public.yearly_targets add column if not exists park_day double precision;
alter table public.yearly_targets add column if not exists kvs_day double precision;
alter table public.yearly_targets add column if not exists kvs_usage_day double precision;
alter table public.yearly_targets add column if not exists r2p_day double precision;
alter table public.yearly_targets add column if not exists bonus_labor_pct double precision;
alter table public.yearly_targets add column if not exists bonus_fob_pct double precision;
alter table public.yearly_targets add column if not exists bonus_oepe_open_11pm double precision;
alter table public.yearly_targets add column if not exists crew_trainer_target double precision;
alter table public.yearly_targets add column if not exists year_sales_target double precision;
alter table public.yearly_targets add column if not exists year_guest_count_target double precision;
