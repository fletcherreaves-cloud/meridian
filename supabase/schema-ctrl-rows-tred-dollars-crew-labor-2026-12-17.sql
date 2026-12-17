-- QSRSoft re-wire follow-up (2026-12-17, owner decision). The Operations Report Controls sheet carries "T-Red Before Amt",
-- "T-Red After Amt" and "Punched Labor $" (crew labor dollars); parseCtrlData never read them, so qsr_cash_sheet's T-Red $ and
-- qsr_labor_summary's crew_labor_dollars (both frozen 2026-11-17) had no replacement. Additive, nullable, no default: a day
-- parsed from an older sheet without the column stays NULL (never a fake 0). RLS and the tenant trigger are unchanged.
alter table public.ctrl_rows add column if not exists t_red_a_amt numeric;
alter table public.ctrl_rows add column if not exists t_red_b_amt numeric;
alter table public.ctrl_rows add column if not exists crew_labor_dollars numeric;

-- 2026-12-17 (same follow-up): which report a row's values came from. The newest Operations Report must win, because later
-- uploads carry punch corrections; the email handler and client save skip an incoming row whose report date is OLDER than the
-- stored one (same date overwrites). NULL = written before this column existed, so any incoming report may replace it.
alter table public.ctrl_rows add column if not exists report_asof_date date;

-- Same newest-report-wins stamp on the other two tables the ops_report handler writes (ops_rows = Service sheet, ops_sales_daily = Sales sheet).
alter table public.ops_rows add column if not exists report_asof_date date;
alter table public.ops_sales_daily add column if not exists report_asof_date date;
