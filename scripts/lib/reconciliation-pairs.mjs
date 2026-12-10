// scripts/lib/reconciliation-pairs.mjs — WHICH stream pairs scripts/stream-reconciliation.mjs
// reconciles, and the exact column mapping for each. Kept separate from
// scripts/lib/stream-reconciliation.mjs (the pure match-rate/baseline-diff math) so the math
// stays schema-agnostic and directly unit-testable, while this file is the "wiring" most
// likely to need updating as the underlying tables change.
//
// Scope (explicitly bounded, per the owner's own ask — NOT every stream pair in the app):
//   1. The three emailed-vs-API trios memory/audit-emailed-stream-redundancy-2026-08-27.md
//      (dispatch #165) already measured by hand once: daily_glimpse_daily/cash_sheet_daily/
//      sales_ledger_daily vs their nearest qsrsoft-ops-pull.mjs API sibling.
//   2. The LifeLenz-vs-QSRSoft-DAR sales comparison CLAUDE.md's LifeLenz section and
//      memory/finding-lifelenz-dar-schema-2026-11-17.md (Phase 3) describe as a one-time,
//      manually-run measurement (-0.04% aggregate, 28 stores, 1 day).
// Deliberately NOT covered this pass (named here so a future pass doesn't have to rediscover
// the boundary): qsr_service_stats' oepe/kvst/park derived ratios (these are computed client-
// side from several raw columns in supabase.js's loadOpsServiceStats, not stored as flat
// fields — reconciling them would mean re-implementing that derive here too, a second place
// for that formula to drift from the real one; the 08-27 audit itself never measured these
// per-field either, only cited a pre-existing r=0.9958 comment), the Labor Analysis/Exceptions
// email tables (shipped 2026-11-16, no audited API sibling yet), and the On-Hand/Variance/
// Inventory Summary paused streams (no emailed counterpart exists for these at all, so there
// is nothing to reconcile them AGAINST, only a single source — not a reconciliation case).
//
// ⚠️ Compliance-pause context (read before trusting a "drift" on these pairs' API side):
// `scripts/lib/scheduled-pull-registry.mjs`'s opsCash/opsSalesMix/dar entries, and
// src/engine/stream-freshness.js's matching STREAMS entries, are all `paused:true`
// (QSRSoft Operator Security Notice compliance pause, 2026-11-16 — see
// memory/finding-qsrsoft-security-notice-2026-11-16.md). Their `schedule:` triggers were
// removed; per that same finding's own Phase-1 note, a store's DAR can still occasionally
// advance via the in-app Manual Pull Triggers (task #168), so "paused" does not guarantee
// "frozen," but it does mean these tables may stop advancing at any point with no warning
// specific to this job. stream-reconciliation.mjs's MIN_OVERLAP_ROWS guard (see that file)
// is what keeps a frozen API table from reading as a false "drift" here — once its rows fall
// out of the lookback window, the pair reports 'insufficient-data', not a collapsing match %.

const num = (v) => (v == null ? null : Number(v));

// ── Shaping helpers — turn a raw Supabase row into the plain {loc,date,...fields} shape
// stream-reconciliation.mjs's joinByLocDate/fieldMatchRate expect. `metrics` JSONB tables
// (qsr_cash_sheet, qsr_sales_mix) need their relevant keys pulled out of that nested object;
// confirmed via scripts/qsrsoft-ops-pull.mjs's ENDPOINTS/mapCols (snake_cased camelCase field
// names stored under `metrics`), not assumed from the flat-column shape src/lib/supabase.js's
// loaders present after their own `...r.metrics` spread. ─────────────────────────────────────

export function shapeGlimpse(r) {
  return { loc: r.loc, date: r.date, promoAmt: num(r.promo_amt), posOverAmt: num(r.pos_over_amt), cashOS: num(r.cash_os) };
}
export function shapeCashSheetDaily(r) {
  return { loc: r.loc, date: r.date, cashOS: num(r.cash_os), posOverAmt: num(r.pos_over_amt), cashRefAmt: num(r.cash_ref_amt) };
}
export function shapeSalesLedger(r) {
  return {
    loc: r.loc, date: r.date,
    dtSales: num(r.dt_sales), bfSales: num(r.bf_sales), kioskSales: num(r.kiosk_sales),
    mopSales: num(r.mop_sales), delivSales: num(r.deliv_sales), eatInSales: num(r.eat_in_sales),
    allNetSales: num(r.all_net_sales),
  };
}
export function shapeOpsCash(r) {
  const m = r.metrics || {};
  return {
    loc: r.loc, date: r.dt,
    promoAmt: num(m.promo_amt), posOverAmt: num(m.overring_amt), cashOS: num(m.cash_over_or_short),
    cashRefAmt: num(m.cash_refunds_amt),
  };
}
export function shapeOpsSalesMix(r) {
  const m = r.metrics || {};
  return {
    loc: r.loc, date: r.dt,
    dtSales: num(m.net_sales_dthru_amt), bfSales: num(m.net_sales_bfast_amt), kioskSales: num(m.kiosk_amt),
    mopSales: num(m.mobile_amt), delivSales: num(m.delivery_amt), eatInSales: num(m.net_sales_eatin_amt),
    allNetSales: num(m.net_sales_amt),
  };
}
export function shapeLifelenzDarHourly(r) {
  return { loc: r.loc, date: r.dt, netSales: num(r.net_sales) };
}
export function shapeDarRollup(r) {
  return { loc: r.loc, date: r.dt, productSales: num(r.product_sales) };
}

/** lifelenz_dar is hourly (one row per (loc,start_time)); the DAR rollup it's compared against
 * is already daily. Sum netSales per (loc,date) before joining — a straight sum, never an
 * average of an average, per CLAUDE.md's standing rule. */
export function aggregateLifelenzDarDaily(hourlyRows) {
  const byKey = new Map();
  for (const r of hourlyRows) {
    const key = `${r.loc}|${r.date}`;
    const cur = byKey.get(key) || { loc: r.loc, date: r.date, netSales: 0, _has: false };
    if (r.netSales != null) { cur.netSales += r.netSales; cur._has = true; }
    byKey.set(key, cur);
  }
  return [...byKey.values()].map(({ _has, ...rest }) => ({ ...rest, netSales: _has ? rest.netSales : null }));
}

const DOLLAR = { abs: 0.02, pct: 0.001 };
const RATIO = { abs: 5, pct: 0.005 };

export const PAIRS = [
  {
    key: 'glimpseVsOpsCash',
    label: 'Daily Glimpse (emailed) vs Ops Cash Sheet (API)',
    tableA: 'daily_glimpse_daily', selectA: 'loc,date,promo_amt,pos_over_amt,cash_os', dateColA: 'date', shapeA: shapeGlimpse,
    tableB: 'qsr_cash_sheet', selectB: 'loc,dt,metrics', dateColB: 'dt', shapeB: shapeOpsCash,
    grain: 'daily',
    fields: [
      { key: 'promoAmt', label: 'Promo $', aKey: 'promoAmt', bKey: 'promoAmt', tolerance: DOLLAR },
      { key: 'posOverAmt', label: 'POS Over $', aKey: 'posOverAmt', bKey: 'posOverAmt', tolerance: DOLLAR },
      { key: 'cashOS', label: 'Cash Over/Short $', aKey: 'cashOS', bKey: 'cashOS', tolerance: DOLLAR },
    ],
  },
  {
    key: 'cashSheetDailyVsOpsCash',
    label: 'Cash Sheet (emailed) vs Ops Cash Sheet (API)',
    tableA: 'cash_sheet_daily', selectA: 'loc,date,cash_os,pos_over_amt,cash_ref_amt', dateColA: 'date', shapeA: shapeCashSheetDaily,
    tableB: 'qsr_cash_sheet', selectB: 'loc,dt,metrics', dateColB: 'dt', shapeB: shapeOpsCash,
    grain: 'daily',
    fields: [
      { key: 'cashOS', label: 'Cash Over/Short $', aKey: 'cashOS', bKey: 'cashOS', tolerance: DOLLAR },
      { key: 'posOverAmt', label: 'POS Over $', aKey: 'posOverAmt', bKey: 'posOverAmt', tolerance: DOLLAR },
      { key: 'cashRefAmt', label: 'Cash Refunds $', aKey: 'cashRefAmt', bKey: 'cashRefAmt', tolerance: DOLLAR },
    ],
  },
  {
    key: 'salesLedgerVsOpsSalesMix',
    label: 'Sales Ledger (emailed) vs Ops Sales Mix (API)',
    tableA: 'sales_ledger_daily', selectA: 'loc,date,dt_sales,bf_sales,kiosk_sales,mop_sales,deliv_sales,eat_in_sales,all_net_sales', dateColA: 'date', shapeA: shapeSalesLedger,
    tableB: 'qsr_sales_mix', selectB: 'loc,dt,metrics', dateColB: 'dt', shapeB: shapeOpsSalesMix,
    grain: 'daily',
    fields: [
      { key: 'dtSales', label: 'DT Sales $', aKey: 'dtSales', bKey: 'dtSales', tolerance: DOLLAR },
      { key: 'bfSales', label: 'Breakfast Sales $', aKey: 'bfSales', bKey: 'bfSales', tolerance: DOLLAR },
      { key: 'kioskSales', label: 'Kiosk Sales $', aKey: 'kioskSales', bKey: 'kioskSales', tolerance: DOLLAR },
      { key: 'mopSales', label: 'Mobile Order & Pay Sales $', aKey: 'mopSales', bKey: 'mopSales', tolerance: DOLLAR },
      { key: 'delivSales', label: 'Delivery Sales $', aKey: 'delivSales', bKey: 'delivSales', tolerance: DOLLAR },
      { key: 'eatInSales', label: 'Eat-In Sales $', aKey: 'eatInSales', bKey: 'eatInSales', tolerance: DOLLAR },
      { key: 'allNetSales', label: 'All Net Sales $', aKey: 'allNetSales', bKey: 'allNetSales', tolerance: DOLLAR },
    ],
  },
  {
    key: 'lifelenzDarVsQsrDar',
    label: 'LifeLenz DAR (net_sales, summed daily) vs QSRSoft DAR Rollup (product_sales)',
    tableA: 'lifelenz_dar', selectA: 'loc,dt,net_sales', dateColA: 'dt', shapeA: shapeLifelenzDarHourly,
    tableB: 'qsr_daily_activity_rollup', selectB: 'loc,dt,product_sales', dateColB: 'dt', shapeB: shapeDarRollup,
    grain: 'hourly-sum', // tableA is hourly; aggregateLifelenzDarDaily() sums it to daily first
    fields: [
      { key: 'netSalesVsProductSales', label: 'Net Sales (LifeLenz) vs Product Sales (QSRSoft DAR)', aKey: 'netSales', bKey: 'productSales', tolerance: RATIO },
    ],
  },
];
