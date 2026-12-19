-- Register Audit flag summary (2026-12-18, startup audit follow-up: "keep flags on Home").
-- Home's "Manual Pull Needed" tile derives its Security Events flags from register-audit.js's computeTargetAwareRegisterFlags over the
-- trailing 42 days of audit_rows.  Fetching those rows to the client is ~15 paged requests; this function does the SAME math in the database and
-- returns ONLY the employees that carry a flag (one row each, no names), so Home needs one request and a few KB.
--
-- Mirrors, line for line, src/utils/register-audit.js targetAwareFlagsForEmployee:
--   * rows are per (loc, emp, date) day totals (sales/cashOS/T-Reds/overring/refund summed; cashOS stays NULL when no row has a reading);
--   * window = [max(date) - p_window_days, max(date)] over the rows the CALLER can see, days with sales > 0;
--   * per metric with a non-null target: deviation = |pct - target| (signed, cash O/S) or max(0, pct - target); a day counts once deviation >= p_floor;
--     egregious day when deviation >= max(p_egregious_multiple*|target|, p_egregious_multiple*p_floor); repetitive when over_days >= p_rep_min_days
--     and over_days / eligible_days >= p_rep_share; risk = least(100, 25 per egregious metric + 15 per repetitive metric).
-- The decision constants are PARAMETERS so the client's JS constants stay the single source of truth; targets (per-loc, override-aware) are passed in.
-- SECURITY INVOKER: the caller's RLS on audit_rows (tenant + my_locs) applies exactly as it does to a direct select.  Read-only.
-- Idempotent.  Verified through real RLS with a GM and an owner JWT (memory/finding-startup-defer-audit-people-2026-12-18.md).
create or replace function public.register_audit_flag_summary(
  p_targets jsonb,
  p_window_days int default 42,
  p_floor float8 default 0.005,
  p_egregious_multiple float8 default 3,
  p_rep_min_days int default 3,
  p_rep_share float8 default 0.5
) returns table(loc text, risk int, flags jsonb)
language sql stable security invoker set search_path = public
as $$
  with mx as (select max(date) as d from public.audit_rows),
  days as (
    select regexp_replace(a.loc, '^0+', '') as loc, a.emp, a.date as dk,
           sum(coalesce(a.drawer_sales, 0))::float8 as sales,
           sum(a.cash_os_dollar)::float8 as cashos,
           sum(coalesce(a.t_red_b_dollar, 0))::float8 as tredb,
           sum(coalesce(a.t_red_a_dollar, 0))::float8 as treda,
           sum(coalesce(a.pos_over_amt, 0))::float8 as posover,
           sum(coalesce(a.refund_cash, 0) + coalesce(a.refund_cashless, 0))::float8 as refund
    from public.audit_rows a, mx
    where a.date >= mx.d - p_window_days
      and p_targets ? regexp_replace(a.loc, '^0+', '')
    group by 1, 2, 3
    having sum(coalesce(a.drawer_sales, 0)) > 0
  ),
  m as (
    select d.loc, d.emp, d.sales, x.metric, x.val, x.signed,
           (p_targets -> d.loc ->> x.target_field)::float8 as t
    from days d
    cross join lateral (values
      ('cashOS',  d.cashos,  true,  'tCashOSPct'),
      ('tRedB',   d.tredb,   false, 'tRedBPct'),
      ('tRedA',   d.treda,   false, 'tRedAPct'),
      ('posOver', d.posover, false, 'tPosOverPct'),
      ('refund',  d.refund,  false, 'tRefundPct')
    ) as x(metric, val, signed, target_field)
    where x.val is not null
  ),
  dev as (
    select loc, emp, metric, t,
           case when signed then abs(val / sales - t) else greatest(0::float8, val / sales - t) end as deviation
    from m where t is not null
  ),
  agg as (
    select loc, emp, metric,
           count(*) as n_days,
           count(*) filter (where deviation >= p_floor) as over_days,
           count(*) filter (where deviation >= p_floor and deviation >= greatest(p_egregious_multiple * abs(t), p_egregious_multiple * p_floor)) as egr_days
    from dev group by loc, emp, metric
  ),
  fl as (
    select loc, emp, metric, 'egregious'::text as kind, 25 as pts from agg where egr_days > 0
    union all
    select loc, emp, metric, 'repetitive'::text, 15 from agg where over_days >= p_rep_min_days and over_days::float8 / n_days >= p_rep_share
  )
  select loc, least(100, sum(pts))::int as risk, jsonb_agg(jsonb_build_object('m', metric, 'k', kind) order by metric, kind) as flags
  from fl group by loc, emp
$$;

revoke all on function public.register_audit_flag_summary(jsonb, int, float8, float8, int, float8) from public, anon;
grant execute on function public.register_audit_flag_summary(jsonb, int, float8, float8, int, float8) to authenticated;
