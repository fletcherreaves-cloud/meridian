// @ts-nocheck
// ── Smart Targets panel (Workstream B, P1) ───────────────────────────────────
// A data-proven target per store, from the smart-targets engine. Pilots Sales;
// the METRICS registry is the extension point for labor %, FOB, speed, etc.
// Shows the 5-column comparison: Official (management file) · Smart (this model) ·
// Current (recent run-rate) · vs Official · Confidence, plus excluded-anomaly days.
// FL and OK are anchored SEPARATELY (peers are same-state, like-sized only).
import * as React from 'react';
import { STORE_NAMES, getStoreOrg, DEF_SETTINGS, supervisorGroups, DEFAULT_TARGETS, activeStoreLocs, lazyRoster, isStoreActive } from '../constants.js';
import { computeSmartTarget, robustBaseline, weightedRecencyProjection, weightedRecencyLevel, weightedLevel, windowRate, backtestProjectors, peerAnchor, blend, confidence, median, _isNum, allocateShares, periodTotal } from '../engine/smart-targets.js';
import { forecastModels, InfoIcon } from '../engine/forecast.js';
import { businessDate } from '../engine/swing-feed.js';
import { loadDailySales, loadGlimpse, loadQsrFob, loadFobRows, loadDarOepeRows, loadQsrActSummary, loadSmartTargetAdjustments, saveSmartTargetAdjustment, applyOfficialTargets, loadMonthlyTargets, loadProfileNames } from '../lib/supabase.js';
import { OFFICIAL_TARGETS_REFUSAL } from '../engine/panel-ownership.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { mergedTargetsForLocMonth } from '../engine/review-engine.js';
import { printHtml } from '../utils/print-html.js';
import { GapTargetsSection } from './smart-targets-gap.js';
import { SMART_OFFICIAL, plannedMonth, smartOfficial, smartOfficialComponent, fobMonthlyCurrent, darOepeDaily, fobApplyParts, smartBasisNote, normLaborBasis, LABOR_BASIS_NOTE } from '../engine/smart-target-inputs.js';

// The three simple trailing projectors. A 2026-07 backtest across all 27 stores
// found these beat every engineered model (Composite/Momentum/Regression/Ensemble)
// for monthly store sales — the engineered models won 0 stores — and that the
// three are statistically TIED (~5% MAPE, differences within n=few-fold noise).
const SIMPLE = [
  { key: 'owner', name: 'T3M/T6W/T3W', short: 'Owner', project: (s, o) => weightedRecencyProjection(s, o).projection },
  { key: 'recent', name: 'Recent 3-wk run-rate', short: '3-wk', project: (s, o) => { const w = windowRate(s, o.asOf, 21); return w.rate == null ? null : w.rate * o.targetDays; } },
  { key: 'avg3m', name: '3-month average', short: '3-mo', project: (s, o) => { const w = windowRate(s, o.asOf, 90); return w.rate == null ? null : w.rate * o.targetDays; } },
];
// PRIMARY method: median of the three simple projections. Because they're tied,
// the median averages away the per-store coin-flip instead of chasing whichever
// single method happens to post the lowest MAPE on a handful of held-out folds
// (that "best-fit per store" selection was overfitting to noise). This drives the
// recommended Smart number.
const PRIMARY_KEY = 'median3';
const medianProject = (s, o) => { const v = SIMPLE.map(p => { try { return p.project(s, o); } catch { return null; } }).filter(_isNum); return v.length ? median(v) : null; };
const PROJECTORS = [
  { key: PRIMARY_KEY, name: 'Median of simple', short: 'Median', project: medianProject },
  ...SIMPLE,
];
// Engineered forecast-engine models. PRESERVED and fully computable on demand
// (the "＋ Diagnostic models" button) — they lose to the simple family for
// short-range monthly targets but are kept intact for diagnosis and potential
// longer-range use. They read the store's daily history from ds and run async.
const FCAST_MODELS = [
  { key: 'm1', name: 'Composite', short: 'Comp' },
  { key: 'm3', name: 'Momentum', short: 'Mom' },
  { key: 'm4', name: 'Regression', short: 'Reg' },
  { key: 'ens', name: 'Ensemble', short: 'Ens' },
];
const ALL_META = [...PROJECTORS, ...FCAST_MODELS];
const METH_NAME = Object.fromEntries(ALL_META.map(p => [p.key, p.name]));
const METH_SHORT = Object.fromEntries(ALL_META.map(p => [p.key, p.short]));

// Backtest history is DECOUPLED from the learning window: we pull a long history
// (BT_DAYS) purely to grade methods over many held-out periods, while the shorter
// user-selected lookback still drives the baseline/peer learning. A 90-day window
// only yields ~2 folds; BT_DAYS at 28-day periods yields up to ~13, so per-store
// "wins" stop being coin-flips.
const BT_DAYS = 400;
const BT_PERIOD = 28;
const BT_FOLDS = 6;

const SMART_OFFICIAL_KEYS = Object.keys(SMART_OFFICIAL);
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const FL_LOCS = new Set(ALL_LOCS.filter(l => getStoreOrg(l) === 'emerald'));
const locNum = s => { const n = parseInt(s, 10); return Number.isNaN(n) ? String(s == null ? '' : s) : String(n); };
const storeNm = l => STORE_NAMES[locNum(l)] || locNum(l);
// GH #177: every metric's officialVal used to read DEFAULT_TARGETS directly, bypassing the
// monthly-approved target, the Targets-panel overrides, and the v2 monthly overrides -- so the
// column literally labeled "Official" showed the hardcoded constant instead of the actually-
// approved number (measured 2026-08-11: 20 of 27 stores' August approved crew_labor_pct
// differed from constants.js, up to 2.00pp). App.js's mergedTargets memo already builds the
// real merged-chain object per loc and passes it down as settings.targets -- this reads that
// SAME object (matching labor-tools.js's own `(settings.targets&&settings.targets[loc])||
// DEFAULT_TARGETS[loc]` pattern) rather than re-deriving the merge here.
export const mergedTarget = (loc, settings) => (settings && settings.targets && settings.targets[locNum(loc)]) || DEFAULT_TARGETS[locNum(loc)] || {};
const isoOf = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

// Metric registry — the extension point. Each entry says where the daily value
// comes from, which Official target to compare, direction, and formatting.
//   monthly:true  → a period TOTAL (summed, projected × days) — median-of-simple.
//   ratio:true    → a weighted LEVEL (Σ(value·weight)/Σweight — never averaged);
//                   `weight` gives the per-day denominator (sales, cars).
const pct1 = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
const pct2 = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
const secs = v => v == null ? '—' : Math.round(v) + 's';
const num1 = v => v == null ? '—' : v.toFixed(1);
const dollar2 = v => v == null ? '—' : '$' + v.toFixed(2);

// The 6 waste/variance line items that make up FOB % (owner request, 2026-09-14:
// break the Smart FOB % target into these, guaranteed to sum back to the total).
// `officialKey` is the matching field already on every store's merged target
// object (constants.js) -- confirmed these 6 fields literally SUM to tFOBTarget
// for every store in DEFAULT_TARGETS (e.g. store 3708: 0.002+0.0035+0.0205+0.002+
// 0.0105+0.0 = 0.0385 = tFOBTarget exactly), so the Official component figures
// below are direct reads, not a derived split.
export const FOB_COMPONENTS = [
  { key: 'compWaste', label: 'Comp Waste', officialKey: 'tCompWaste' },
  { key: 'rawWaste', label: 'Raw Waste', officialKey: 'tRawWaste' },
  { key: 'condiment', label: 'Condiments', officialKey: 'tCondiment' },
  { key: 'empFood', label: 'Emp/Mgr Meals', officialKey: 'tEmpFood' },
  { key: 'statLoss', label: 'Stat Variance', officialKey: 'tStatLoss' },
  { key: 'unex', label: 'Unexplained', officialKey: 'tUnex' },
];

// qsr_fob rows are DAILY but carry CUMULATIVE month-to-date amounts, so the latest
// daily row per (loc, month) IS that month's total. Shared by FOB % and the 3
// non-FOB cost lines below (Base Food Cost, Paper Cost, Disc/Coup) -- all four
// read this SAME table under the SAME cumulative-row convention.
function fobLatestPerMonth(rows) {
  const byMonth = new Map();
  for (const r of rows || []) {
    if (!r || !r.date || r.loc == null) continue;
    const d = new Date(String(r.date).slice(0, 10) + 'T00:00:00'); if (Number.isNaN(+d)) continue;
    if (!(r.prodSalesAmt > 0)) continue; // a row with no product sales (qsr_fob after 2026-11-17) is not a month-end reading
    const loc = locNum(r.loc);
    const k = loc + '|' + d.getFullYear() + '-' + (d.getMonth() + 1);
    const ex = byMonth.get(k);
    if (!ex || d.getTime() > ex._ms) byMonth.set(k, { r, loc, _ms: d.getTime(), _d: d });
  }
  return [...byMonth.values()];
}

// Collapse to one monthly point per store: FOB % = Σ(6 waste/variance
// components)/prodSales (the At-A-Glance canonical formula), dollar-weighted by
// prodSales. `comps` carries each of the 6 components' own %-of-sales alongside
// the total, so the Smart Targets view can allocate the Smart FOB number across
// them (allocateShares, engine/smart-targets.js) without re-deriving the raw
// dollar fields itself.
export function fobMonthly(rows) {
  const out = [];
  for (const { r, loc, _d } of fobLatestPerMonth(rows)) {
    const sales = r.prodSalesAmt || 0; if (!(sales > 0)) continue;
    const comps = {
      compWaste: (r.compWasteAmt || 0) / sales,
      rawWaste: (r.rawWasteAmt || 0) / sales,
      condiment: (r.condimentsAmt || 0) / sales,
      empFood: (r.empMgrMealsAmt || 0) / sales,
      statLoss: (r.statVarianceAmt || 0) / sales,
      unex: (r.unexplainedAmt || 0) / sales,
    };
    const v = FOB_COMPONENTS.reduce((a, c) => a + comps[c.key], 0);
    out.push({ loc, date: _d, v, w: sales, comps });
  }
  return out;
}

// Base Food Cost %, Paper Cost %, Disc/Coup % (owner request, 2026-09-14) --
// same qsr_fob source and monthly collapse as FOB %, but genuinely separate
// lines: NONE of the three feed FOB %'s 6-component sum (owner explicit: "None
// of which affect the FOB Calculation"). Field names + the paper-cost derive
// (no stored pct column -- summed from the 6 P&L paper-cost legs) confirmed
// against at-a-glance.js's own fobAgg/fobAuto (~L793-799, L838-842), the same
// formula the At-A-Glance FOB tile already ships.
export function baseFoodMonthly(rows) {
  const out = [];
  for (const { r, loc, _d } of fobLatestPerMonth(rows)) {
    const sales = r.prodSalesAmt || 0; if (!(sales > 0)) continue;
    out.push({ loc, date: _d, v: (r.totalBaseFood || 0) / sales, w: sales });
  }
  return out;
}
export function paperCostMonthly(rows) {
  const out = [];
  for (const { r, loc, _d } of fobLatestPerMonth(rows)) {
    const sales = r.prodSalesAmt || 0; if (!(sales > 0)) continue;
    const paperAmt = (r.pnlPaperCostBegin || 0) + (r.pnlPaperCostPurchases || 0) + (r.pnlPaperCostAdjustments || 0) + (r.pnlPaperCostTransfers || 0) - (r.pnlPaperCostPromotions || 0) - (r.pnlPaperCostEnd || 0);
    out.push({ loc, date: _d, v: paperAmt / sales, w: sales });
  }
  return out;
}
export function discCoupMonthly(rows) {
  const out = [];
  for (const { r, loc, _d } of fobLatestPerMonth(rows)) {
    const sales = r.prodSalesAmt || 0; if (!(sales > 0)) continue;
    out.push({ loc, date: _d, v: (r.discountCouponsAmt || 0) / sales, w: sales });
  }
  return out;
}

export const METRICS = [
  { key: 'sales', label: 'Sales ($ / month)', direction: 'higher', official: 'tProdSales', officialCol: 'sales_proj', monthly: true,
    // Fast path: sales_ledger_daily is already in memory (one sales row per store/day) →
    // instant. Fallback: the complete-but-heavy DAR hourly aggregate.
    // 🔴 Found 2026-12-02: read `r.prodSales`, a field that has never existed on
    // ds.salesLedgerRows (this report has no separate Product Net Sales column at all --
    // loadSalesLedger/parseSalesLedger both only ever set `sales`/`allNetSales`). Every row's
    // `sales` came back undefined, so the `mem.length && memLocs.size>=8 && memDays.size>=20`
    // gate below never passed and this metric silently NEVER took the fast path -- always fell
    // through to the heavy fetch. See memory/finding-sales-ledger-prodsales-phantom-field-2026-12-02.md.
    mem: ds => (ds && ds.salesLedgerRows || []).map(r => ({ loc: r.loc, date: r.date, sales: r.allNetSales })),
    fetch: days => loadDailySales(days),
    daily: r => r.sales,
    fmt: v => v == null ? '—' : '$' + Math.round(v).toLocaleString() },
  // Labor % of sales — sales-WEIGHTED (Σ labor$/Σ sales via daily pct×sales), lower
  // is better. From Daily Glimpse (cloud-fresh). Official = per-store labor target.
  { key: 'laborpct', label: 'Labor % of sales', direction: 'lower', monthly: false, ratio: true, officialCol: 'crew_labor_pct',
    mem: ds => (ds && ds.glimpseRows || []).map(r => ({ loc: r.loc, date: r.date, v: r.laborPct, w: r.allNetSales })),
    fetch: days => loadGlimpse(days).then(rows => (rows || []).map(r => ({ loc: r.loc, date: r.date, v: r.laborPct, w: r.allNetSales }))),
    daily: r => r.v, weight: r => r.w,
    // #164: field basis is resolveLaborTarget (tCrewLabor, matching officialCol above).
    // #177: sourced from the merged chain (mergedTarget), not DEFAULT_TARGETS directly.
    officialVal: (loc, settings) => { const lt = resolveLaborTarget(mergedTarget(loc, settings)); return _isNum(lt) ? lt : null; },
    fmt: pct1 },
  // DT speed (OEPE w/o parked, seconds) — guest-count-WEIGHTED, lower is better. From the Daily Activity
  // Report upload (dar_rows), whole day -- the figure the workbook reads. It used to read Glimpse's total-day
  // time, which runs well below the DAR (card req-1797474900012: 125 vs 155 s, 130 vs 180 s, 201 vs 234 s).
  // No `mem` fast path: nothing in memory carries this figure on the DAR basis, so it always fetches.
  { key: 'oepe', label: 'DT speed (OEPE, sec)', direction: 'lower', monthly: false, ratio: true,
    mem: () => [],
    fetch: days => loadDarOepeRows(isoOf(new Date(Date.now() - days * 86400000))).then(darOepeDaily),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tOepe) ? t.tOepe : null; },
    fmt: secs },
  // FOB % (food-cost waste/variance as % of product sales), lower is better. From
  // qsr_fob, monthly (cumulative MTD → one point/store/month), dollar-weighted by
  // prod sales — matches the At-A-Glance FOB tile formula exactly. Official = tFOBTarget.
  { key: 'fob', label: 'FOB % (food cost)', direction: 'lower', monthly: false, ratio: true, officialCol: 'fob_target_pct',
    mem: () => [],
    // Current source (card req-1797474900012): qsr_fob is frozen after 2026-11-17 with no product sales, so November and
    // December dropped out. fob_rows (FOB workbook + Purchase Ledger snapshots) supplies them; qsr_fob still covers older months.
    fetch: () => Promise.all([loadQsrFob(), loadFobRows()]).then(([q, f]) => fobMonthlyCurrent(q, f, { todayYmd: businessDate() })),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tFOBTarget) ? t.tFOBTarget : null; },
    // Owner request (2026-09-14): break the Smart/Current FOB % numbers into their
    // 6 components. `components` drives allocateShares() in the model memo below;
    // `officialComponent` is a direct field read (see FOB_COMPONENTS' own comment
    // on why that's exact, not a split) rather than another allocation.
    components: FOB_COMPONENTS,
    officialComponent: (key, loc, settings) => { const t = mergedTarget(loc, settings); const c = FOB_COMPONENTS.find(x => x.key === key); const v = c ? t[c.officialKey] : null; return _isNum(v) ? v : null; },
    fmt: pct2 },
  // TPPH (transactions per actual-punched labor hour) — labor-productivity companion to Labor
  // %, higher is better. From the DAR rollup (ds.qsrActSummaryRows), weighted by actHrs (the
  // ratio's own denominator) so a short/partial day doesn't get the same say as a full one.
  { key: 'tpph', label: 'TPPH (transactions/labor hr)', direction: 'higher', monthly: false, ratio: true,
    mem: ds => (ds && ds.qsrActSummaryRows || []).map(r => ({ loc: r.loc, date: r.date, v: r.tpph, w: r.actHrs })),
    fetch: days => loadQsrActSummary(days).then(rows => (rows || []).map(r => ({ loc: r.loc, date: r.date, v: r.tpph, w: r.actHrs }))),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tTpph) ? t.tTpph : null; },
    fmt: num1 },
  // R2P (Receipt to Print, sec) — front-counter speed, lower is better. From the DAR rollup,
  // weighted by the timed front-counter transaction count (_fcCnt).
  { key: 'r2p', label: 'R2P (sec)', direction: 'lower', monthly: false, ratio: true,
    mem: ds => (ds && ds.qsrActSummaryRows || []).map(r => ({ loc: r.loc, date: r.date, v: r.r2p, w: r._fcCnt })),
    fetch: days => loadQsrActSummary(days).then(rows => (rows || []).map(r => ({ loc: r.loc, date: r.date, v: r.r2p, w: r._fcCnt }))),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tR2p) ? t.tR2p : null; },
    fmt: secs },
  // Average check ($) — higher is better. Derived as sales/GC rather than read from Daily
  // Glimpse's own avg_check column: measured live 2026-09-03, that column is 0 on every row
  // in daily_glimpse_daily (a dead field in this pull, not just thin on recent days), which
  // silently emptied this metric's whole history the day it shipped. metric-source.js's own
  // avgCheck chain already treats sales/gc as "a real, always-available fallback" for the
  // exact same reason -- this mirrors that derive rather than trusting the raw column.
  // Weighted by guest count so the blended figure is the true Σsales/ΣGC, never a plain
  // average of daily averages.
  { key: 'avgcheck', label: 'Avg Check ($)', direction: 'higher', monthly: false, ratio: true,
    mem: ds => (ds && ds.glimpseRows || []).map(r => ({ loc: r.loc, date: r.date, v: r.gc > 0 ? r.allNetSales / r.gc : null, w: r.gc })),
    fetch: days => loadGlimpse(days).then(rows => (rows || []).map(r => ({ loc: r.loc, date: r.date, v: r.gc > 0 ? r.allNetSales / r.gc : null, w: r.gc }))),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tAvgCheck) ? t.tAvgCheck : null; },
    fmt: dollar2 },
  // Promo % of sales — a loss-prevention/discount-discipline metric (Controls loss-prevention
  // group, signal-registry.js), lower is better. From Daily Glimpse, dollar-weighted by sales.
  { key: 'promopct', label: 'Promo % of sales', direction: 'lower', monthly: false, ratio: true,
    mem: ds => (ds && ds.glimpseRows || []).map(r => ({ loc: r.loc, date: r.date, v: r.promoPct, w: r.allNetSales })),
    fetch: days => loadGlimpse(days).then(rows => (rows || []).map(r => ({ loc: r.loc, date: r.date, v: r.promoPct, w: r.allNetSales }))),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tPromoPct) ? t.tPromoPct : null; },
    fmt: pct2 },
  // Base Food Cost % (owner request, 2026-09-14) — the core food-cost line
  // BEFORE the FOB waste/variance additions; NOT part of FOB %'s 6-component
  // sum. From qsr_fob (totalBaseFood ÷ prodSales), same monthly-collapse as FOB.
  { key: 'basefood', label: 'Base Food Cost %', direction: 'lower', monthly: false, ratio: true, officialCol: 'base_food_pct',
    mem: () => [],
    fetch: () => loadQsrFob().then(baseFoodMonthly),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tFOBBase) ? t.tFOBBase : null; },
    fmt: pct2 },
  // Paper Cost % (owner request, 2026-09-14) — separate P&L line, not part of
  // FOB %. No stored pct column on qsr_fob; derived from the 6 P&L paper-cost
  // legs, matching at-a-glance.js's own formula exactly.
  { key: 'papercost', label: 'Paper Cost %', direction: 'lower', monthly: false, ratio: true, officialCol: 'paper_cost_pct',
    mem: () => [],
    fetch: () => loadQsrFob().then(paperCostMonthly),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tPaperCost) ? t.tPaperCost : null; },
    fmt: pct2 },
  // Disc/Coup % (owner request, 2026-09-14) — discount + coupon $ as a % of
  // sales, a loss-prevention/discount-discipline line separate from the Promo %
  // metric above (Promo reads Daily Glimpse's promoPct; this reads qsr_fob's
  // own discountCouponsAmt -- different sources, both real, neither a duplicate
  // of the other's underlying dollars).
  { key: 'disccoup', label: 'Disc/Coup %', direction: 'lower', monthly: false, ratio: true, officialCol: 'disc_coup_pct',
    mem: () => [],
    fetch: () => loadQsrFob().then(discCoupMonthly),
    daily: r => r.v, weight: r => r.w,
    officialVal: (loc, settings) => { const t = mergedTarget(loc, settings); return _isNum(t.tDiscCoupPct) ? t.tDiscCoupPct : null; },
    fmt: pct2 },
];

const confColor = c => c === 'High' ? '#10b981' : c === 'Med' ? '#f59e0b' : '#ef4444';

// ── Column sorting (owner request, 2026-09-14) — click any header to sort by it ──
// Pure + exported for direct testing (no render needed). `key` matches the `Th()`
// keys used in the table header below; `comp:<componentKey>` sorts by a single FOB
// component's Smart value. Ranked (not string) confidence so High/Med/Low sorts
// meaningfully rather than alphabetically ("High" < "Low" < "Med").
const CONF_RANK = { High: 3, Med: 2, Low: 1 };
export function smartTargetsSortValue(r, key) {
  if (!r || !key) return null;
  if (key === 'store') return storeNm(r.loc);
  if (key === 'official') return r.official;
  if (key === 'officialAlt') return r.officialAlt == null ? null : r.officialAlt;
  if (key === 'smart') return r.smart;
  if (key === 'current') return r.current;
  if (key === 'vsOfficial') return r.vsOff;
  if (key === 'bestFit') return (r.winner && r.btPerMethod && r.btPerMethod[r.winner]) ? r.btPerMethod[r.winner].mape : null;
  if (key === 'conf') return CONF_RANK[r.confidence] || 0;
  if (key === 'anomalies') return r.excludedDays;
  if (key === 'adj') return r.eventDelta || (r.excludedManual ? 1 : 0);
  if (key.indexOf('comp:') === 0) {
    const ck = key.slice(5);
    return (r.components && r.components[ck]) ? r.components[ck].smart : null;
  }
  return null;
}

// Nulls always sort last regardless of direction (a missing value is never the
// "biggest" or "smallest," it just shouldn't jump to the top on desc). Ties keep
// their original relative order (stable). Strings (Store) compare lexically,
// everything else numerically. `key: null` (no column clicked yet) is a no-op —
// the caller's own default (direction-aware) order passes through untouched.
export function sortSmartRows(rows, key, dir) {
  if (!key) return rows || [];
  const sign = dir === 'desc' ? -1 : 1;
  const withIdx = (rows || []).map((r, i) => ({ r, i, v: smartTargetsSortValue(r, key) }));
  withIdx.sort((a, b) => {
    // Null-handling is NOT multiplied by `sign` -- nulls stay last in both
    // directions (a blank reversing to the TOP on desc, ahead of every real
    // number, is the classic bug this guards against; caught by this file's
    // own test before it ever shipped).
    if (a.v == null && b.v == null) return a.i - b.i;
    if (a.v == null) return 1;
    if (b.v == null) return -1;
    const cmp = typeof a.v === 'string' ? a.v.localeCompare(b.v) : a.v - b.v;
    return cmp !== 0 ? sign * cmp : a.i - b.i;
  });
  return withIdx.map(x => x.r);
}

// ── Year-to-date backtest (owner request, 2026-09-14) ─────────────────────────
// "How has Smart Targets performed this year vs actuals and vs the loaded
// (Official) targets?" For each completed calendar month so far this year, and
// each store, compute what Smart would have recommended AS OF that month's
// first day (leak-free -- only entries strictly before month start), the REAL
// actual for that month, and the REAL Official target that was in effect for
// that store/month.
//
// Deliberately reuses the SAME low-level primitives the live view's own model
// memo uses for "now" (weightedRecencyLevel/weightedLevel/peerAnchor/blend for
// ratio metrics, medianProject for the monthly/sales metric) rather than a
// parallel re-implementation -- this is the same pattern backtestProjectors
// already established for the 28-day-period "Best fit" scoreboard, extended to
// real calendar months instead of rolling periods. Per the standing "when two
// panels disagree on one number, diff the two computations" rule: the risk of
// a SEPARATE historical computation silently drifting from the live one is
// exactly what sharing these primitives (not just the shape of the answer)
// guards against.
//
// `official` is resolved via engine/review-engine.js's mergedTargetsForLocMonth
// (the same per-store-per-past-month official-target resolver the Review/EOM
// flows already use) by feeding its result through the metric's OWN existing
// `officialVal(loc, settings)` accessor -- `settings.targets[loc]` is exactly
// what mergedTarget() (this file) reads, so passing a one-off `{targets:{[loc]:
// histTargets}}` object reuses each metric's real field-extraction logic
// (including labor's resolveLaborTarget special case) without duplicating it.
//
//   seriesByLoc : { loc: [{d:'YYYY-MM-DD', v, w}] } -- FULL history (not just
//                 the live view's BT_DAYS window), same per-metric daily/weight
//                 extraction the caller already does via metric.daily/weight.
//   months      : [{y, m}] completed calendar months, oldest first.
// Returns [{loc, y, m, smart, actual, official, n}] -- one row per (loc, month)
// with a COMPUTABLE smart+actual pair; a store/month with too-thin learning
// data or no real activity that month is simply absent, never a fabricated 0.
export function runMonthlyBacktest(ds, metric, seriesByLoc, months, opts = {}) {
  const { windowDays = 90, capFrac = metric.ratio ? 0.05 : 0.08, band = 2, closeGapFrac = 0.5 } = opts;
  const direction = metric.direction;
  const out = [];
  for (const { y, m } of (months || [])) {
    const monthStart = new Date(y, m - 1, 1);
    const monthEnd = new Date(y, m, 1); // exclusive
    const monthStartISO = isoOf(monthStart), monthEndISO = isoOf(monthEnd);
    const cutoffDate = new Date(monthStart); cutoffDate.setDate(cutoffDate.getDate() - windowDays);
    const cutoffISO = isoOf(cutoffDate);

    // Learning window (strictly before month start) + this month's own actual
    // window, per loc.
    const learnByLoc = {}, actualByLoc = {};
    for (const loc of Object.keys(seriesByLoc || {})) {
      const all = (seriesByLoc[loc] || []).filter(x => x && x.d && _isNum(x.v));
      const learn = all.filter(x => x.d < monthStartISO && x.d >= cutoffISO);
      if (learn.length) learnByLoc[loc] = learn;
      const actual = all.filter(x => x.d >= monthStartISO && x.d < monthEndISO);
      if (actual.length) actualByLoc[loc] = actual;
    }
    // Peer baselines for this month's own as-of point (every loc with learning
    // data, not just the ones we'll ultimately score -- a peer doesn't need an
    // actual for the CURRENT month to anchor other stores' Smart number).
    const baseByLoc = {};
    for (const loc of Object.keys(learnByLoc)) {
      const learn = learnByLoc[loc];
      if (metric.ratio) {
        const wl = weightedLevel(learn.map(x => ({ value: x.v, weight: x.w })));
        baseByLoc[loc] = { baseline: wl.level, volume: learn.reduce((a, x) => a + (x.w || 0), 0), loc };
      } else {
        const rb = robustBaseline(learn.map(x => x.v));
        baseByLoc[loc] = { baseline: rb.baseline, volume: learn.reduce((a, x) => a + x.v, 0), loc };
      }
    }
    const peers = Object.values(baseByLoc);

    for (const loc of Object.keys(actualByLoc)) {
      const learn = learnByLoc[loc];
      if (!learn || !learn.length) continue; // no learning history -> no leak-free Smart possible
      const myPeers = peers.filter(p => p.loc !== loc);
      let smart = null, actual = null;

      if (metric.ratio) {
        const dailyW = learn.map(x => ({ date: x.d, value: x.v, weight: x.w }));
        const rec = weightedRecencyLevel(dailyW, { asOf: monthStart });
        const wl = weightedLevel(learn.map(x => ({ value: x.v, weight: x.w })));
        const own = _isNum(rec.level) ? rec.level : wl.level;
        const vol = learn.reduce((a, x) => a + (x.w || 0), 0);
        const { anchor } = peerAnchor(myPeers, vol, { direction, band });
        smart = own == null ? null : blend(own, anchor, { closeGapFrac, capFrac, direction });
        actual = weightedLevel(actualByLoc[loc].map(x => ({ value: x.v, weight: x.w }))).level;
      } else {
        const series = learn.map(x => ({ date: x.d, value: x.v }));
        const daysInMonth = new Date(y, m, 0).getDate();
        const primary = medianProject(series, { asOf: monthStart, targetDays: daysInMonth });
        if (_isNum(primary)) smart = primary;
        else { const r = computeSmartTarget(learn.map(x => x.v), myPeers, { direction, volume: learn.reduce((a, x) => a + x.v, 0), capFrac, band }); smart = _isNum(r.smart) ? r.smart * daysInMonth : null; }
        actual = periodTotal(actualByLoc[loc].map(x => ({ date: x.d, value: x.v })), monthStartISO, monthEndISO).total;
      }
      if (smart == null || actual == null) continue;

      const histTargets = mergedTargetsForLocMonth(ds, loc, y, m, { overrides: false }); // official sheet values; a scoped override is not 'official'
      const official = metric.officialVal ? metric.officialVal(loc, { targets: { [loc]: histTargets } }) : null;

      out.push({ loc, y, m, smart, actual, official: _isNum(official) ? official : null, n: learn.length });
    }
  }
  return out;
}

// Labor target toggle (monthly Crew Labor % / yearly Labor % / both). Remembered per viewer; storage can throw or be empty.
const TEMP_NOTE = 'Temporary: shown until that month\'s monthly targets are loaded. This is the yearly value of the same target.';
const TEMP_BADGE = { marginLeft: 4, padding: '0 5px', borderRadius: 99, fontSize: 8, fontWeight: 700, background: 'rgba(245,188,0,.18)', color: 'var(--amber)', verticalAlign: 'middle' };
const LABOR_BASIS_LS = 'mf_smart_labor_basis';
const readLaborBasis = () => { try { return normLaborBasis(window.localStorage.getItem(LABOR_BASIS_LS)); } catch (e) { return 'monthly'; } };
const writeLaborBasis = v => { try { window.localStorage.setItem(LABOR_BASIS_LS, v); } catch (e) { /* per-viewer convenience only */ } };

export function SmartTargetsPanel({ ds, stores, settings, onClose, embedded,
  canEditTargets, canEditGapRules, userId, userName, projOwnerGrants, onNotifyOwners }) {
  const { useState, useMemo, useEffect, useRef } = React;
  const [metricKey, setMetricKey] = useState('sales');
  const [gapMode, setGapMode] = useState(false);       // the 2027 Daily-tab proposals for the seven metrics with no yearly column
  const [scope, setScope] = useState('all');
  const [windowDays, setWindowDays] = useState(90);
  const [hist, setHist] = useState([]);
  const [loading, setLoading] = useState(true);
  const [salesSrc, setSalesSrc] = useState('ledger');  // which feed the Sales history came from, named on screen
  const [showModels, setShowModels] = useState(false); // fold forecast-engine models into the scoreboard
  const [modelBt, setModelBt] = useState({});           // {[loc]: {perMethod, winner, folds}} incl. forecast models
  const [modelBusy, setModelBusy] = useState(false);
  const [adjustments, setAdjustments] = useState({});    // {loc: {excludeDates:[], eventDelta, note}} for this metric
  const [editLoc, setEditLoc] = useState(null);          // loc whose known-event editor is open
  const [editDraft, setEditDraft] = useState(null);      // {excludeText, eventDelta, note}
  const [adjMsg, setAdjMsg] = useState('');
  const [appliedOff, setAppliedOff] = useState({});      // {loc: value} applied-as-Official this session (per metric)
  const [applyMsg, setApplyMsg] = useState('');
  const [laborBasis, setLaborBasisState] = useState(readLaborBasis);
  const setLaborBasis = v => { const n = normLaborBasis(v); setLaborBasisState(n); writeLaborBasis(n); };
  const [sortKey, setSortKey] = useState(null);           // owner request: click any header to sort
  const [sortDir, setSortDir] = useState('asc');
  const [applyBusy, setApplyBusy] = useState(false);
  const fcCache = useRef(new Map());                     // `${loc}|${iso}` -> {m1,m3,m4,ens} daily forecasts
  const metric = METRICS.find(m => m.key === metricKey) || METRICS[0];
  // Applied-official overrides are per-metric — clear when the metric changes.
  useEffect(() => { setAppliedOff({}); setApplyMsg(''); }, [metricKey]);
  // A sort key from one metric (e.g. a FOB `comp:xxx`) is meaningless for another
  // metric's column set, so reset to the default order whenever the metric changes.
  useEffect(() => { setSortKey(null); setSortDir('asc'); }, [metricKey]);
  const toggleSort = key => { if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setSortKey(key); setSortDir('asc'); } };
  // The (year, month) this target is FOR — the upcoming month.
  // Set by the 4am business day (businessDate), never the calendar date: at 2am on the 1st the business day is still last month.
  const planned = useMemo(() => plannedMonth(businessDate()), []);
  const targetYM = planned;
  // Official-targets gate (owner decision 2026-12-16): Apply is shown ONLY to the person an Admin put in charge
  // (canEditOfficialTargets in src/engine/panel-ownership.js, decided in App.js).
  // Hidden, not just disabled -- and applyOfficial() below + applyOfficialTargets() refuse again.
  const showApply = !!metric.officialCol && canEditTargets === true;
  // Audit of what is already official for the planned month: monthly_targets.source / updated_by /
  // updated_at ({locNum: {source, by, at}}), names joined from profiles. This session's own applies
  // are merged in immediately after Apply.
  const [provByLoc, setProvByLoc] = useState({});
  useEffect(() => {
    let live = true;
    Promise.resolve(loadMonthlyTargets(targetYM.ty, targetYM.tm)).then(async mt => {
      if (!live || !mt) return;
      const raw = {};
      for (const loc of Object.keys(mt)) if (mt[loc] && mt[loc]._source === 'smart_targets') raw[locNum(loc)] = { source: 'smart_targets', byId: mt[loc]._updatedBy || null, at: mt[loc]._updatedAt || null };
      const names = await loadProfileNames(Object.values(raw).map(r => r.byId));
      if (!live) return;
      const out = {}; for (const k of Object.keys(raw)) out[k] = { source: 'smart_targets', by_label: names[raw[k].byId] || null, at: raw[k].at };
      setProvByLoc(out);
    }).catch(() => {});
    return () => { live = false; };
  }, [targetYM.ty, targetYM.tm]);
  const provFor = loc => provByLoc[locNum(loc)] || null;
  const provText = p => 'from Smart Targets' + (p.by_label ? ' · applied by ' + p.by_label : '') + (p.at ? ' · ' + new Date(p.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  // Per-store known-event adjustments (excluded one-off days + event delta), per metric.
  useEffect(() => {
    let live = true;
    loadSmartTargetAdjustments(metricKey).then(a => { if (live) setAdjustments(a || {}); }).catch(() => { if (live) setAdjustments({}); });
    return () => { live = false; };
  }, [metricKey]);

  // Source this metric's daily history: prefer the in-memory feed (instant); only
  // fetch the heavy DAR aggregate if that feed is too thin for a baseline.
  useEffect(() => {
    let live = true;
    setLoading(true);
    // Pull the FULL backtest history (not just the learning window) so the
    // scoreboard has enough held-out periods; the learning window is applied
    // later in the model memo.
    const cutoff = isoOf(new Date(Date.now() - BT_DAYS * 86400000));
    const mem = (metric.mem ? metric.mem(ds) : []).filter(r => {
      if (!r || !r.date || !r.loc) return false;
      const v = metric.daily(r);
      return typeof v === 'number' && !isNaN(v) && v > 0 && isoOf(r.date) >= cutoff;
    });
    const memLocs = new Set(mem.map(r => locNum(r.loc))), memDays = new Set(mem.map(r => isoOf(r.date)));
    if (mem.length && memLocs.size >= 8 && memDays.size >= 20) { setSalesSrc('ledger'); setHist(mem); setLoading(false); return; }
    Promise.resolve(metric.fetch(BT_DAYS + 5)).then(rows => { if (live) { setSalesSrc('dar'); setHist(rows || []); setLoading(false); } })
      .catch(() => { if (live) { setHist([]); setLoading(false); } });
    return () => { live = false; };
    // Depend on the ledger feed LENGTH, not the whole ds — ds changes many times at
    // startup and was re-firing this fetch (the flicker).
  }, [metricKey, windowDays, ds && ds.salesLedgerRows && ds.salesLedgerRows.length, ds && ds.glimpseRows && ds.glimpseRows.length]);

  // The upcoming month this target is FOR (e.g., next month). The lookback window
  // above is how far back we learn from — a separate thing.
  const targetLabel = planned.label;

  // Active locs for the scope filter (All → State → Patch → Store).
  const activeLocs = useMemo(() => {
    if (scope === 'all') return null;
    if (scope === 'fl') return new Set(ALL_LOCS.filter(l => FL_LOCS.has(l)));
    if (scope === 'ok') return new Set(ALL_LOCS.filter(l => !FL_LOCS.has(l)));
    if (scope.startsWith('__patch__')) return new Set(((supervisorGroups() || {})[scope.slice(9)] || []).map(l => locNum(l)));
    return new Set([locNum(scope)]);
  }, [scope]);

  // ── Year-to-date backtest (owner request, 2026-09-14) ────────────────────
  // Off by default -- fetching a FULL YEAR of history (vs the live view's
  // BT_DAYS=400-day window) is real extra weight most panel opens don't need.
  const [showBacktest, setShowBacktest] = useState(false);
  const [btHist, setBtHist] = useState([]);
  const [btLoading, setBtLoading] = useState(false);
  useEffect(() => {
    if (!showBacktest) return;
    let live = true;
    setBtLoading(true);
    // From Jan 1 this year to now, plus a buffer so January's OWN 90-day
    // trailing window (reaching back into October of last year) has data too.
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const daysBack = Math.ceil((now - yearStart) / 86400000) + 120;
    Promise.resolve(metric.fetch(daysBack)).then(rows => { if (live) { setBtHist(rows || []); setBtLoading(false); } })
      .catch(() => { if (live) { setBtHist([]); setBtLoading(false); } });
    return () => { live = false; };
  }, [showBacktest, metricKey]);

  // Completed calendar months so far this year (never the still-open current month).
  const backtestMonths = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear(), curM = now.getMonth() + 1;
    const out = [];
    for (let m = 1; m < curM; m++) out.push({ y, m });
    return out;
  }, []);

  const backtestSeriesByLoc = useMemo(() => {
    const byLoc = {};
    for (const r of (btHist || [])) {
      if (!r || !r.date || !r.loc) continue;
      const v = metric.daily(r);
      if (typeof v !== 'number' || isNaN(v) || v <= 0) continue;
      const loc = locNum(r.loc);
      if (!isStoreActive(loc)) continue;
      const w = metric.weight ? metric.weight(r) : 1;
      (byLoc[loc] = byLoc[loc] || []).push({ d: isoOf(r.date), v, w });
    }
    return byLoc;
  }, [btHist, metricKey]);

  const backtestRows = useMemo(() => {
    if (!showBacktest || !backtestMonths.length) return [];
    return runMonthlyBacktest(ds, metric, backtestSeriesByLoc, backtestMonths);
  }, [showBacktest, backtestSeriesByLoc, backtestMonths, metricKey, ds]);

  const backtestShown = useMemo(() => (backtestRows || [])
    .filter(r => activeLocs === null || activeLocs.has(locNum(r.loc)))
    .sort((a, b) => (a.y - b.y) || (a.m - b.m) || storeNm(a.loc).localeCompare(storeNm(b.loc))), [backtestRows, activeLocs]);

  const MONTH_ABBR = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // District-wide summary: Smart's error vs Official's error against the SAME
  // real actual, and how often each was the closer call -- the two numbers the
  // owner actually asked for ("how have we performed vs actuals AND vs loaded targets").
  const backtestSummary = useMemo(() => {
    let smartErrSum = 0, offErrSum = 0, offN = 0, smartWins = 0, offWins = 0, ties = 0;
    for (const r of backtestShown) {
      if (r.actual === 0) continue;
      const smartErr = Math.abs(r.smart - r.actual) / Math.abs(r.actual);
      smartErrSum += smartErr;
      if (r.official != null) {
        const offErr = Math.abs(r.official - r.actual) / Math.abs(r.actual);
        offErrSum += offErr; offN++;
        if (smartErr < offErr - 1e-9) smartWins++; else if (offErr < smartErr - 1e-9) offWins++; else ties++;
      }
    }
    return {
      n: backtestShown.length,
      smartMape: backtestShown.length ? (smartErrSum / backtestShown.length) * 100 : null,
      officialMape: offN ? (offErrSum / offN) * 100 : null,
      smartWins, offWins, ties, comparable: offN,
    };
  }, [backtestShown]);

  const btPct = v => v == null ? '—' : v.toFixed(1) + '%';
  const backtestRow = r => {
    const smartErr = r.actual !== 0 ? (r.smart - r.actual) / Math.abs(r.actual) * 100 : null;
    const offErr = (r.official != null && r.actual !== 0) ? (r.official - r.actual) / Math.abs(r.actual) * 100 : null;
    const smartCloser = smartErr != null && offErr != null && Math.abs(smartErr) < Math.abs(offErr);
    return h('tr', { key: r.loc + '-' + r.y + '-' + r.m },
      h('td', { style: { ...td, textAlign: 'left', fontWeight: 600, fontFamily: 'inherit' } }, storeNm(r.loc) + ' ', span({ style: { color: 'var(--text3)', fontWeight: 400, fontSize: 9 } }, '#' + locNum(r.loc))),
      h('td', { style: td }, MONTH_ABBR[r.m] + ' ' + r.y),
      h('td', { style: { ...td, fontWeight: 800, color: 'var(--amber)' } }, metric.fmt(r.smart)),
      h('td', { style: td }, metric.fmt(r.actual)),
      h('td', { style: td }, metric.fmt(r.official)),
      h('td', { style: { ...td, fontWeight: 700, color: smartCloser ? '#10b981' : 'var(--text2)' } }, btPct(smartErr)),
      h('td', { style: { ...td, fontWeight: 700, color: (!smartCloser && offErr != null) ? '#10b981' : 'var(--text2)' } }, btPct(offErr)));
  };
  const exportBacktestCSV = () => {
    const cols = ['Store', 'NSN', 'Month', 'Smart (as-of)', 'Actual', 'Official (as-loaded)', 'Smart error %', 'Official error %'];
    const lines = [cols.map(csvCell).join(',')];
    for (const r of backtestShown) {
      const smartErr = r.actual !== 0 ? (r.smart - r.actual) / Math.abs(r.actual) * 100 : null;
      const offErr = (r.official != null && r.actual !== 0) ? (r.official - r.actual) / Math.abs(r.actual) * 100 : null;
      lines.push([storeNm(r.loc), locNum(r.loc), MONTH_ABBR[r.m] + ' ' + r.y, csvNum(r.smart), csvNum(r.actual), csvNum(r.official), smartErr == null ? '' : smartErr.toFixed(1), offErr == null ? '' : offErr.toFixed(1)].map(csvCell).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `smart-targets-backtest-${metricKey}-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  // { value, temporary, alt } -- temporary is the resolver's own flag (yearly fallback in use), alt the yearly labor value in 'both'.
  const officialInfo = loc => {
    const applied = appliedOff[locNum(loc)];
    if (applied != null) return { value: applied, temporary: false, alt: null };   // just applied this session
    if (SMART_OFFICIAL_KEYS.includes(metric.key)) {
      const o = smartOfficial(ds, metric.key, loc, planned, { laborBasis });
      return { value: _isNum(o.value) ? o.value : null, temporary: !!o.temporary, alt: o.alt ? (_isNum(o.alt.value) ? o.alt.value : null) : undefined };
    }
    return { value: officialFor(loc), temporary: false, alt: undefined };
  };
  const officialFor = loc => {
    const applied = appliedOff[locNum(loc)];
    if (applied != null) return applied;                       // just applied this session
    // The uploaded target for the month being planned, through the shared resolver; null when none is uploaded
    // (never the built-in defaults, which is what this column used to show).
    if (SMART_OFFICIAL_KEYS.includes(metric.key)) { const o = smartOfficial(ds, metric.key, loc, planned, { laborBasis }).value; return _isNum(o) ? o : null; }
    if (metric.officialVal) return null;
    return ((ds && ds.monthlyTargets && ds.monthlyTargets[locNum(loc)]) || (ds && ds.monthlyTargets && ds.monthlyTargets[loc]) || {})[metric.official];
  };

  // Push Smart → Official (monthly_targets) for the upcoming month. entries = rows.
  // Official-targets gate (owner decision 2026-12-16): Apply-as-Official is for the person an Admin put in charge
  // (canEditTargets, from canEditOfficialTargets in src/engine/panel-ownership.js).
  // It is NOT the Projections lock/edit zone any more -- VP/DO no longer pass unless assigned.
  const applyOfficial = async (entries) => {
    if (!metric.officialCol || applyBusy) return;
    if (canEditTargets !== true) { setApplyMsg('⚠ ' + OFFICIAL_TARGETS_REFUSAL); return; }
    let rows = (entries || []).filter(r => r && r.smart != null);
    // FOB is six parts that add up to the total. Writing only the total leaves last month's parts behind, so the parts are
    // written with it, split by the same shares the screen shows; a store whose parts cannot be built is not written at all.
    let payload = rows.map(r => ({ loc: r.loc, val: r.smart }));
    let skipped = 0;
    if (metric.officialCol === 'fob_target_pct') {
      payload = [];
      const kept = [];
      for (const r of rows) {
        const parts = r.components ? Object.fromEntries(Object.keys(r.components).map(k => [k, r.components[k].smart])) : null;
        const f = fobApplyParts(r.smart, parts);
        if (!f) { skipped++; continue; }
        payload.push({ loc: r.loc, val: f.val, extra: f.extra }); kept.push({ ...r, smart: f.val });
      }
      rows = kept;
    }
    if (!rows.length) { if (skipped) setApplyMsg('⚠ ' + skipped + ' store(s) skipped: FOB parts could not be built'); return; }
    setApplyBusy(true); setApplyMsg('Applying ' + rows.length + '…');
    const res = await applyOfficialTargets(payload, targetYM.ty, targetYM.tm, metric.officialCol,
      { canEdit: true, userId, label: userName || null });
    setApplyBusy(false);
    if (res && res.errors && res.errors.length) { setApplyMsg('⚠ ' + res.errors[0]); return; }
    const _appliedAt = new Date().toISOString();
    setProvByLoc(p => { const n = { ...p }; rows.forEach(r => { n[locNum(r.loc)] = { source: 'smart_targets', by_label: userName || null, at: _appliedAt }; }); return n; });
    setAppliedOff(p => { const n = { ...p }; rows.forEach(r => { n[locNum(r.loc)] = r.smart; }); return n; });
    setApplyMsg('✓ Applied ' + rows.length + ' to ' + targetLabel + (skipped ? ' (' + skipped + ' skipped: FOB parts could not be built)' : ''));
    setTimeout(() => setApplyMsg(''), 3000);
    if (onNotifyOwners) {
      onNotifyOwners({ grants: projOwnerGrants, actorUserId: userId,
        title: (userName || 'Someone') + ' applied Smart Targets as Official',
        detail: rows.length + ' store(s) — ' + metric.label + ' for ' + targetLabel,
        period: targetYM.ty + '-' + String(targetYM.tm).padStart(2, '0') }).catch(() => {});
    }
  };

  const model = useMemo(() => {
    const now = new Date();
    // Target the UPCOMING month; convert daily → monthly using that month's day count.
    const daysInMonth = planned.daysInMonth;
    const cutoff = isoOf(new Date(Date.now() - windowDays * 86400000));
    // The still-open business day (4am ABC cutover) is excluded from every learning/backtest
    // series below, not just clamped as an inclusive "today" boundary — a partial day would
    // otherwise dilute the T3W window (heaviest-weighted, 21 days) every time this panel is
    // opened mid-day, and a diluted number here can be one click ("Apply as Official") from
    // becoming next month's actual target.
    const openDay = businessDate();
    const openDayDate = new Date(openDay + 'T00:00:00');
    // Known-event exclusions: one-off days the owner marked to drop from LEARNING
    // (not from the backtest, which stays a raw method-accuracy measure).
    const exclByLoc = {};
    for (const loc of Object.keys(adjustments || {})) {
      const ex = adjustments[loc] && adjustments[loc].excludeDates;
      if (ex && ex.length) exclByLoc[loc] = new Set(ex);
    }
    // Two per-loc daily series: the short LEARNING window (baseline/peers/Smart)
    // and the long BACKTEST window (grading methods over many held-out periods).
    const byLoc = {};    // learning window
    const btByLoc = {};  // full backtest window
    for (const r of (hist || [])) {
      if (!r || !r.date || !r.loc) continue;
      const d = isoOf(r.date);
      if (d >= openDay) continue;
      const v = metric.daily(r);
      if (typeof v !== 'number' || isNaN(v) || v <= 0) continue;
      const loc = locNum(r.loc);
      if (!isStoreActive(loc)) continue; // a closed store gets no target and is not a peer
      const w = metric.weight ? metric.weight(r) : 1;
      const comps = r.comps; // FOB's per-component ratios (fobMonthly), undefined for every other metric
      (btByLoc[loc] = btByLoc[loc] || []).push({ d, v, w, comps });
      if (d >= cutoff && !(exclByLoc[loc] && exclByLoc[loc].has(d))) (byLoc[loc] = byLoc[loc] || []).push({ d, v, w, comps });
    }
    const ratio = !!metric.ratio;
    // Per-loc baseline + volume — used as peers. Monthly metrics use a robust daily
    // baseline; ratio metrics use the WEIGHTED level (Σ v·w / Σ w), never a mean.
    const baseByLoc = {};
    for (const loc of Object.keys(byLoc)) {
      if (ratio) {
        const pts = byLoc[loc].map(x => ({ value: x.v, weight: x.w }));
        const wl = weightedLevel(pts);
        baseByLoc[loc] = { baseline: wl.level, volume: pts.reduce((a, p) => a + (p.weight || 0), 0), loc };
      } else {
        const series = byLoc[loc].map(x => x.v);
        const rb = robustBaseline(series);
        baseByLoc[loc] = { baseline: rb.baseline, volume: series.reduce((a, b) => a + b, 0), loc };
      }
    }
    // Peers by state (FL vs OK kept separate).
    const peersByState = { fl: [], ok: [] };
    for (const loc of Object.keys(baseByLoc)) {
      const st = FL_LOCS.has(loc) ? 'fl' : 'ok';
      if (baseByLoc[loc].baseline != null) peersByState[st].push(baseByLoc[loc]);
    }
    // Backtest is for period-TOTAL metrics only (the projector×days bakeoff doesn't
    // apply to a weighted ratio level).
    const doBacktest = !!metric.monthly;
    const rows = Object.keys(byLoc).map(loc => {
      const entries = byLoc[loc].slice().sort((a, b) => a.d.localeCompare(b.d));
      const st = FL_LOCS.has(loc) ? 'fl' : 'ok';
      const peers = peersByState[st].filter(p => p.loc !== loc);
      const toMonthly = v => v == null ? null : (metric.monthly ? v * daysInMonth : v);
      const offInfo = officialInfo(loc);
      const official = offInfo.value;
      const adj = adjustments[loc] || {};
      const eventDelta = (metric.monthly && _isNum(adj.eventDelta)) ? adj.eventDelta : 0;
      const excludedManual = (adj.excludeDates || []).length;
      let smart, stretch, current, baseline, own, anchor, tierN, conf, excludedDays, n;
      let bt = { perMethod: {}, winner: null, folds: 0 };
      let components = null; // FOB's 6-component breakdown (metric.components only)

      if (ratio) {
        // WEIGHTED ratio target (labor %, speed). Primary = recency-weighted blend of
        // trailing weighted-levels (the "simple wins" analog), then a bounded nudge
        // toward the good-direction quartile of like-sized same-state peers.
        const dailyW = entries.map(x => ({ date: x.d, value: x.v, weight: x.w }));
        const wl = weightedLevel(entries.map(x => ({ value: x.v, weight: x.w })));
        const rec = weightedRecencyLevel(dailyW, { asOf: openDayDate });
        baseline = wl.level;
        own = _isNum(rec.level) ? rec.level : wl.level;                 // recency level
        const vol = entries.reduce((a, x) => a + (x.w || 0), 0);
        const pa = peerAnchor(peers, vol, { direction: metric.direction, band: 2 });
        anchor = pa.anchor; tierN = pa.tierN;
        smart = own == null ? null : blend(own, anchor, { closeGapFrac: 0.5, capFrac: 0.05, direction: metric.direction });
        stretch = own;                                                  // pre-nudge level (hover)
        const last28entries = entries.slice(-28);
        const last28 = last28entries.map(x => ({ value: x.v, weight: x.w }));
        current = weightedLevel(last28).level;
        n = wl.n; excludedDays = wl.excluded;
        const ratios = entries.map(x => x.v);
        const mean = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : null;
        const sd = ratios.length > 1 ? Math.sqrt(ratios.reduce((a, b) => a + (b - mean) ** 2, 0) / (ratios.length - 1)) : null;
        conf = confidence(n, mean ? Math.abs(sd / mean) : null);
        // Owner request (2026-09-14): split Smart/Current across metric.components
        // (FOB's 6 waste/variance lines), guaranteed by allocateShares' own
        // sum-to-1 construction to add back up to `smart`/`current` exactly.
        if (metric.components) {
          const compKeys = metric.components.map(c => c.key);
          const smartShares = allocateShares(entries, compKeys, weightedRecencyLevel, { asOf: openDayDate }).shares;
          const curShares = allocateShares(last28entries, compKeys, weightedLevel, {}).shares;
          components = {};
          for (const c of metric.components) {
            components[c.key] = {
              label: c.label,
              official: (() => { const o = smartOfficialComponent(ds, c.key, loc, planned); return _isNum(o) ? o : null; })(),
              smart: _isNum(smart) ? smart * smartShares[c.key] : null,
              current: _isNum(current) ? current * curShares[c.key] : null,
            };
          }
        }
      } else {
        const series = entries.map(x => x.v);
        const vol = series.reduce((a, b) => a + b, 0);
        const r = computeSmartTarget(series, peers, { direction: metric.direction, volume: vol, capFrac: 0.08, band: 2 });
        // Recent run-rate ("Current"): mean of the last 28 daily values.
        const last28 = series.slice(-28);
        const curDaily = last28.length ? last28.reduce((a, b) => a + b, 0) / last28.length : null;
        current = toMonthly(curDaily);
        // PRIMARY Smart = median of the three simple projections (proven family).
        // Falls back to the peer-anchored computeSmartTarget only if the simple
        // family can't compute (too-thin history).
        const learnSeries = entries.map(x => ({ date: x.d, value: x.v }));
        const primary = medianProject(learnSeries, { asOf: openDayDate, targetDays: daysInMonth });
        smart = _isNum(primary) ? primary : toMonthly(r.smart);
        if (_isNum(smart) && eventDelta) smart += eventDelta;   // known-event adjustment
        stretch = toMonthly(r.smart);
        baseline = toMonthly(r.baseline); own = toMonthly(r.own); anchor = toMonthly(r.anchor);
        tierN = r.tierN; conf = r.confidence; excludedDays = r.excludedDays; n = r.n;
        // Scoreboard: which projection method fits THIS store best on held-out
        // history — over the LONG backtest window for many folds.
        const btSeries = (btByLoc[loc] || []).slice().sort((a, b) => a.d.localeCompare(b.d)).map(x => ({ date: x.d, value: x.v }));
        bt = backtestProjectors(btSeries, PROJECTORS, { periodDays: BT_PERIOD, folds: BT_FOLDS });
      }
      // vs Official — sign is direction-aware (below official is GOOD for 'lower').
      const vsOff = (smart != null && official > 0) ? (smart / official - 1) * 100 : null;
      const vsGood = vsOff == null ? null : (metric.direction === 'lower' ? vsOff <= 0 : vsOff >= 0);
      const ownerMape = bt.perMethod.owner ? bt.perMethod.owner.mape : null;
      return { loc, smart, stretch, current, official: official != null ? official : null, officialTemp: offInfo.temporary, officialAlt: offInfo.alt, vsOff, vsGood,
        confidence: conf, excludedDays, n, baseline, anchor, own, tierN, components,
        eventDelta, excludedManual, adjNote: adj.note || '',
        winner: bt.winner, btFolds: bt.folds, btPerMethod: bt.perMethod, ownerMape };
    }).filter(r => r.smart != null);
    // Sort largest-first for totals; best-first (ascending) for 'lower' ratio metrics.
    rows.sort((a, b) => metric.direction === 'lower' ? (a.smart || 0) - (b.smart || 0) : (b.smart || 0) - (a.smart || 0));
    // Aggregate win-tally across stores (how often each method wins).
    const tally = {}; let scored = 0;
    for (const r of rows) { if (r.winner) { tally[r.winner] = (tally[r.winner] || 0) + 1; scored++; } }
    // Per-loc daily series ({date,value}) over the LONG backtest window, reused by
    // the async forecast-model (diagnostic) backtest so it grades on the same basis.
    const seriesByLoc = {};
    for (const loc of Object.keys(btByLoc)) seriesByLoc[loc] = btByLoc[loc].slice().sort((a, b) => a.d.localeCompare(b.d)).map(x => ({ date: x.d, value: x.v }));
    return { rows, daysInMonth, tally, scored, doBacktest, seriesByLoc };
  }, [hist, metricKey, windowDays, ds, adjustments, appliedOff, laborBasis]);

  // When the learning window/metric changes the series changes, so any computed
  // forecast-model backtest is stale — drop it and its cache.
  useEffect(() => { setModelBt({}); setShowModels(false); fcCache.current.clear(); }, [metricKey, windowDays, hist]);

  // Daily forecasts for (loc, date) from the forecast engine, cached. Causal:
  // forecastModels uses LY + trailing same-DOW actuals up to `date` only.
  const fcModelsFor = (loc, iso) => {
    const key = loc + '|' + iso;
    let m = fcCache.current.get(key);
    if (!m) {
      let res = null;
      try { res = forecastModels(loc, new Date(iso + 'T00:00:00'), ds, settings || DEF_SETTINGS); } catch { res = null; }
      m = {};
      if (res && res.allModels) for (const x of res.allModels) if (typeof x.forecast === 'number') m[x.key] = x.forecast;
      fcCache.current.set(key, m);
    }
    return m;
  };

  // Fold the forecast-engine models into the per-store scoreboard. Async + chunked
  // so the UI stays responsive; where a store lacks daily history (ds.laborRows),
  // a model simply doesn't score (shown as no-data rather than a fake number).
  const runModelBacktest = async () => {
    setShowModels(true);
    if (modelBusy || !model.seriesByLoc) return;
    setModelBusy(true);
    await new Promise(r => setTimeout(r, 12)); // let the spinner paint
    const out = {}; const locs = Object.keys(model.seriesByLoc); let i = 0;
    for (const loc of locs) {
      const fcProj = FCAST_MODELS.map(fm => ({ key: fm.key, name: fm.name, project: (s, o) => {
        const end = new Date(o.asOf); end.setDate(end.getDate() + o.targetDays);
        let sum = 0, n = 0; const d = new Date(o.asOf);
        while (d < end) { const v = fcModelsFor(loc, isoOf(d))[fm.key]; if (typeof v === 'number' && v > 0) { sum += v; n++; } d.setDate(d.getDate() + 1); }
        return n ? sum * (o.targetDays / n) : null; // scale up if some days had no forecast
      } }));
      out[loc] = backtestProjectors(model.seriesByLoc[loc], [...PROJECTORS, ...fcProj], { periodDays: BT_PERIOD, folds: BT_FOLDS });
      if (++i % 4 === 0) await new Promise(r => setTimeout(r, 0)); // yield to keep UI live
    }
    setModelBt(out); setModelBusy(false);
  };

  // Effective scoreboard: swap in the fuller (incl. forecast models) result per loc
  // once it's computed. Falls back to the instant 3-method backtest otherwise.
  const useModels = showModels && Object.keys(modelBt).length > 0;
  const methodsMeta = useModels ? ALL_META : PROJECTORS;
  const shownRaw = model.rows.filter(r => activeLocs === null || activeLocs.has(locNum(r.loc)));
  const shownDefaultOrder = shownRaw.map(r => { const mb = modelBt[r.loc]; return (useModels && mb) ? { ...r, winner: mb.winner, btPerMethod: mb.perMethod, btFolds: mb.folds } : r; });
  const shown = sortSmartRows(shownDefaultOrder, sortKey, sortDir);

  const selStyle = { fontSize: 10, padding: '3px 7px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', colorScheme: 'dark', cursor: 'pointer' };
  const th = { padding: '6px 9px', fontSize: 8.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--text3)', borderBottom: '.5px solid var(--bdr)', whiteSpace: 'nowrap', textAlign: 'right', background: 'var(--surf2)', position: 'sticky', top: 0 };
  const td = { padding: '5px 9px', fontSize: 11, borderBottom: '.5px solid var(--bdr)', whiteSpace: 'nowrap', textAlign: 'right', fontFamily: 'var(--mono)' };
  // Sortable header cell (owner request, 2026-09-14). `key` matches
  // smartTargetsSortValue's keys; clicking toggles asc/desc, an arrow marks the
  // active column. `extraStyle` lets a header keep its own alignment (Store is
  // left-aligned, Conf/Best-fit are centered) while still picking up the sort
  // cursor/click behavior uniformly.
  const sortArrow = key => sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
  const Th = (key, label, extraStyle, extraTitle) => h('th', {
    style: { ...th, ...extraStyle, cursor: 'pointer', userSelect: 'none' },
    title: (extraTitle ? extraTitle + ' · ' : '') + 'Click to sort',
    onClick: () => toggleSort(key),
  }, label + sortArrow(key));

  // Known-event editor: open with the store's current adjustment, save to Supabase.
  const openEditor = loc => {
    const a = adjustments[locNum(loc)] || {};
    setEditDraft({ excludeText: (a.excludeDates || []).join(', '), eventDelta: a.eventDelta || '', note: a.note || '' });
    setAdjMsg(''); setEditLoc(locNum(loc));
  };
  const saveEditor = async () => {
    const loc = editLoc, d = editDraft || {};
    const excludeDates = String(d.excludeText || '').split(/[\s,]+/).map(s => s.trim()).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s));
    const eventDelta = metric.monthly ? (parseFloat(d.eventDelta) || 0) : 0;
    const note = (d.note || '').trim();
    setAdjMsg('Saving…');
    const res = await saveSmartTargetAdjustment(loc, metricKey, { excludeDates, eventDelta, note });
    if (res.errors && res.errors.length) { setAdjMsg('⚠ ' + res.errors[0]); return; }
    setAdjustments(p => { const n = { ...p }; if (!excludeDates.length && !eventDelta && !note) delete n[locNum(loc)]; else n[locNum(loc)] = { excludeDates, eventDelta, note }; return n; });
    setEditLoc(null); setEditDraft(null); setAdjMsg('');
  };
  const eventFmt = v => (v > 0 ? '+' : '−') + metric.fmt(Math.abs(v));
  const fld = { width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '6px 8px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 6, color: 'var(--text)', colorScheme: 'dark' };
  const editorModal = !editLoc ? null : div({ style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 470, display: 'flex', alignItems: 'center', justifyContent: 'center' }, onClick: () => { setEditLoc(null); setEditDraft(null); } },
    div({ onClick: e => e.stopPropagation(), style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 12, width: 'min(440px, 92vw)', padding: 16, boxShadow: '0 12px 48px rgba(0,0,0,.5)' } },
      div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', marginBottom: 2 } }, 'Known-event adjustment'),
      div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 12 } }, storeNm(editLoc) + ' · #' + editLoc + ' · ' + metric.label.split(' ')[0]),
      div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text2)', marginBottom: 4 } }, 'Exclude one-off days'),
      div({ style: { fontSize: 8.5, color: 'var(--text3)', marginBottom: 5 } }, 'ISO dates (YYYY-MM-DD), comma/space separated — dropped from the learning history so a holiday, outage, or remodel day never biases the target.'),
      h('textarea', { value: (editDraft && editDraft.excludeText) || '', onChange: e => setEditDraft(d => ({ ...(d || {}), excludeText: e.target.value })), placeholder: '2026-07-04, 2026-05-27', rows: 2, style: { ...fld, fontFamily: 'var(--mono)', resize: 'vertical' } }),
      metric.monthly ? div({ style: { marginTop: 12 } },
        div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text2)', marginBottom: 4 } }, 'Event delta (± added to the projected total)'),
        div({ style: { fontSize: 8.5, color: 'var(--text3)', marginBottom: 5 } }, 'A signed known-event amount added to the target (e.g. 8000 for a local event, -5000 for a road closure).'),
        h('input', { type: 'number', value: (editDraft && editDraft.eventDelta) || '', onChange: e => setEditDraft(d => ({ ...(d || {}), eventDelta: e.target.value })), placeholder: '0', style: { ...fld, fontFamily: 'var(--mono)' } })) : null,
      div({ style: { marginTop: 12 } },
        div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text2)', marginBottom: 4 } }, 'Note (optional)'),
        h('input', { value: (editDraft && editDraft.note) || '', onChange: e => setEditDraft(d => ({ ...(d || {}), note: e.target.value })), placeholder: 'Reason / context', style: fld })),
      div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 14 } },
        span({ style: { fontSize: 10, color: 'var(--text3)', flex: 1 } }, adjMsg),
        btn({ onClick: () => setEditDraft({ excludeText: '', eventDelta: '', note: '' }), title: 'Clear all fields (Save then removes the override)', style: { padding: '5px 10px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text3)', fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Clear'),
        btn({ onClick: () => { setEditLoc(null); setEditDraft(null); }, style: { padding: '5px 10px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Cancel'),
        btn({ onClick: saveEditor, style: { padding: '5px 14px', borderRadius: 6, border: '1px solid var(--amber)', background: 'var(--amber)', color: '#111', fontSize: 11, fontWeight: 800, cursor: 'pointer' } }, 'Save'))));

  // Tooltip for the Best-fit cell: each method's backtested MAPE, winner first.
  const btTitle = r => {
    if (!r.btFolds) return 'Not enough completed 28-day periods to backtest yet';
    const parts = methodsMeta.map(p => { const m = r.btPerMethod[p.key]; return m ? `${p.name}: ${m.mape}% MAPE (n=${m.n})` : `${p.name}: —`; });
    return `Best fit over ${r.btFolds} held-out 28-day period(s):\n` + parts.join('\n');
  };
  const showAltLabor = metric.key === 'laborpct' && laborBasis === 'both';
  // Apply always writes the MONTHLY Crew Labor % target (monthly_targets). When the yearly labor % is on screen, the
  // button says so, so nobody thinks they are setting the yearly figure (owner chose a label over disabling, 2026-12-17).
  const applyToMonthlyCrew = metric.key === 'laborpct' && laborBasis !== 'monthly';
  const APPLY_MONTHLY_NOTE = 'Applies to the monthly Crew Labor % target, not the yearly Labor % shown here.';
  const anyTemp = model.rows.some(r => r.officialTemp);
  const officialLabel = metric.key === 'laborpct' ? (laborBasis === 'yearly' ? 'Official (yearly labor %)' : laborBasis === 'both' ? 'Official (monthly crew)' : 'Official') : 'Official';
  const row = r => h('tr', { key: r.loc, title: (metric.ratio
      ? `Smart = recency-weighted trailing level ${metric.fmt(r.own)} nudged toward peer best-quartile ${metric.fmt(r.anchor)} (${r.tierN} like-sized peers) · full-window weighted level ${metric.fmt(r.baseline)}`
      : `Smart = median of simple methods · peer-stretch target ${metric.fmt(r.stretch)} · baseline ${metric.fmt(r.baseline)} · own-trajectory ${metric.fmt(r.own)} · peer anchor ${metric.fmt(r.anchor)} (${r.tierN} like-sized peers)`)
      + ` · ${r.n} days, ${r.excludedDays} anomalies excluded`
      + (metric.components && r.components ? ('\nComponents (sum to Smart): ' + metric.components.map(c => `${c.label} ${metric.fmt(r.components[c.key] && r.components[c.key].smart)}`).join(' · ')) : '') },
    h('td', { style: { ...td, textAlign: 'left', fontWeight: 600, fontFamily: 'inherit' } }, storeNm(r.loc) + ' ', span({ style: { color: 'var(--text3)', fontWeight: 400, fontSize: 9 } }, '#' + locNum(r.loc))),
    h('td', { style: td }, metric.fmt(r.official),
      // Read from the resolver's own temporary flag, never from label text.
      r.officialTemp ? h('span', { 'data-temporary-target': '1', title: TEMP_NOTE, style: TEMP_BADGE }, 'temp') : null),
    showAltLabor ? h('td', { 'data-labor-yearly': '1', style: { ...td, color: 'var(--text2)' } }, metric.fmt(r.officialAlt)) : null,
    h('td', { style: { ...td, fontWeight: 800, color: 'var(--amber)' } }, metric.fmt(r.smart)),
    // Owner request (2026-09-14): the 6 FOB components, in Smart-target order.
    // allocateShares (engine/smart-targets.js) guarantees these sum to r.smart
    // exactly -- not approximately -- by normalizing against the ACTUAL sum of
    // the per-component levels it computes, never against r.smart itself.
    ...(metric.components ? metric.components.map(c => h('td', { key: c.key, style: { ...td, color: 'var(--text2)' }, title: c.label + ' — official ' + metric.fmt(r.components && r.components[c.key] && r.components[c.key].official) + ' · current ' + metric.fmt(r.components && r.components[c.key] && r.components[c.key].current) }, metric.fmt(r.components && r.components[c.key] && r.components[c.key].smart))) : []),
    h('td', { style: td }, metric.fmt(r.current)),
    h('td', { style: { ...td, fontWeight: 700, color: r.vsGood == null ? 'var(--text3)' : r.vsGood ? '#10b981' : '#ef4444' } }, r.vsOff == null ? '—' : (r.vsOff >= 0 ? '+' : '') + r.vsOff.toFixed(2) + '%'),
    model.doBacktest ? h('td', { style: { ...td, textAlign: 'center', fontFamily: 'inherit' }, title: btTitle(r) },
      r.winner
        ? span(null, span({ style: { fontSize: 8.5, fontWeight: 800, padding: '1px 6px', borderRadius: 99, background: r.winner === PRIMARY_KEY ? 'rgba(245,188,0,.16)' : 'var(--surf3)', color: r.winner === PRIMARY_KEY ? 'var(--amber)' : 'var(--text2)' } }, METH_SHORT[r.winner] || r.winner),
            r.btPerMethod[r.winner] ? span({ style: { color: 'var(--text3)', fontSize: 9, marginLeft: 5 } }, r.btPerMethod[r.winner].mape + '%') : null)
        : span({ style: { color: 'var(--text3)', fontSize: 9 } }, '—')) : null,
    h('td', { style: { ...td, textAlign: 'center' } }, span({ style: { fontSize: 8.5, fontWeight: 700, padding: '1px 6px', borderRadius: 99, background: confColor(r.confidence) + '22', color: confColor(r.confidence) } }, r.confidence)),
    h('td', { style: { ...td, color: r.excludedDays ? '#f59e0b' : 'var(--text3)' } }, r.excludedDays ? r.excludedDays + ' excl' : '—'),
    // Known-event adjustment — click to edit (exclude one-off days / add event delta).
    h('td', { style: { ...td, textAlign: 'center', cursor: 'pointer' }, onClick: () => openEditor(r.loc), title: (r.adjNote ? r.adjNote + ' · ' : '') + 'Click to add/edit a known-event adjustment (exclude one-off days, add event ±)' },
      (r.eventDelta || r.excludedManual)
        ? span({ style: { fontSize: 8.5, fontWeight: 800, padding: '1px 6px', borderRadius: 99, background: 'rgba(245,188,0,.16)', color: 'var(--amber)' } },
            (r.eventDelta ? eventFmt(r.eventDelta) : '') + (r.eventDelta && r.excludedManual ? ' · ' : '') + (r.excludedManual ? r.excludedManual + 'd' : ''))
        : span({ style: { fontSize: 12, color: 'var(--text3)', fontWeight: 700 } }, '＋')),
    // Apply-as-Official (per store) -- the column exists only for someone who may apply. The
    // source/who/when line (data-smart-source) shows for what is already official from Smart Targets.
    showApply ? h('td', { style: { ...td, textAlign: 'center', fontFamily: 'inherit' } },
      (appliedOff[locNum(r.loc)] != null || provFor(r.loc))
        ? span({ 'data-smart-source': '1', style: { fontSize: 8.5, fontWeight: 800, color: '#10b981', whiteSpace: 'nowrap' }, title: 'Applied to ' + targetLabel + ' official' + (provFor(r.loc) ? ' ' + provText(provFor(r.loc)) : '') },
            '✓ ' + (provFor(r.loc) ? provText(provFor(r.loc)) : 'Applied'))
        : btn({ onClick: () => applyOfficial([r]), disabled: r.smart == null || applyBusy,
            title: applyToMonthlyCrew ? 'Set this store’s Smart number as the monthly Crew Labor % target for ' + targetLabel + '. ' + APPLY_MONTHLY_NOTE : 'Set this store’s Smart number as the official target for ' + targetLabel,
            'data-apply-monthly-crew': applyToMonthlyCrew ? '1' : undefined,
            style: { padding: '1px 8px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--amber)', fontSize: 9, fontWeight: 700, cursor: r.smart != null && !applyBusy ? 'pointer' : 'default' } }, applyToMonthlyCrew ? '→ Monthly crew' : '→ Official')) : null);

  const csvCell = c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
  // CSV numeric formatter — ratio metrics keep precision (labor % as decimal, OEPE
  // to 1 dp) rather than rounding a 0.21 to 0.
  const csvNum = v => v == null ? '' : (metric.ratio ? +v.toFixed(4) : Math.round(v));
  const exportCSV = () => {
    const lvlLabel = metric.monthly ? '(mo)' : '(level)';
    const compCols = metric.components ? metric.components.flatMap(c => [c.label + ' Official', c.label + ' Smart', c.label + ' Current']) : [];
    const cols = ['Store', 'NSN', officialLabel, ...(showAltLabor ? ['Official (yearly labor %)'] : []), 'Smart', ...compCols, 'Current', 'vs Official %', 'Best-fit method', 'Best-fit MAPE %', 'Confidence', 'Anomalies excluded', 'Baseline ' + lvlLabel, 'Peer anchor ' + lvlLabel, 'Event delta', 'Days excluded (manual)', 'Days', 'Lookback days', 'Target month'];
    const lines = [cols.map(csvCell).join(',')];
    for (const r of shown) {
      const compVals = metric.components ? metric.components.flatMap(c => { const cc = r.components && r.components[c.key]; return [csvNum(cc && cc.official), csvNum(cc && cc.smart), csvNum(cc && cc.current)]; }) : [];
      lines.push([storeNm(r.loc), locNum(r.loc), csvNum(r.official), ...(showAltLabor ? [csvNum(r.officialAlt)] : []), csvNum(r.smart), ...compVals, csvNum(r.current), r.vsOff == null ? '' : r.vsOff.toFixed(1), r.winner ? (METH_NAME[r.winner] || r.winner) : '', (r.winner && r.btPerMethod[r.winner]) ? r.btPerMethod[r.winner].mape : '', r.confidence, r.excludedDays, csvNum(r.baseline), csvNum(r.anchor), r.eventDelta || '', r.excludedManual || '', r.n, windowDays, targetLabel].map(csvCell).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `smart-targets-${metricKey}-${targetLabel.replace(/\s+/g, '_')}-exported-${new Date().toISOString().slice(0,10)}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const printReport = () => {
    const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const rowsHtml = shown.map(r => `<tr><td>${esc(storeNm(r.loc))} <span class="m">#${esc(locNum(r.loc))}</span></td><td class="n">${esc(metric.fmt(r.official))}${r.officialTemp ? ' (temporary)' : ''}</td>${showAltLabor ? `<td class="n">${esc(metric.fmt(r.officialAlt))}</td>` : ''}<td class="n b">${esc(metric.fmt(r.smart))}</td><td class="n">${esc(metric.fmt(r.current))}</td><td class="n ${r.vsGood == null ? '' : r.vsGood ? 'up' : 'dn'}">${r.vsOff == null ? '—' : (r.vsOff >= 0 ? '+' : '') + r.vsOff.toFixed(2) + '%'}</td><td class="c">${esc(r.confidence)}</td><td class="n">${r.excludedDays || 0}</td></tr>`).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Smart Targets — ${esc(targetLabel)}</title>
      <style>body{font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#111;margin:26px;font-size:12px}
      h1{font-size:17px;margin:0 0 2px}.sub{color:#666;font-size:11px;margin-bottom:14px}
      table{width:100%;border-collapse:collapse}th{text-align:right;font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:#666;border-bottom:2px solid #f5bc00;padding:6px 8px}th:first-child{text-align:left}
      td{padding:5px 8px;border-bottom:1px solid #eee}td.n{text-align:right;font-variant-numeric:tabular-nums}td.b{font-weight:800}td.c{text-align:center}td.up{color:#158a3a;font-weight:700}td.dn{color:#c0392b;font-weight:700}.m{color:#999;font-size:10px}
      @media print{body{margin:0}}</style></head><body>
      <h1>Smart Targets — ${esc(metric.label)}</h1>
      <div class="sub">Recommended target for <b>${esc(targetLabel)}</b> · learned from a ${windowDays}-day lookback · ${shown.length} stores · generated ${esc(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}</div>
      <table><thead><tr><th>Store</th><th>${esc(officialLabel)}</th>${showAltLabor ? '<th>Official (yearly labor %)</th>' : ''}<th>Smart</th><th>Current</th><th>vs Official</th><th style="text-align:center">Conf</th><th>Anomalies</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      </body></html>`;
    // Sous Chef rollout, 2026-12-10 — opt-in Share button (printHtml's own opts.share) so this
    // scoped (store/patch/state) Smart Targets report can be shared directly, not just printed.
    printHtml(html, { share: { title: `Smart Targets — ${metric.label} — ${targetLabel}` } });
  };

  const OUTER = embedded ? { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } : { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.82)', zIndex: 460, display: 'flex', flexDirection: 'column', paddingTop: 20 };
  const CARD = embedded ? { flex: 1, minHeight: 0, background: 'var(--surf)', width: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' } : { flex: 1, background: 'var(--surf)', maxWidth: 1080, margin: '0 auto', width: 'calc(100% - 24px)', borderRadius: 'var(--rl) var(--rl) 0 0', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 -8px 40px rgba(0,0,0,.4)' };
  if (gapMode) {
    return div({ style: OUTER },
      !embedded && div({ style: { flex: '0 0 20px', cursor: 'pointer' }, onClick: onClose }),
      div({ style: CARD }, h(GapTargetsSection, { ds, canEditTargets, canEditGapRules, userId, userName, onBack: () => setGapMode(false) })));
  }
  return div({ style: OUTER },
    !embedded && div({ style: { flex: '0 0 20px', cursor: 'pointer' }, onClick: onClose }),
    div({ style: CARD },
      // Header
      div({ style: { padding: '10px 16px', borderBottom: '.5px solid var(--bdr)', flexShrink: 0, background: 'var(--surf2)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
        span({ style: { fontSize: 18 } }, '🧭'),
        div({ style: { flex: 1 } },
          div({ style: { fontSize: 14, fontWeight: 800, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, 'Smart Targets',
            span({ style: { fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: 'rgba(245,188,0,.15)', color: 'var(--amber)' } }, 'Target: ' + targetLabel),
            h(InfoIcon, { articleKey: 'smart_targets' })),
          div({ style: { fontSize: 9, color: 'var(--text3)' } }, metric.ratio
            ? 'Recommended ' + metric.label.split(' ')[0].toLowerCase() + ' target = recency-weighted, ' + (metric.key === 'oepe' ? 'car' : 'sales') + '-weighted trailing level (Σ value·weight / Σ weight — never an average of daily ratios), nudged toward the best quartile of like-sized same-state peers. Lower is better. Hover a row for the build-up.'
            : 'Recommended monthly ' + (metric.label.split(' ')[0].toLowerCase()) + ' target for ' + targetLabel + ' = median of three simple trailing methods (T3M/T6W/T3W · recent 3-wk · 3-mo avg) — the family a 27-store backtest proved beats every engineered model. Hover a row for the peer-stretch build-up.')),
        div({ 'data-smart-basis': '1', style: { flexBasis: '100%', fontSize: 9, color: 'var(--text3)', order: 9 } }, smartBasisNote(metricKey, planned, salesSrc, { laborBasis })),
        metricKey === 'laborpct' ? div({ 'data-labor-basis': '1', style: { flexBasis: '100%', order: 9, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 10, color: 'var(--text3)' } },
          span({ style: { fontWeight: 700, color: 'var(--text2)' } }, 'Labor target:'),
          ...[['monthly', 'Monthly crew'], ['yearly', 'Yearly labor %'], ['both', 'Both']].map(([k, lbl]) => h('button', { key: k, type: 'button', 'data-labor-basis-opt': k, 'aria-pressed': laborBasis === k, onClick: () => setLaborBasis(k),
            style: { padding: '2px 9px', borderRadius: 99, border: '1px solid ' + (laborBasis === k ? 'var(--amber)' : 'var(--bdr)'), background: laborBasis === k ? 'rgba(245,188,0,.16)' : 'var(--surf)', color: laborBasis === k ? 'var(--amber)' : 'var(--text2)', fontSize: 10, fontWeight: 700, cursor: 'pointer' } }, lbl)),
          span({ 'data-labor-basis-note': '1' }, LABOR_BASIS_NOTE)) : null,
        anyTemp ? div({ 'data-temporary-note': '1', style: { flexBasis: '100%', order: 9, fontSize: 10, color: 'var(--amber)' } }, 'Rows marked temp show the yearly value of the same target because that month\'s monthly targets are not loaded yet. The marker goes away once they are.') : null,
        h('select', { value: metricKey, onChange: e => setMetricKey(e.target.value), style: selStyle },
          ...METRICS.map(m => h('option', { key: m.key, value: m.key }, m.label))),
        h('select', { value: [60, 90, 180].includes(windowDays) ? windowDays : 'custom', onChange: e => setWindowDays(e.target.value === 'custom' ? 120 : +e.target.value), title: 'Lookback: how far back to learn from', style: selStyle },
          h('option', { value: 60 }, 'Lookback 60d'), h('option', { value: 90 }, 'Lookback 90d'), h('option', { value: 180 }, 'Lookback 180d'),
          h('option', { value: 'custom' }, 'Custom…')),
        ![60, 90, 180].includes(windowDays) && h('input', {
          type: 'number', min: 7, max: 730, value: windowDays,
          onChange: e => setWindowDays(Math.max(7, Math.min(730, +e.target.value || 90))),
          title: 'Custom lookback, in days (7-730)', style: { ...selStyle, width: 72 },
        }),
        h('select', { value: scope, onChange: e => setScope(e.target.value), style: selStyle },
          h('option', { value: 'all' }, 'All Stores'), h('option', { value: 'fl' }, 'Florida'), h('option', { value: 'ok' }, 'Oklahoma'),
          h('optgroup', { label: '— Patches —' }, ...Object.entries(supervisorGroups() || {}).map(([n, l]) => h('option', { key: n, value: '__patch__' + n }, n.split(' ')[0] + ' Patch (' + l.length + ')'))),
          h('optgroup', { label: '— Florida —' }, ...ALL_LOCS.filter(l => FL_LOCS.has(l)).sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])).map(l => h('option', { key: l, value: l }, STORE_NAMES[l]))),
          h('optgroup', { label: '— Oklahoma —' }, ...ALL_LOCS.filter(l => !FL_LOCS.has(l)).sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])).map(l => h('option', { key: l, value: l }, STORE_NAMES[l])))),
        (!showBacktest && showApply) ? btn({ onClick: () => { if (window.confirm('Apply the Smart ' + metric.label.split(' ')[0] + ' target as the ' + (applyToMonthlyCrew ? 'monthly Crew Labor %' : 'OFFICIAL') + ' target for ' + targetLabel + ' across ' + shown.length + ' shown store(s)? This writes monthly_targets and feeds Projections.' + (applyToMonthlyCrew ? ' ' + APPLY_MONTHLY_NOTE : ''))) applyOfficial(shown); }, disabled: !shown.length || applyBusy,
            title: 'Write the Smart number to the official monthly_targets for ' + targetLabel + ' (all shown stores)' + (applyToMonthlyCrew ? '. ' + APPLY_MONTHLY_NOTE : ''),
            'data-apply-all-monthly-crew': applyToMonthlyCrew ? '1' : undefined,
            style: { padding: '3px 10px', borderRadius: 6, border: '1px solid var(--amber)', background: applyBusy ? 'var(--surf)' : 'rgba(245,188,0,.14)', color: 'var(--amber)', fontSize: 11, fontWeight: 700, cursor: shown.length && !applyBusy ? 'pointer' : 'default' } }, applyToMonthlyCrew ? '✓ Apply to monthly crew target' : '✓ Apply as Official') : null,
        applyMsg ? span({ style: { fontSize: 10, fontWeight: 600, color: applyMsg.startsWith('⚠') ? '#ef4444' : '#10b981' } }, applyMsg) : null,
        btn({ onClick: showBacktest ? exportBacktestCSV : exportCSV, disabled: showBacktest ? !backtestShown.length : !shown.length, title: 'Download CSV', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: (showBacktest ? backtestShown.length : shown.length) ? 'pointer' : 'default' } }, '⬇ CSV'),
        !showBacktest && btn({ onClick: printReport, disabled: !shown.length, title: 'Print / PDF', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: shown.length ? 'pointer' : 'default' } }, '🖨 Print'),
        // Owner request (2026-09-14): how has Smart performed this year vs
        // actuals AND vs the loaded (Official) targets. Off by default --
        // fetches a full year of history on first click, not on every open.
        btn({ onClick: () => setShowBacktest(v => !v), title: showBacktest ? 'Back to live targets' : 'See how Smart would have performed this year, per month, vs real actuals and vs the Official target that was loaded at the time', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid ' + (showBacktest ? 'var(--amber)' : 'var(--bdr)'), background: showBacktest ? 'rgba(245,188,0,.14)' : 'var(--surf)', color: showBacktest ? 'var(--amber)' : 'var(--text2)', fontSize: 11, fontWeight: 700, cursor: 'pointer' } }, showBacktest ? '✕ Exit Backtest' : '📊 Backtest (YTD)'),
        btn({ 'data-gap-open': '1', onClick: () => setGapMode(true), title: 'Proposed 2027 Daily targets for Avg Check, T-Red A/B, POS Overring, Cash O/S, Drawer Opens and Promo, with a peer comparison', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, '2027 Daily targets'),
        !embedded && btn({ className: 'btn btn-sm', style: { color: 'var(--text3)' }, onClick: onClose }, '✕')),

      // Body
      div({ style: { flex: 1, overflowY: 'auto', padding: '12px 16px' } },
        showBacktest
          ? (btLoading
            ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12 } }, 'Loading a full year of ' + metric.label.split(' ')[0].toLowerCase() + ' history…')
            : !backtestMonths.length
            ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12 } }, 'No completed calendar months yet this year to backtest.')
            : !backtestShown.length
            ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12 } },
                'No leak-free store-months for ' + metric.label + ' in ' + new Date().getFullYear() + '. This metric\'s source stream may not reach back that far (e.g. Daily Glimpse starts 2026-07-01), or there isn\'t enough trailing history before the earliest month to compute a Smart number.')
            : div(null,
                div({ style: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 10, padding: '8px 11px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, fontSize: 10 } },
                  span({ style: { fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--text3)', fontSize: 9 } }, backtestSummary.n + ' store-month(s)'),
                  span(null, span({ style: { color: 'var(--text3)' } }, 'Smart MAPE '), span({ style: { fontWeight: 800, color: 'var(--amber)' } }, btPct(backtestSummary.smartMape))),
                  backtestSummary.comparable
                    ? span(null, span({ style: { color: 'var(--text3)' } }, 'Official MAPE '), span({ style: { fontWeight: 800, color: 'var(--text)' } }, btPct(backtestSummary.officialMape)))
                    : null,
                  backtestSummary.comparable
                    ? span({ style: { marginLeft: 'auto', color: 'var(--text3)' } }, 'Smart closer in ' + backtestSummary.smartWins + '/' + backtestSummary.comparable + ' · Official closer in ' + backtestSummary.offWins + '/' + backtestSummary.comparable + (backtestSummary.ties ? ' · ' + backtestSummary.ties + ' tied' : ''))
                    : span({ style: { marginLeft: 'auto', color: 'var(--text3)' } }, 'No historical Official target on file for this metric/period — showing Smart vs Actual only')),
                div({ style: { background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'auto' } },
                  h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                    h('thead', null, h('tr', null,
                      h('th', { style: { ...th, textAlign: 'left' } }, 'Store'),
                      h('th', { style: th }, 'Month'),
                      h('th', { style: th, title: 'What Smart would have recommended as of that month\'s first day — leak-free, using only data available before then' }, 'Smart (as-of)'),
                      h('th', { style: th, title: 'The real actual for that month' }, 'Actual'),
                      h('th', { style: th, title: 'The real Official target that was loaded/approved for that store and month (monthly_targets, or the yearly/default fallback where no monthly history exists)' }, 'Official (as-loaded)'),
                      h('th', { style: th, title: 'Smart vs Actual, signed % — green when Smart was the closer call' }, 'Smart err %'),
                      h('th', { style: th, title: 'Official vs Actual, signed % — green when Official was the closer call' }, 'Official err %'))),
                    h('tbody', null, ...backtestShown.map(backtestRow))))))
          : loading
          ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12 } }, 'Loading ' + metric.label.split(' ')[0].toLowerCase() + ' history…')
          : !shown.length
          ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12 } },
              metric.ratio
                ? 'No ' + metric.label.split(' ')[0].toLowerCase() + ' history in the selected window. This metric reads Daily Glimpse (daily_glimpse_daily) — load it to populate.'
                : 'No sales history in the selected window. Smart Targets needs daily sales (qsr_daily_activity) loaded.')
          : div(null,
            // Aggregate scoreboard: how often each method wins across shown stores.
            model.doBacktest && shown.some(r => r.winner)
              ? div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10, padding: '8px 11px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
                  span({ style: { fontSize: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--text3)' } }, 'Method scoreboard'),
                  ...methodsMeta.map(p => { const shownWins = shown.filter(r => r.winner === p.key).length; return span({ key: p.key, title: METH_NAME[p.key], style: { fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 5 } },
                    span({ style: { fontWeight: 700, color: p.key === PRIMARY_KEY ? 'var(--amber)' : 'var(--text2)' } }, p.name),
                    span({ style: { fontWeight: 800, fontFamily: 'var(--mono)', padding: '1px 7px', borderRadius: 99, background: p.key === PRIMARY_KEY ? 'rgba(245,188,0,.16)' : 'var(--surf3)', color: p.key === PRIMARY_KEY ? 'var(--amber)' : 'var(--text)' } }, shownWins)); }),
                  useModels
                    ? span({ style: { fontSize: 8.5, color: 'var(--text3)', marginLeft: 'auto' } }, 'wins per store · lowest backtested MAPE · diagnostic models included')
                    : btn({ onClick: runModelBacktest, disabled: modelBusy, title: 'Fold the engineered models (Composite/Momentum/Regression/Ensemble) into the backtest for diagnosis. They lost 0-for-27 to the simple family for monthly sales but are preserved here. Needs daily labor history; runs in the background.', style: { marginLeft: 'auto', padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 10, fontWeight: 700, cursor: modelBusy ? 'default' : 'pointer' } }, modelBusy ? 'Running models…' : '＋ Diagnostic models'))
              : null,
            div({ style: { background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'auto' } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                h('thead', null, h('tr', null,
                  Th('store', 'Store', { textAlign: 'left' }),
                  Th('official', officialLabel),
                  showAltLabor ? Th('officialAlt', 'Official (yearly labor %)', {}, 'The yearly sheet\'s Labor % column. A separate target from the monthly Crew Labor %.') : null,
                  Th('smart', 'Smart'),
                  ...(metric.components ? metric.components.map(c => Th('comp:' + c.key, c.label, {}, c.label + ' — Smart target for this component; hover a cell for its Official/Current values. Sums with its siblings to the Smart total.')) : []),
                  Th('current', 'Current'),
                  Th('vsOfficial', 'vs Official'),
                  model.doBacktest ? Th('bestFit', 'Best fit', { textAlign: 'center' }, 'Which projection method fits this store best on held-out history (lowest MAPE)') : null,
                  Th('conf', 'Conf', { textAlign: 'center' }),
                  Th('anomalies', 'Anomalies'),
                  Th('adj', 'Adj', { textAlign: 'center' }, 'Known-event adjustment: exclude one-off days from learning · add an event ± to the target'),
                  // Apply is an action button, not a data value -- no natural sort key, so it
                  // stays a plain (non-clickable) header, matching every other action column
                  // in this app's dense tables.
                  showApply ? h('th', { style: { ...th, textAlign: 'center' }, title: 'Apply the Smart number as the official monthly target for ' + targetLabel }, 'Apply') : null)),
                h('tbody', null, ...shown.map(row))))),
        showBacktest
          ? div({ style: { fontSize: 8, color: 'var(--text3)', marginTop: 8, lineHeight: 1.5 } },
              'Backtest: for each completed calendar month this year, "Smart (as-of)" is what the SAME methodology shown on the live tab would have recommended if run on that month\'s first day — leak-free, using only data from before that date (never the month itself, never a later month). "Actual" is the real result for that month. "Official (as-loaded)" is the real target that was approved/loaded for that store and month at the time (monthly_targets history where it exists; the yearly workbook or DEFAULT_TARGETS constant where it doesn\'t — those metrics show the SAME Official value across every month, honestly, since no finer-grained history was ever recorded). A metric whose source stream has a hard start date (e.g. Daily Glimpse-sourced metrics only go back to 2026-07-01) will show fewer months than others, or none, for months before that floor — not a bug, a real data-availability limit.')
          : div({ style: { fontSize: 8, color: 'var(--text3)', marginTop: 8, lineHeight: 1.5 } },
              'Official = QSRSoft monthly file (tProdSales). Smart = MEDIAN of the three simple trailing methods (T3M/T6W/T3W · recent 3-wk · 3-mo avg) — a 2026-07 backtest across all 27 stores found this family beats every engineered model (which won 0 stores) and that the three are statistically tied, so the median averages away the per-store coin-flip rather than chasing the lowest-MAPE single method. Peer-stretch target (robust baseline → capped trend → like-sized same-state peer quartile, ±' + '3·MAD anomalies dropped) is preserved on hover as a secondary figure. Current = last-28-day run rate. All monthly figures = daily × ' + model.daysInMonth + ' days. Best fit = lowest error over ' + BT_FOLDS + ' held-out ' + BT_PERIOD + '-day periods (backtest history decoupled from the learning window). ＋ Diagnostic models folds in Composite/Momentum/Regression/Ensemble — preserved intact for diagnosis / longer-range use even though they lose here. Adj = per-store known-event adjustment: exclude one-off days from learning, add a signed event ± to the target. Apply = write the Smart number to the official monthly_targets for ' + targetLabel + ' (feeds Projections; per-store or all-shown). Metrics: Sales (median-of-simple) · Labor % · DT speed (OEPE) · FOB % — ratio metrics are dollar/volume-weighted trailing levels (FOB from the latest FOB snapshot per month, qsr_fob only where it covers more of the month).'
              + (metric.components ? ' FOB % component columns (Comp Waste / Raw Waste / Condiments / Emp-Mgr Meals / Stat Variance / Unexplained) show each line item\'s own Smart target, allocated from each component\'s own trailing weighted-recency level as a share of the total — guaranteed to sum to the Smart FOB % shown, by construction (allocateShares, engine/smart-targets.js). Hover a component cell for its Official (direct read of the matching tXxx field — these 6 already sum to tFOBTarget in the source file) and Current (last-28-day) values.' : ''))
      )
    ),
    editorModal
    );
}
