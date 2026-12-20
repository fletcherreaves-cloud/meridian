// @ts-nocheck
// ── FOB Reference Table engine ────────────────────────────────────────────────
// Live version of the owner's own Excel "Table 1 (2)" BX:CD reference table (Loc / L3M / L6W /
// LM / MTD / Projected / Trend), built off auto-pulled Supabase streams instead of a manually
// pasted snapshot (owner, 2026-10-17: "pasted fro[m] ops report. live would be amazing if we
// could pull that off in excel!" → scoped as an in-app Meridian build instead, approved: "Yes,
// scope what it would take in Meridian... I am good with your direction of (2)", then "And, yes,
// build it").
//
// The 16 metric columns the owner asked for: Sales Projection, Comp Sales %, Crew Labor %, TPPH
// Target, Base Food %, Disc Coup %, Comp Waste %, Raw Waste %, Condiment %, Emp Food %, Stat
// Loss %, Unex Diff %, FOB Target w/o Disc Coup, Total Food Cost %, P&L Paper Cost %, Op Supply
// Target.
//
// ⚠️ qsr_fob is a MONTH-TO-DATE CUMULATIVE snapshot per (loc, date) -- NOT a daily delta.
// Confirmed in src/views/at-a-glance.js's own comment ("qsr_fob is month-to-date, so this shows
// current running MTD cost") and its fobByMonth/fobAgg logic, which deliberately takes only the
// LATEST (month-end) row per store per month rather than averaging every day's cumulative value.
// Averaging a monotonically-growing cumulative curve across every day in a month (which is what
// metric-source.js's existing 'monthly' granularity path does for these same fields, via
// signal-registry.js's _extractViaMetricSource mean-of-daily) silently understates the real
// monthly ratio -- see memory finding filed alongside this module. This engine deliberately does
// NOT reuse that path for the 11 FOB-leg metrics below. Instead it reconstructs TRUE daily $
// deltas (today's cumulative minus yesterday's, reset to the raw value on the 1st of each month)
// once per store via fobDailyDeltas(), then sums deltas -- never cumulative legs -- over any
// window. That is the one correct way to get a dollar-weighted ratio for an arbitrary date range
// out of a cumulative source, and it mirrors at-a-glance.js's own fobAgg() $-leg formulas exactly
// (same field names, same combinations -- confirmed against the report there: store 5985 base
// food 22.7%, P&L food 27.3%).
//
// The other 5 metrics (Sales Projection, Comp Sales %, Crew Labor %, TPPH Target, Op Supply
// Target) ARE genuinely per-day independent values in their source streams, so this module reuses
// the existing, proven auto-first resolvers for them (vs-ly.js's autoFirstTotal/matchedVsLY,
// metric-source.js's metricAvg/metricSumRatio) rather than reinventing per-day resolution.
import { metricRate, metricSeries } from './metric-source.js';
import { matchedVsLY, autoFirstTotal } from './vs-ly.js';
import { pLFoodCostFromRow, pLPaperCostFromRow } from './eom-inventory.js';
import { selectFobSnapshot } from './fob-snapshots.js';

// Relocated from the now-retired src/features/smart-targets.js (2026-12-04 strategic review --
// that file's SmartTargetPanel/computeSmartTargets had no reachable nav entry or in-app link,
// only a dead URL deep-link; this was its one genuinely live export). Deliberately renamed and
// NOT reused from engine/smart-targets.js's own differently-named-but-identical-sounding
// `trendSlope` export -- the two are different functions with different units: this one returns
// a slope NORMALIZED to a per-4-period fraction of the series mean (min length 4), the engine
// one returns a raw OLS slope in the series' own units (min length 3). The |slope| < 0.02
// deadband below only makes sense against this normalized version -- swapping in the engine's
// raw-units version would silently change what "flat" means.
function _relativeTrendSlope(vals) {
  if (!vals || vals.length < 4) return 0;
  const n = vals.length, sumX = n * (n - 1) / 2, sumY = vals.reduce((a, b) => a + b, 0);
  const sumXY = vals.reduce((a, v, i) => a + i * v, 0), sumX2 = vals.reduce((a, _, i) => a + i * i, 0);
  const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
  return sumY / n ? (slope / (sumY / n) * 4) : 0;
}

// ── FOB $ legs, read from ds.qsrFobRows' cumulative MTD snapshot ─────────────────────────────
// pLFoodPct/pLPaperPct legs reuse eom-inventory.js's own pLFoodCostFromRow/pLPaperCostFromRow
// (the ONE place this Begin+Purchases+Adjustments+Transfers-Promotions-End build-up is defined,
// per that file's own #222 extraction comment) rather than re-deriving the formula here.
const PNL_FOOD_FIELDS = ['pnlFoodCostBegin', 'pnlFoodCostPurchases', 'pnlFoodCostAdjustments', 'pnlFoodCostTransfers', 'pnlFoodCostPromotions', 'pnlFoodCostEnd'];
const PNL_PAPER_FIELDS = ['pnlPaperCostBegin', 'pnlPaperCostPurchases', 'pnlPaperCostAdjustments', 'pnlPaperCostTransfers', 'pnlPaperCostPromotions', 'pnlPaperCostEnd'];
const _hasAny = (r, fields) => fields.some(f => r[f] != null);
const FOB_LEGS = {
  fobPct:      r => (r.rawWasteAmt||0)+(r.compWasteAmt||0)+(r.condimentsAmt||0)+(r.empMgrMealsAmt||0)+(r.statVarianceAmt||0)+(r.unexplainedAmt||0),
  baseFoodPct: r => r.totalBaseFood||0,
  compWaste:   r => r.compWasteAmt||0,
  rawWaste:    r => r.rawWasteAmt||0,
  condiment:   r => r.condimentsAmt||0,
  empMeal:     r => r.empMgrMealsAmt||0,
  statVar:     r => r.statVarianceAmt||0,
  unexplained: r => r.unexplainedAmt||0,
  discCoupon:  r => r.discountCouponsAmt||0,
  // null (not 0) when the snapshot row carries none of the P&L inventory fields -- the FOB Contributors rows (Nov 29/30, Dec 14)
  // hold only the six FOB $ legs, and a build-up over absent fields summed to a literal 0, so Targets vs Actual showed
  // "Total Food Cost 0.00%" / "P&L Paper 0.00%" as if measured (found 2026-12-16 comparing all 27 stores to the Operations Report).
  pLFoodPct:   r => (_hasAny(r, PNL_FOOD_FIELDS) ? pLFoodCostFromRow(r, 0).pLFoodCost : null),
  pLPaperPct:  r => (_hasAny(r, PNL_PAPER_FIELDS) ? pLPaperCostFromRow(r, 0).pLPaperCost : null),
};
const FOB_LEG_KEYS = Object.keys(FOB_LEGS);

function _asDate(v) { return v instanceof Date ? v : new Date(String(v) + 'T00:00:00'); }
const _normLoc = l => String(parseInt(String(l || '').replace(/\D/g, ''), 10) || '');

// Reconstruct TRUE daily $ deltas per store from qsr_fob's cumulative MTD snapshot.
// Exported for tests. Returns { [loc]: [{date, sales, legs:{key:$}}, ...] } sorted ascending.
//
// Cached per `ds` object identity (owner-reported 2026-11-15: "the fob eventually loaded
// previously, but not seeming to now" on the Targets vs Actual Monthly tab). Root cause:
// resolveMetricForRange() below calls this function once per store PER FOB-LEG METRIC (12 of
// them on that report) — with no cache, every one of those ~12×stores calls re-sorted and
// re-reconstructed deltas for qsr_fob rows across EVERY store from scratch, just to read one
// store's slice. As qsr_fob's accumulated history has grown, that O(metrics×stores×allRows)
// blowup went from "slow" to effectively hanging. App.js's setDs always replaces `ds` with a
// new object on any data change (`setDs(prev => ({...prev, ...patch}))`), so caching by `ds`
// identity in a WeakMap is safe — a stale cache entry is simply unreachable (and GC'd) the
// moment new data arrives, and re-renders against the same `ds` (e.g. switching this report's
// tabs without re-running) correctly reuse the one computed result.
const _deltaCache = new WeakMap();
export function fobDailyDeltas(ds) {
  if (ds && _deltaCache.has(ds)) return _deltaCache.get(ds);
  const result = _computeFobDailyDeltas(ds);
  if (ds) _deltaCache.set(ds, result);
  return result;
}
function _computeFobDailyDeltas(ds) {
  const rows = ds?.qsrFobRows || [];
  const sorted = rows
    .map(r => ({ ...r, _d: _asDate(r.date) }))
    .filter(r => !isNaN(r._d))
    .sort((a, b) => a._d - b._d);
  const byLoc = new Map();
  for (const r of sorted) {
    const loc = _normLoc(r.loc);
    if (!byLoc.has(loc)) byLoc.set(loc, { list: [], prev: null });
    const bucket = byLoc.get(loc);
    const prev = bucket.prev;
    const sameMonth = prev && prev.d.getFullYear() === r._d.getFullYear() && prev.d.getMonth() === r._d.getMonth();
    // A snapshot row with NO product-sales base (the FOB Contributors uploads that fill Nov 29 / Nov 30 / Dec 14 in qsr_fob carry only the six
    // $ legs -- measured 2026-12-16: prod_sales_amt is NULL on all 27 stores for those dates) used to contribute sales = 0, which (a) turned
    // the next same-month delta's sales NEGATIVE and (b) left every window containing it with no denominator, so Targets vs Actual dropped to
    // the manual-snapshot fallback and AVERAGED cumulative snapshots from different periods. Its base is month-to-date sales through the
    // snapshot date from the same auto-first sales chain every other report uses (verified: a contributor row dated D carries the same
    // month-to-date base as the Operations Report FOB row of that date -- Nov 30 condiment/emp/stat/unexplained $ over the Nov 30 base reproduce
    // that report's 1.96% / 0.25% / 1.70% / -0.37% for store 5985).
    let curSales = r.prodSalesAmt || 0;
    if (!(curSales > 0)) {
      // metricSeries (the per-day auto-first `sales` chain, last leg = the Operations Report's own sales sheet), NOT vs-ly.js's autoFirstTotal:
      // measured 2026-12-16, autoFirstTotal returns 0 for a store whose only sales stream is opsSalesRows while metricSeries resolves every day.
      const series = metricSeries(ds, _normLoc(r.loc), { s: new Date(r._d.getFullYear(), r._d.getMonth(), 1), e: r._d }, 'sales');
      let est = 0; for (const k in series) est += series[k] || 0;
      if (est > 0) curSales = est;
    }
    const entry = { date: r._d, sales: sameMonth ? curSales - prev.cumSales : curSales, legs: {} };
    const cumLegs = {};
    for (const k of FOB_LEG_KEYS) {
      cumLegs[k] = FOB_LEGS[k](r);
      entry.legs[k] = cumLegs[k] == null ? null
        : sameMonth ? (prev.cumLegs[k] == null ? null : cumLegs[k] - prev.cumLegs[k]) : cumLegs[k];
    }
    bucket.list.push(entry);
    bucket.prev = { d: r._d, cumSales: curSales, cumLegs };
  }
  const out = {};
  for (const [loc, b] of byLoc) out[loc] = b.list;
  return out;
}

// Σleg ÷ Σsales over [start,end] from a store's own delta list -- dollar-weighted, never an
// average of daily ratios (same standing rule metric-source.js's whole file is built around).
function _fobWindowRatio(deltas, legKey, start, end) {
  let legSum = 0, salesSum = 0;
  for (const e of deltas) {
    // A null leg means the snapshot never carried this field (see FOB_LEGS' pLFoodPct) -- leave its day out of BOTH sums so
    // it can't drag a real ratio toward 0, and so a window with no real leg at all returns null (falls to the manual tier).
    if (e.date >= start && e.date <= end && e.legs[legKey] != null) { legSum += e.legs[legKey]; salesSum += e.sales || 0; }
  }
  return salesSum > 0 ? legSum / salesSum : null;
}

function _ebosSum(ds, loc, range) {
  // Only a COMPLETE window: the automated eBOS stream is paused (last row 2026-11-17), so a window it only partly reaches would
  // silently total a partial period (Nov showed ~44% of the real full-month figure and graded green). Reach is judged on the whole
  // stream's newest eBOS date, not this store's, since a store can legitimately have no purchase on a given day.
  // Purchase Ledger residual rows (source:'ledger', src/lib/ebos-ledger-fallback.js) are one total for periodStart..periodEnd, so
  // they never move the reach: a day past eBOS counts as covered only inside a ledger period the window contains WHOLE, and a
  // window that cuts through a ledger period is incomplete (a period total cannot be split by day).
  const _day = v => { const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const rows = ds?.ebosRows || [];
  let reach = null;
  for (const r of rows) {
    if (r.source === 'ledger') continue;
    const d = _day(r.date);
    if (d && (reach == null || d > reach)) reach = d;
  }
  const sDay = _day(range.s), eDay = _day(range.e);
  const L = _normLoc(loc);
  let sum = 0, any = false;
  const periods = [];
  for (const r of rows) {
    if (_normLoc(r.loc) !== L) continue;
    if (r.source === 'ledger') {
      const ps = _day(r.periodStart || r.date), pe = _day(r.periodEnd || r.date);
      if (!ps || !pe || pe < sDay || ps > eDay) continue;
      if (ps < sDay || pe > eDay) return null;
      periods.push([ps, pe]); sum += r.opsPurchases || 0; any = true;
      continue;
    }
    const d = r.date instanceof Date ? r.date : new Date(r.date);
    if (isNaN(d) || d < range.s || d > range.e) continue;
    sum += r.opsPurchases || 0;
    any = true;
  }
  for (let d = new Date(sDay); d <= eDay; d.setDate(d.getDate() + 1)) {
    if (reach && d <= reach) continue;
    if (!periods.some(([a, b]) => d >= a && d <= b)) return null;
  }
  return any ? sum : null;
}

// ── Manual-upload fallback (FOB Excel, ds.fobRows) ───────────────────────────────────────────
// Added 2026-12-15 (owner report: store 5985, Dec 1-14 2026 showed a bare "—" for every FOB-leg
// metric on the Targets vs Actual Monthly tab despite real manual FOB data sitting in Supabase
// for the exact window). Confirmed root cause by reading the code AND the live data (never
// guessed): _fobWindowRatio above has a hard `salesSum > 0` guard, and qsr_fob can carry a real
// row whose own prodSalesAmt is simply null/0 (confirmed live for this exact store/date —
// comp_waste_amt/raw_waste_amt were real non-null dollar figures on the SAME row, only
// prod_sales_amt was null) -- the guard then discards that entire day's real $ legs rather than
// treating "no usable auto sales denominator" as "check the next source." Until this fix,
// resolveMetricForRange/computeFobReferenceTable had NO fallback at all once the auto delta
// reconstruction came back null for a window -- not "manual last," genuinely absent.
//
// ds.fobRows (the manual FOB Excel upload) carries every one of these same 11 metrics under the
// EXACT SAME camelCase field name as FOB_LEGS' own keys (baseFoodPct/compWaste/rawWaste/
// condiment/empMeal/statVar/unexplained/discCoupon/fobPct/pLFoodPct/pLPaperPct) -- confirmed by
// reading src/parsers/index.js's parseFobData, not assumed -- so `metric.fobLeg` IS already the
// ds.fobRows field name and no separate name map is needed. A simple mean of whatever manual
// rows fall in [start,end] -- these are a periodic, human-reviewed upload (parseFobData always
// stamps `date` to the covered month's LAST day, so there is ordinarily at most one row per
// store per month in range), not a $ leg to re-derive a dollar-weighted ratio from, so averaging
// is the same treatment metric-source.js's own metricAvg already gives a rate/pct metric sourced
// from this table. Mirrors the auto-first/manual-fills-the-gap discipline every other stream in
// this app follows (CLAUDE.md's "Auto/emailed-first, freshest-wins") -- auto still wins whenever
// it resolves; this only fires when it genuinely can't.
//
// ⚠️ Zero-rows-contributed vs. rows-contributed-and-summed-to-zero (owner report 2026-12-15,
// Targets vs Actual Monthly tab, store 5985: Comp Waste %/Raw Waste % showed a real-looking
// -0.20%/-0.15% Variance and a green "✓ On Target" Status while Actual rendered "—"; Op Supply $
// showed Actual "$0"/Variance "-$5,795" still graded "✓ On Target"). `targetStatus()` in
// targets-vs-actual.js only treats a `null` actual as ungraded ('none') -- an `actual` of exactly
// `0` is, correctly, graded as a real result there. The bug is one layer upstream: `parseFobData`
// (src/parsers/index.js) writes `parseFloat(cell)||0` for every one of these fields, so a blank
// Excel cell or a column the template dropped is stored as a literal `0`, INDISTINGUISHABLE from
// a genuinely-achieved zero once it's in `fob_rows` -- the exact "can't tell missing from zero"
// shape CLAUDE.md's T-Red `hasTRed` precedent (task #234 / 2026-12-14) already names, just
// produced by a parser coercion instead of an absent field.
// Measured (service-role query against production `fob_rows`, this session, 2026-12-15) rather
// than assumed which fields this hits:
//   comp_waste:   1372/1454 rows nonzero historically, but 0/27 stores nonzero on EACH of the 3
//                 most recent monthly uploads (2026-11-01, 2026-11-30, 2026-12-04) -- a real,
//                 recent upload/parse regression, not an organic 27-store simultaneous zero.
//   raw_waste:    1373/1454 nonzero historically, same 0/27 pattern on the same 3 recent dates.
//   ops_supplies: 1/1454 nonzero EVER (the one store/date the owner hand-corrected, v6.139) --
//                 a chronic template gap, not a recent regression; same shape, different history.
//   base_food_pct/condiment/disc_coupon/pl_paper_pct/pl_food_pct: 1454/1454 nonzero EVERY row,
//                 every date, including the 3 recent dates above -- confirmed NOT affected, and
//                 confirms the 3 "suspect" fields above are a genuine column-specific gap, not a
//                 whole-row upload failure (a garbage/empty row would drop ALL of its fields, not
//                 just these three).
//   emp_meal/stat_var/unexplained: 9/1454, 6/1454, 105/1454 zero respectively -- a real, if rare,
//                 legitimate zero happens for these (a month with zero logged stat-variance loss,
//                 or zero unexplained diff, is operationally plausible) -- so these are NOT added
//                 to `_GAP_PRONE_FIELDS` below; doing so would misreport a real result as missing.
// So the fix can't be "treat every exact 0 as missing" (false for most fields, and would even be
// wrong for comp_waste/raw_waste on a date the template is eventually fixed) -- it has to be a
// MEASURED signal, taken from the same `ds.fobRows` the app already has in memory, not a
// hardcoded date cutoff or a blanket "0 is suspect" rule. `_districtWideZeroGap` below asks the
// same question the SQL above did, live: on this exact date, across every store that reported
// anything, is this field at 0 or blank for (almost) all of them? A real, isolated, single-store
// zero for comp_waste/raw_waste/ops_supplies essentially never happens in this data (see the
// nonzero rates above -- 0.0006-0.0026 is the real range whenever one of these resolves at all);
// 27 real independent stores all landing on exactly 0 for the SAME field on the SAME date, while
// every other field on their own rows is populated, is the signature of a template/column
// problem, not 27 coincident real zeros. A 90% threshold (not literal 100%) over a minimum
// sample so a lone store's genuine $0 doesn't itself get miscounted if most of the district
// already reported something nonzero that date (e.g. ops_supplies on 2026-11-30, where store
// 3708's real $1,882.62 correction sits alongside 26 other stores still carrying the gap's `0` --
// 26/27 = 96% still correctly flags that date without needing literal unanimity).
const _GAP_PRONE_FIELDS = new Set(['compWaste', 'rawWaste', 'opsSupplies']);
const _gapCache = new WeakMap(); // ds -> Map<"field|yyyy-mm-dd", {total, zero}>
function _districtWideZeroGap(ds, field, date) {
  if (!_GAP_PRONE_FIELDS.has(field)) return false;
  let byKey = _gapCache.get(ds);
  if (!byKey) { byKey = new Map(); _gapCache.set(ds, byKey); }
  const dKey = (date instanceof Date ? date : _asDate(date)).toISOString().slice(0, 10);
  const cacheKey = field + '|' + dKey;
  let stat = byKey.get(cacheKey);
  if (!stat) {
    stat = { total: 0, zero: 0 };
    for (const r of (ds?.fobRows || [])) {
      const d = _asDate(r.date);
      if (isNaN(d) || d.toISOString().slice(0, 10) !== dKey) continue;
      stat.total++;
      if (!r[field]) stat.zero++; // 0/null/undefined all read as "no real value" for this purpose
    }
    byKey.set(cacheKey, stat);
  }
  return stat.total >= 5 && (stat.zero / stat.total) >= 0.9;
}
function _fobManualWindowAvg(ds, loc, field, start, end) {
  const L = _normLoc(loc);
  let sum = 0, n = 0;
  for (const r of (ds?.fobRows || [])) {
    if (_normLoc(r.loc) !== L) continue;
    const d = _asDate(r.date);
    if (isNaN(d) || d < start || d > end) continue;
    const v = r[field];
    if (v == null || isNaN(v)) continue;
    // Only a ZERO value is ever excluded here, and only when the district-wide check above
    // confirms this exact date looks like a parse/column gap -- a genuinely nonzero row (e.g.
    // store 3708's real ops_supplies correction) is never skipped by this check, whatever the
    // rest of the district looks like that day.
    if (!v && _districtWideZeroGap(ds, field, d)) continue;
    sum += v; n++;
  }
  return n ? sum / n : null;
}


// fob_rows dating is NOT uniform (measured 2026-12-16 against the owner's monthly Operations Report export, store 6972):
//  - every historical monthly row is stamped the 1st of the month it DESCRIBES (2026-01-01 = January's closed numbers);
//  - a month-end row is stamped the last day of its month and covers that day;
//  - anything else is an upload-day snapshot that covers month-to-date through the day BEFORE.
// Reading a 1st-stamped row as "covers the day before" made January answer with February's numbers. A snapshot "covers" a window ending
// E when its coverage date is E..E+2 (older understates the window; more than two days newer is a different period); a 1st-stamped
// row answers only the FULL month it names.
const _SETTLED_MAX_OVERSHOOT_DAYS = 2;
// opts.stampedIsCoverage (Purchase Ledger / ops_supplies): a ledger row is CUMULATIVE month-to-date $ stamped with the period END date, so
// it covers through the stamped date itself (not date-1), and a 1st-stamped row is not a "full month it names" there -- it is just Day 1.
function _settledSnapshotValue(ds, loc, field, range, opts) {
  const stamped = !!opts?.stampedIsCoverage;
  const s = range?.s, e = range?.e;
  if (!(s instanceof Date) || !(e instanceof Date)) return null;
  if (s.getDate() !== 1 || s.getFullYear() !== e.getFullYear() || s.getMonth() !== e.getMonth()) return null;
  // % legs (Operations Report FOB sheet): the shared snapshot lookup (fob-snapshots.js) -- month-close for a full month, else the first
  // report taken after the inventory count posted, else the closest one (owner, 2026-12-17: "return the result that matches the day or as
  // close to the day"). A blank / ledger-only row is never a candidate. Ledger $ (stampedIsCoverage) keeps its own closest-coverage rule below.
  if (!stamped) {
    const sel = selectFobSnapshot(ds, loc, { s, e });
    if (!sel) return null;
    const v = sel.row[field];
    if (v == null || isNaN(v)) return null;
    if (!v && _districtWideZeroGap(ds, field, _asDate(sel.row.date))) return null;
    return v;
  }
  const L = _normLoc(loc);
  const eDay = new Date(e.getFullYear(), e.getMonth(), e.getDate());
  const fullMonth = eDay.getDate() === new Date(eDay.getFullYear(), eDay.getMonth() + 1, 0).getDate();
  let best = null; // % legs: latest report in range; ledger $: closest coverage to E (ties to the later upload)
  for (const r of (ds?.fobRows || [])) {
    if (_normLoc(r.loc) !== L) continue;
    const d = _asDate(r.date);
    if (isNaN(d)) continue;
    const lastOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    let cov;
    if (stamped) cov = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    else if (d.getDate() === 1) { if (!fullMonth || d.getFullYear() !== s.getFullYear() || d.getMonth() !== s.getMonth()) continue; cov = eDay; }
    else if (d.getDate() === lastOfMonth) cov = d;
    else cov = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    const gap = Math.round((cov - eDay) / 86400000);
    if (gap < 0 || gap > _SETTLED_MAX_OVERSHOOT_DAYS) continue;
    if (cov.getFullYear() !== s.getFullYear() || cov.getMonth() !== s.getMonth()) continue;
    const v = r[field];
    if (v == null || isNaN(v)) continue;
    if (!v && _districtWideZeroGap(ds, field, d)) continue; // a template/column gap's 0, not a measured 0
    // A % leg takes the LATEST report in the E..E+2 range, not the closest (owner, 2026-12-17, store 5985 Dec 1-14: stat loss should
    // read 1.17%, the Dec 17 report, not 0.51% from the Dec 16 one). Stat variance only posts when the inventory count is entered, so
    // the report before the count understates it; every other leg moved by under 0.02 point between the two. A ledger $ total
    // (stampedIsCoverage) keeps the closest date, since a later one adds days of spend the window does not cover.
    const better = stamped
      ? (!best || gap < best.gap || (gap === best.gap && d > best.d))
      : (!best || d > best.d);
    if (better) best = { gap, d, v };
  }
  return best ? best.v : null;
}

// ── Date window helpers ───────────────────────────────────────────────────────────────────────
const _mStart = d => new Date(d.getFullYear(), d.getMonth(), 1);
const _mEnd   = d => new Date(d.getFullYear(), d.getMonth() + 1, 0);
const _addM   = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const _addD   = (d, n) => new Date(d.getTime() + n * 86400000);

export function fobReferenceWindows(asOf) {
  return {
    mtd: { s: _mStart(asOf), e: asOf },
    lm:  { s: _mStart(_addM(asOf, -1)), e: _mEnd(_addM(asOf, -1)) },
    l3m: { s: _mStart(_addM(asOf, -3)), e: _mEnd(_addM(asOf, -1)) }, // 3 fully completed months
    l6w: { s: _addD(asOf, -41), e: asOf },                          // rolling 6 weeks
    // Panel Readiness triage Batch 1 (2026-12-13, owner note: "add a YTD column" -- rename
    // held for a separate owner decision per that same note, so the column key/label below
    // stay exactly "ytd"/"YTD", not touched here). Jan 1 of asOf's year through asOf itself --
    // same "start of period through asOf" shape mtd already uses, just a wider period. Uses the
    // SAME _resolveWindow/_fobWindowRatio path every other window does, so a FOB-leg metric's
    // YTD figure is still the real Σdelta÷Σsales dollar-weighted ratio, never an average of MTD
    // snapshots.
    ytd: { s: new Date(asOf.getFullYear(), 0, 1), e: asOf },
  };
}

// ── The 16 metric columns ─────────────────────────────────────────────────────────────────────
// kind: 'pct' | 'dollar' | 'rate' (trans/person-hr) -- governs how Projected blends MTD vs L3M.
// fobLeg: when set, resolved via the delta-reconstruction above; otherwise via the `key`-specific
// daily-native resolver in _resolveWindow below.
export const FOB_REFERENCE_METRICS = [
  { key: 'salesProjection', label: 'Sales Projection',         kind: 'dollar', better: 'higher' },
  { key: 'compSalesPct',    label: 'Comp Sales %',             kind: 'pct',    better: 'higher' },
  { key: 'crewLaborPct',    label: 'Crew Labor %',             kind: 'pct',    better: 'lower' },
  { key: 'tpphTarget',      label: 'TPPH Target',              kind: 'rate',   better: 'higher' },
  { key: 'baseFoodPct',     label: 'Base Food %',              kind: 'pct',    better: 'lower', fobLeg: 'baseFoodPct' },
  { key: 'discCouponPct',   label: 'Disc Coup %',              kind: 'pct',    better: 'lower', fobLeg: 'discCoupon' },
  { key: 'compWastePct',    label: 'Comp Waste %',             kind: 'pct',    better: 'lower', fobLeg: 'compWaste' },
  { key: 'rawWastePct',     label: 'Raw Waste %',              kind: 'pct',    better: 'lower', fobLeg: 'rawWaste' },
  { key: 'condimentPct',    label: 'Condiment %',              kind: 'pct',    better: 'lower', fobLeg: 'condiment' },
  { key: 'empFoodPct',      label: 'Emp Food %',               kind: 'pct',    better: 'lower', fobLeg: 'empMeal' },
  { key: 'statLossPct',     label: 'Stat Loss %',              kind: 'pct',    better: 'lower', fobLeg: 'statVar' },
  { key: 'unexDiffPct',     label: 'Unex Diff %',              kind: 'pct',    better: 'lower', fobLeg: 'unexplained' },
  { key: 'fobTargetPct',    label: 'FOB Target w/o Disc Coup', kind: 'pct',    better: 'lower', fobLeg: 'fobPct' },
  { key: 'totalFoodCostPct',label: 'Total Food Cost %',        kind: 'pct',    better: 'lower', fobLeg: 'pLFoodPct' },
  { key: 'paperCostPct',    label: 'P&L Paper Cost %',         kind: 'pct',    better: 'lower', fobLeg: 'pLPaperPct' },
  { key: 'opSupplyTarget',  label: 'Op Supply Target',         kind: 'dollar', better: 'lower' },
];

function _resolveWindow(ds, loc, metric, range, deltasForLoc) {
  // FOB-leg metrics: the real Σdelta÷Σsales dollar-weighted ratio off qsr_fob always wins when
  // it resolves; the manual FOB Excel upload (ds.fobRows) fills the gap for a window qsr_fob
  // can't answer (thin/absent, or present but with an unusable $0 sales leg) -- see
  // _fobManualWindowAvg's own comment for the 2026-12-15 finding that motivated this.
  if (metric.fobLeg) {
    // Owner-approved per-metric exception, 2026-12-16 (an exception to auto-first, not a repeal of it): on a window that starts on the 1st of
    // a month, the stored Operations Report FOB snapshot that COVERS the window end is the settled number the owner reads, so it leads.
    // Measured against his Dec 1-14 export: the stored Dec 16 snapshot equals it on every FOB leg and both P&L lines for 26 of 27 stores,
    // while the auto path (contributor snapshots one day older) was 0.75 point low on Base Food. Anything not covered falls through to auto.
    const settled = _settledSnapshotValue(ds, loc, metric.fobLeg, range);
    if (settled != null) return settled;
    const auto = _fobWindowRatio(deltasForLoc, metric.fobLeg, range.s, range.e);
    return auto != null ? auto : _fobManualWindowAvg(ds, loc, metric.fobLeg, range.s, range.e);
  }
  switch (metric.key) {
    case 'salesProjection': { const v = autoFirstTotal(ds, loc, range, 'sales'); return v > 0 ? v : null; }
    case 'compSalesPct':    { const m = matchedVsLY(ds, loc, range, 'sales'); return m.days ? m.pct : null; }
    // metricRate (Σ$/Σ$ via metricSumRatio, falling back to the FULL auto-first/manual-fallback
    // metricAvg chain -- glimpseRows/lifelenzDarDailyRows/ctrlRows/laborRows -- only when
    // metricSumRatio has nothing) -- not a bare metricSumRatio call. Fixed 2026-12-15: the prior
    // code called metricSumRatio directly and returned null whenever it had nothing, which
    // bypasses laborPct's own manual-fallback chain entirely (metricSumRatio only sums the
    // `laborDollar`/`sales` ratio legs -- laborDollar has NO manual source of its own, only a
    // derive off opsLaborRows -- so an empty qsr_labor_summary pull for a store/window read as
    // "no Crew Labor % anywhere" even though ctrlRows/laborRows had the real number the whole
    // time). Confirmed live: store 5985, Dec 1-14 2026, qsr_labor_summary had zero rows for the
    // window while ctrl_rows/ops_rows carried 13 real days of manual data.
    case 'crewLaborPct':    return metricRate(ds, [loc], range, 'laborPct');
    // [sweep:data-sourcing] 2026-12-15 — tpph is a kind:'ratio' METRIC_SOURCES entry
    // (Σtransactions/Σhours), so this stayed on the flat mean-of-daily metricAvg while its
    // sibling crewLaborPct right above it already used metricRate — the one remaining
    // metricAvg call in this report for a ratio-capable metric. Switched to match.
    case 'tpphTarget':      return metricRate(ds, [loc], range, 'tpph');
    // Ledger first (2026-12-17 audit): fob_rows.ops_supplies carries cumulative month-to-date Purchase Ledger $ stamped with the period end,
    // so it is PICKED (never averaged) via the settled-snapshot rule with coverage = the stamped date. The eBOS sum answers only a window
    // it fully reaches; otherwise null -- never a partial month. A window not starting on the 1st can only come from a complete eBOS.
    case 'opSupplyTarget':  { const led = _settledSnapshotValue(ds, loc, 'opsSupplies', range, { stampedIsCoverage: true }); return led != null ? led : _ebosSum(ds, loc, range); }
    default: return null;
  }
}

function _blend(a, b, w) {
  if (a == null && b == null) return null;
  if (a == null) return b;
  if (b == null) return a;
  return w * a + (1 - w) * b;
}

// Projected = where the metric will land for the current month. A ratio/rate metric blends its
// MTD-so-far value with its L3M average, weighted toward MTD as the month progresses (so an
// early-month MTD reading -- noisy on a handful of days -- doesn't dominate). A dollar metric
// first turns its MTD total into a full-month run-rate (MTD ÷ elapsed days × days in month)
// before the same blend, since a raw MTD $ total isn't comparable to a full-month L3M average.
function _computeProjected(metric, windowVals, asOf) {
  const { mtd, l3m } = windowVals;
  const elapsedDays = asOf.getDate();
  const daysInMonth = _mEnd(asOf).getDate();
  const w = Math.min(1, elapsedDays / daysInMonth);
  if (metric.kind === 'dollar') {
    const mtdRunRate = mtd != null ? (mtd / elapsedDays) * daysInMonth : null;
    const l3mPerMonth = l3m != null ? l3m / 3 : null; // l3m window holds the 3-month SUM
    return _blend(mtdRunRate, l3mPerMonth, w);
  }
  return _blend(mtd, l3m, w);
}

// Trend = direction over the last up to 6 fully completed months, via this file's own
// _relativeTrendSlope(). |slope| < 0.02 is called flat -- not a formal threshold study, just a
// small deadband so float noise on a nearly constant metric doesn't flip-flop the arrow.
function _computeTrend(ds, loc, metric, asOf, deltasForLoc) {
  const vals = [];
  for (let i = 6; i >= 1; i--) {
    const range = { s: _mStart(_addM(asOf, -i)), e: _mEnd(_addM(asOf, -i)) };
    const v = _resolveWindow(ds, loc, metric, range, deltasForLoc);
    if (v != null) vals.push(v);
  }
  if (vals.length < 4) return { slope: 0, direction: 'flat' };
  const slope = _relativeTrendSlope(vals);
  return { slope, direction: Math.abs(slope) < 0.02 ? 'flat' : (slope > 0 ? 'up' : 'down') };
}

// Resolve one metric's ACTUAL value over an ARBITRARY [s,e] range -- not the 4 fixed MTD/L3M/
// L6W/LM windows fobReferenceWindows() defines above. Same resolver, same FOB delta-
// reconstruction (never averages qsr_fob's cumulative MTD snapshot -- see this file's header),
// just a caller-supplied window. Added for src/engine/targets-vs-actual.js's custom date-range
// picker (7/14/21/28/MTD) so that report never re-derives the FOB-leg math a second time.
// `range.s`/`range.e` may be Date objects or ISO strings -- normalized to Date here to match
// every other window this file builds (fobReferenceWindows' own _mStart/_mEnd/_addD all return
// Date objects, and _fobWindowRatio compares against them directly).
export function resolveMetricForRange(ds, loc, metricKey, range) {
  const metric = FOB_REFERENCE_METRICS.find(m => m.key === metricKey);
  if (!metric) return null;
  const L = _normLoc(loc);
  const deltasForLoc = metric.fobLeg ? (fobDailyDeltas(ds)[L] || []) : [];
  const normRange = { s: _asDate(range.s), e: _asDate(range.e) };
  return _resolveWindow(ds, L, metric, normRange, deltasForLoc);
}

// One row per store: { loc, metrics: { [metricKey]: { l3m, l6w, lm, mtd, projected, trend, trendSlope } } }
export function computeFobReferenceTable(ds, locs, asOf = new Date()) {
  const list = (Array.isArray(locs) ? locs : [locs]).map(_normLoc);
  const windows = fobReferenceWindows(asOf);
  const allDeltas = fobDailyDeltas(ds);
  return list.map(loc => {
    const deltasForLoc = allDeltas[loc] || [];
    const metrics = {};
    for (const metric of FOB_REFERENCE_METRICS) {
      const windowVals = {
        l3m: _resolveWindow(ds, loc, metric, windows.l3m, deltasForLoc),
        l6w: _resolveWindow(ds, loc, metric, windows.l6w, deltasForLoc),
        lm:  _resolveWindow(ds, loc, metric, windows.lm, deltasForLoc),
        mtd: _resolveWindow(ds, loc, metric, windows.mtd, deltasForLoc),
        ytd: _resolveWindow(ds, loc, metric, windows.ytd, deltasForLoc),
      };
      const projected = _computeProjected(metric, windowVals, asOf);
      const trend = _computeTrend(ds, loc, metric, asOf, deltasForLoc);
      metrics[metric.key] = { ...windowVals, projected, trend: trend.direction, trendSlope: trend.slope };
    }
    return { loc, metrics };
  });
}
