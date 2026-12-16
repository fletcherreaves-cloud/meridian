// @ts-nocheck
// Performance Trends report (owner request, 2026-09-14): "Current MTD / Last complete month /
// Two months back" side by side, one table for All locations combined plus OK/FL breakouts,
// sortable by Top 25%/Top 50%/Bottom 50%/Bottom 25%, reusable for Labor %, FOB % and every other
// primary metric -- not a one-off build per metric.
//
// Deliberately a THIN registry over engine/metric-source.js's own METRIC_SOURCES (direction,
// auto-first sourcing) rather than a fourth parallel metric registry -- see
// memory/dispatch-trend-report-2026-09-14.md for why (this repo already has metric-source.js,
// signal-registry.js's METRIC_FLAT, and smart-targets.js's METRICS; the "measure it" standing
// rule against introducing yet another one applies here). metricRate/metricSeries are the same
// primitives Trend Explorer, Signals and the At-A-Glance tiles already read for these fields.
import { metricRate, metricSeries, metricDirection, metricSumRatio } from './metric-source.js';
import { lastClosedBusinessDay } from '../utils/date.js';
import { locsForWindow, unpadLoc } from '../constants.js';

const _iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

function monthRange(y, m) {
  const s = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const e = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { s, e };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthLabel(y, m) { return `${MONTH_NAMES[m - 1]} ${y}`; }

// Primary-metrics registry: label/unit/fmt for display, `agg` says how to roll many stores (or
// many days) into one number -- 'sum' for a real volume total (sales, guest count), 'rate' for
// everything metricRate already knows how to Sum/Sum (falling back to a mean-of-daily only when
// no ratio legs resolve -- see metric-source.js's own ROLLUP CAVEAT). Every key here already
// exists in METRIC_SOURCES with a real `direction`, so "higher/lower is better" is never
// re-decided here.
export const TREND_REPORT_METRICS = [
  { key: 'sales', label: 'Sales', unit: '$', agg: 'sum' },
  { key: 'gc', label: 'Guest Count', unit: '#', agg: 'sum' },
  { key: 'laborPct', label: 'Labor %', unit: 'pct', agg: 'rate' },
  { key: 'fobPct', label: 'FOB %', unit: 'pct', agg: 'rate' },
  { key: 'tpph', label: 'TPPH', unit: 'num', agg: 'rate' },
  { key: 'oepe', label: 'OEPE', unit: 'sec', agg: 'rate' },
  { key: 'r2p', label: 'R2P', unit: 'sec', agg: 'rate' },
  { key: 'avgCheck', label: 'Avg Check', unit: '$$', agg: 'rate' },
  { key: 'cashOSPct', label: 'Cash O/S %', unit: 'pct', agg: 'rate' },
  { key: 'discPct', label: 'Disc %', unit: 'pct', agg: 'rate' },
].map(m => ({ ...m, direction: metricDirection(m.key) }));

export function findTrendMetric(key) {
  return TREND_REPORT_METRICS.find(m => m.key === key) || null;
}

export function fmtTrendValue(v, unit) {
  if (v == null || isNaN(v)) return '—';
  if (unit === 'pct') return (v * 100).toFixed(2) + '%';
  // '$$' -- a per-transaction dollar figure (Avg Check) where cents matter; '$' -- a period
  // total (Sales), where cents are noise on a number already in the thousands+.
  if (unit === '$$') return '$' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (unit === '$') return '$' + Math.round(v).toLocaleString();
  if (unit === 'sec') return Math.round(v) + 's';
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

// The three stacked report periods, anchored on `asOf` (defaults to the last CLOSED business
// day -- never a naive "today", which would count a still-filling day as complete). Current MTD
// deliberately ends at asOf, not the calendar month end -- "completed days only" per the owner's
// exact wording.
export function trendReportPeriods(asOf = lastClosedBusinessDay()) {
  const d = new Date(asOf);
  const y = d.getFullYear(), m = d.getMonth() + 1;
  const mtd = { key: 'mtd', label: `Current MTD (thru ${MONTH_NAMES[m - 1]} ${d.getDate()})`, s: `${y}-${String(m).padStart(2, '0')}-01`, e: _iso(d) };
  let ly = y, lm = m - 1; if (lm === 0) { lm = 12; ly -= 1; }
  const lastMonth = { key: 'lastMonth', label: monthLabel(ly, lm), ...monthRange(ly, lm) };
  let l2y = ly, l2m = lm - 1; if (l2m === 0) { l2m = 12; l2y -= 1; }
  const twoBack = { key: 'twoBack', label: monthLabel(l2y, l2m), ...monthRange(l2y, l2m) };
  return [mtd, lastMonth, twoBack];
}

// ── FOB % for a calendar period (2026-12-15, Performance Trends vs Operations Report) ─────────────
// qsr_fob / fob_rows are CUMULATIVE month-to-date snapshots, not daily amounts: the pull wrote one
// snapshot into every date row until it refreshed (Nov 1-16 all hold the same ~Nov-16 MTD figures).
// metricRate('fobPct') Σs the legs across the days in range, which is only right while every day
// holds the same snapshot -- and since the QSRSoft pause the freshest data is NOT in those rows:
//   - qsr_fob stops at the 2026-11-17 snapshot (Σ prod sales $4.78M = about half of November), so
//     the panel showed 3.87% for "Nov" against the full-month 3.98%;
//   - the Contributors report the owner still uploads (qsr_fob rows dated 11-29 / 11-30 / 12-14) has
//     all six FOB dollar legs but no `prod_sales_amt`, so the chain's denominator was null and Dec read
//     blank;
//   - fob_rows holds the Operations Report FOB sheet (Nov full month, 27 stores, $9,072,461 / 3.980%).
// So: per store, take the FRESHEST snapshot dated inside the range (a later as-of date always beats an
// earlier one -- a stale auto row must not beat newer settled data), then sum dollars across stores
// (Σ FOB $ ÷ Σ product sales, never an average of store percentages). Ties on as-of date prefer a
// snapshot carrying its OWN sales base: qsr_fob with prod_sales_amt, then fob_rows, then a
// Contributors snapshot whose base is rebuilt as Σ resolved product sales from the 1st through its
// as-of date (the FOB sheet's "Prod Net Sales" ties to Σ Product Sales: Nov $9,134,326 vs $9,134,326).
// A snapshot is only valid for a range that starts on the 1st (it is month-to-date by construction)
// and whose own base is within 10% of the resolved sales over the same days -- that rejects the mis-
// dated mid-month fob_rows row (dated 2026-11-01, $5.08M = half a month). No snapshot for a store ->
// that store falls back to the old chain's own legs. Returns null if nothing resolves at all.
const _FOB_LEGS = ['compWasteAmt', 'rawWasteAmt', 'condimentsAmt', 'empMgrMealsAmt', 'statVarianceAmt', 'unexplainedAmt'];
const _FOB_RANK = { qsr_fob: 0, fob_rows: 1, contributors: 2 };
const _dISO = d => (d instanceof Date ? _iso(d) : String(d).slice(0, 10));
const _locKey = unpadLoc;

function _salesBetween(ds, loc, s, e) {
  const series = metricSeries(ds, loc, { s, e }, 'sales');
  let sum = 0, n = 0;
  for (const k in series) { sum += series[k]; n++; }
  return { sum, n };
}

export function fobSnapshotPeriod(ds, locs, range) {
  if (!ds || !range || String(range.s).slice(8, 10) !== '01') return null;
  const list = (Array.isArray(locs) ? locs : [locs]).map(_locKey);
  const wanted = new Set(list);
  const cands = {};   // loc -> every candidate snapshot; the freshest VALID one is used
  const consider = (loc, c) => { (cands[loc] || (cands[loc] = [])).push(c); };
  for (const r of (ds.qsrFobRows || [])) {
    if (!r || r.loc == null || !r.date) continue;
    const loc = _locKey(r.loc);
    if (!wanted.has(loc)) continue;
    const d = _dISO(r.date);
    if (d < range.s || d > range.e) continue;
    if (_FOB_LEGS.some(k => r[k] == null || isNaN(r[k]))) continue;
    const num = _FOB_LEGS.reduce((a, k) => a + Number(r[k]), 0);
    if (r.prodSalesAmt > 0) consider(loc, { asOf: d, kind: 'qsr_fob', num, den: r.prodSalesAmt });
    else consider(loc, { asOf: d, kind: 'contributors', num, den: null });
  }
  for (const r of (ds.fobRows || [])) {
    if (!r || r.loc == null || !r.date) continue;
    const loc = _locKey(r.loc);
    if (!wanted.has(loc)) continue;
    const d = _dISO(r.date);
    if (d < range.s || d > range.e) continue;
    if (!(r.sales > 0) || r.fobPct == null || isNaN(r.fobPct)) continue;
    consider(loc, { asOf: d, kind: 'fob_rows', num: r.sales * r.fobPct, den: r.sales });
  }
  let num = 0, den = 0, n = 0;
  const kinds = {};
  for (const loc of list) {
    // Freshest as-of first; ties prefer a snapshot carrying its own base. If the freshest fails its
    // base check, the next-freshest valid one is used (a bad newest row must not hide a good older one).
    const ordered = (cands[loc] || []).slice().sort((a, b) => (a.asOf < b.asOf ? 1 : a.asOf > b.asOf ? -1 : _FOB_RANK[a.kind] - _FOB_RANK[b.kind]));
    let used = null, c = null;
    for (const cand of ordered) {
      const base = _salesBetween(ds, loc, range.s, cand.asOf);
      if (cand.den == null) { if (base.n && base.sum > 0) used = { num: cand.num, den: base.sum }; }
      else if (base.n ? (cand.den >= base.sum * 0.9 && cand.den <= base.sum * 1.1)
        // no resolved sales up to its as-of date: unverifiable if the store has none at all in the range,
        // but a snapshot dated BEFORE the store's first sale in the range carries a base it cannot own.
        : !_salesBetween(ds, loc, range.s, range.e).n) used = { num: cand.num, den: cand.den };
      if (used) { c = cand; break; }
    }
    if (used) { num += used.num; den += used.den; n++; kinds[c.kind] = (kinds[c.kind] || 0) + 1; continue; }
    const sr = metricSumRatio(ds, [loc], range, 'fobPct');
    if (sr) { num += sr.numSum; den += sr.denSum; n++; kinds.chain = (kinds.chain || 0) + 1; }
  }
  return n && den > 0 ? { value: num / den, num, den, n, kinds } : null;
}

function periodValue(ds, locs, range, metric) {
  const list = Array.isArray(locs) ? locs : [locs];
  if (metric.key === 'fobPct') {
    const snap = fobSnapshotPeriod(ds, list, range);
    if (snap) return snap.value;
  }
  if (metric.agg === 'sum') {
    let sum = 0, has = false;
    for (const loc of list) {
      const series = metricSeries(ds, loc, range, metric.key);
      for (const k in series) { if (series[k] != null) { sum += series[k]; has = true; } }
    }
    return has ? sum : null;
  }
  return metricRate(ds, list, range, metric.key);
}

// Best store first (rank 1), worst last. `pct` is a 0-100 percentile where 100 = best --
// used by rankFilterRows below so "top"/"bottom" always means "best"/"worst" regardless of
// whether higher or lower is good for this metric.
function withRanks(rows, direction) {
  const sorted = [...rows].sort((a, b) => (direction === 'lower' ? a.value - b.value : b.value - a.value));
  const n = sorted.length;
  return sorted.map((r, i) => ({ ...r, rank: i + 1, pct: n > 1 ? Math.round((1 - i / (n - 1)) * 100) : 100 }));
}

// mode: 'all' | 'top25' | 'top50' | 'bottom50' | 'bottom25' -- "any other option" the owner
// asked for: bottom cuts, for finding who needs the most help, are the natural mirror of a
// top cut and cost nothing extra to add.
export const RANK_MODES = [
  { id: 'all', label: 'All Locations' },
  { id: 'top25', label: 'Top 25%' },
  { id: 'top50', label: 'Top 50%' },
  { id: 'bottom50', label: 'Bottom 50%' },
  { id: 'bottom25', label: 'Bottom 25%' },
];

export function rankFilterRows(rankedRows, mode) {
  if (mode === 'top25') return rankedRows.filter(r => r.pct >= 75);
  if (mode === 'top50') return rankedRows.filter(r => r.pct >= 50);
  if (mode === 'bottom50') return rankedRows.filter(r => r.pct <= 50);
  if (mode === 'bottom25') return rankedRows.filter(r => r.pct <= 25);
  return rankedRows;
}

// Inclusive day count for a {s,e} ISO-date range -- Current MTD is always SHORTER than the two
// full-month periods beside it (13 days vs ~30), so this is what pace() below needs to turn a
// raw period total into something comparable across periods of different length.
function daysInRange(s, e) {
  return Math.round((new Date(e) - new Date(s)) / 864e5) + 1;
}

// For each period: {..period, combined: value|null, pace: value|null, rows: [{loc, value, rank,
// pct}], n}. `locs` never fabricates a row for a store with no data that period -- absence is
// honest, matching the standing rule the Smart Targets backtest already established.
//
// `combined` is the real period total/rate -- what the headline number and the per-store table
// both correctly show, unchanged. `pace` is a SEPARATE field added here (owner-reported bug,
// 2026-10-14): for a 'sum' metric (Sales, Guest Count), `combined` is a raw total that scales
// with how many days are in the period -- Current MTD (13 days, "completed days only" per this
// file's own trendReportPeriods comment) will always look like a cliff next to two full ~30-day
// months even when the underlying daily rate is flat or improving, and the trend line's own
// red/green coloring (MiniTrend in the view, comparing raw combined values point-to-point) read
// as "bad" almost every month purely from day-count, not performance. `pace` divides a 'sum'
// metric's combined total by its own period's day count, so every period becomes a comparable
// average-$-per-day figure; a 'rate' metric (Labor %, FOB %, TPPH, etc.) is already day-count-
// independent via metricRate's own Sum/Sum math, so pace === combined there, unchanged. Used by
// the view's trend-line sparkline ONLY -- never for the headline number or the per-store table,
// both of which correctly show the real period total.
export function computeTrendReport(ds, metric, locs, periods) {
  return periods.map(period => {
    const range = { s: period.s, e: period.e };
    const combined = periodValue(ds, locs, range, metric);
    const pace = combined == null ? null : metric.agg === 'sum' ? combined / daysInRange(period.s, period.e) : combined;
    const raw = locs
      .map(loc => ({ loc, value: periodValue(ds, [loc], range, metric) }))
      .filter(r => r.value != null);
    const rows = metric.direction ? withRanks(raw, metric.direction) : raw.map((r, i) => ({ ...r, rank: i + 1, pct: null }));
    return { ...period, combined, pace, rows, n: rows.length };
  });
}

// ── Scope Summary -- the owner's own email table (2026-09-14: "for the first project, I also
// send this out in the same email") ────────────────────────────────────────────────────────
// A compact Month x [Sales/GC/Labor/FOB] scorecard, one per scope (Combined/OK/FL), covering the
// last 3 COMPLETE calendar months plus current MTD -- a different period shape than the
// per-metric drill-down above (which follows the original "MTD/last month/two-back" 3-section
// spec), because it reproduces the owner's actual reference table exactly rather than reusing
// the drill-down's periods for convenience.
//
// Sales/GC are vs-LY comps. HEADLINE = comparable stores only (periodComparableComp, 2026-12-15);
// the all-stores comp is kept as a labeled second line. Both are computed from calendar-range sums
// (this period's raw total vs. the exact same month/day range one year earlier), never engine/vs-ly.js's
// matchedVsLY. That's a deliberate reversal of the first version of this feature (owner-caught
// bug, 2026-09-14): matchedVsLY sums each DAY against ITS OWN 364-day-back/matched-weekday
// value (qsr_daily_activity_rollup's `ly_product_sales`/`ly_transactions` shadow fields) --
// correct for a week-shaped window, but wrong for a calendar MONTH, because the set of "last
// year" days it lands on is weekday-shifted, not the actual prior-year calendar month. This is
// the EXACT bug class scripts/refresh-projections-workbook.py's own docstring already documents
// and fixes for its own monthly comps ("Monthly comps use genuine calendar-to-calendar sums, not
// the `ly_` shadow fields" -- up to +5.2pp off on a real measured case); this file repeats that
// fix, generalized to any {s,e} range (so a partial-month MTD row compares against the SAME
// partial-month range last year, not a full prior month). Labor/FOB are unchanged -- true period
// Σ÷Σ rates via the same periodValue used above; the owner did not report those as wrong, and
// nothing here suggests their underlying sourcing is.
const _parseISODate = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return { y, m, d }; };

// Exact calendar-year-back date string, no Date-object arithmetic (no DST/timezone risk on a
// pure calendar date) -- Feb 29 shifted onto a non-leap year simply never matches a real row,
// which is the correct "absence is honest" degradation, not a crash or a silently wrong date.
export function shiftYearBack(dateISO) {
  const { y, m, d } = _parseISODate(dateISO);
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function sumFieldInRange(rows, locs, range, field) {
  const locSet = new Set(locs.map(String));
  let sum = 0, n = 0;
  for (const r of (rows || [])) {
    if (!r || r[field] == null || !locSet.has(String(r.loc)) || !r.date) continue;
    const dISO = r.date instanceof Date ? _iso(r.date) : String(r.date).slice(0, 10);
    if (dISO >= range.s && dISO <= range.e) { sum += r[field]; n++; }
  }
  return { sum, n };
}

// A genuine calendar-year-over-year comparison: `range`'s own total vs. the exact same
// month/day span shifted back one year, both summed independently from real per-day rows
// (never a `ly_*` shadow field). Absence is honest: null when either side has no data at all,
// or the LY side sums to <= 0 (nothing to divide by) -- never a fabricated 0%.
export function periodRealComp(rows, locs, range, field) {
  const lyRange = { s: shiftYearBack(range.s), e: shiftYearBack(range.e) };
  const cur = sumFieldInRange(rows, locs, range, field);
  const ly = sumFieldInRange(rows, locs, lyRange, field);
  if (!cur.n || !ly.n || ly.sum <= 0) return null;
  return { cur: cur.sum, ly: ly.sum, pct: (cur.sum - ly.sum) / ly.sum };
}

// ── Comparable-store comp (owner-approved 2026-12-15, Pass decision dec-trends-comp-store-basis) ──
// periodRealComp above is the ALL-STORES comp: this period's real total vs the same date range a
// year earlier, summed independently. It therefore counts store-days that have NO last-year base --
// a new store (Ponce de Leon, open 2026-03-13) and a relocation (new Lindsay 44689, open
// 2026-11-16) add current dollars against nothing, and a closed store (old Lindsay 18213, closed
// 2026-11-10) leaves last-year dollars against nothing. Measured on the owner's Operations Reports:
// Nov Sales all-stores +2.42% vs comparable +0.20%, GC -1.30% vs -3.26%; Dec 1-14 Sales +4.22% vs
// +1.41%, GC -0.23% vs -2.86% (about $216K of December current sales has no LY base, ~2.8 pts).
//
// DEFINITION OF "COMPARABLE" (documented in memory/finding-trends-comp-store-basis-2026-12-15.md):
//   A store-day counts toward the comp ONLY when BOTH the current day AND the same calendar date one
//   year earlier carry real data (> 0) for that field, in the one row stream the caller passes in.
//   Both legs of the ratio are summed over exactly those store-days, so numerator and denominator
//   always cover the identical stores and dates.
// Why this and not "store open >= 13 months": (1) it is the SAME rule engine/vs-ly.js's matchedVsLY
// already applies ("a day counts on BOTH sides only when it has real data this year AND a
// comparable last-year value") and the rule the owner's matched-day figures were measured with --
// the workbook-derived +0.20% / -3.26% / +1.41% / -2.86% are this rule exactly; (2) it needs no
// configuration (settings.storeOpenDates is empty by default in constants.js, so an open-date rule
// would silently do nothing until someone filled it in); (3) it also handles a closed store
// correctly -- after a store closes its current day is 0, so those days drop out instead of
// dragging the comp with last-year dollars that have no current twin.
// Why NOT a call to matchedVsLY itself: that function pairs each day with the 364-day-back
// (matched-WEEKDAY) value from `ds`'s ly_* shadow fields, which is precisely what the 2026-09-14
// owner-caught bug removed from this table (a calendar month must compare to the real prior-year
// calendar month, not a weekday-shifted set of days), and it reads `ds`, which only holds ~60 days.
// So this reuses matchedVsLY's RULE (both sides real, > 0) on THIS table's own calendar-date PAIRING
// and its own full-year row stream -- one rule, not a third competing definition.
//
// A closed store's in-window days still count (it is just another loc in `locs` whose rows exist);
// nothing here consults storeLifecycle or any active-roster filter -- totals include a store for the
// days it traded, and only the CALLER's `locs` list decides who is in scope.
//
// Returns {cur, ly, pct, days, stores, noLyLocs, noCurLocs, excludedDays, excludedCur, all}:
//   cur/ly/pct -- the comparable-store comp (pct null when no store-day is comparable)
//   days/stores -- how many store-days / stores that comp rests on
//   noLyLocs -- stores with current data in the window but NO comparable day (new/relocated)
//   noCurLocs -- stores with last-year data but NO current data in the window (closed)
//   excludedDays/excludedCur -- current-side store-days (and their $/GC) left out as non-comparable
//   all -- periodRealComp's all-stores comp for the same range, unchanged, or null
export function periodComparableComp(rows, locs, range, field) {
  const lyRange = { s: shiftYearBack(range.s), e: shiftYearBack(range.e) };
  const locSet = new Set((locs || []).map(String));
  const curBy = {}, lyBy = {};
  for (const r of (rows || [])) {
    if (!r || r[field] == null || !r.date) continue;
    const L = String(r.loc);
    if (!locSet.has(L)) continue;
    const d = r.date instanceof Date ? _iso(r.date) : String(r.date).slice(0, 10);
    const bucket = d >= range.s && d <= range.e ? curBy : (d >= lyRange.s && d <= lyRange.e ? lyBy : null);
    if (!bucket) continue;
    if (!bucket[L]) bucket[L] = {};
    bucket[L][d] = (bucket[L][d] || 0) + r[field];
  }
  let cur = 0, ly = 0, days = 0, excludedDays = 0, excludedCur = 0;
  const matchedStores = new Set(), noLyLocs = [], noCurLocs = [];
  for (const L of Object.keys(curBy)) {
    let hasCur = false, hasMatch = false;
    for (const d of Object.keys(curBy[L])) {
      const v = curBy[L][d];
      if (!(v > 0)) continue;
      hasCur = true;
      const l = lyBy[L] ? lyBy[L][shiftYearBack(d)] : null;
      if (l > 0) { cur += v; ly += l; days++; hasMatch = true; }
      else { excludedDays++; excludedCur += v; }
    }
    if (hasMatch) matchedStores.add(L);
    else if (hasCur) noLyLocs.push(L);
  }
  for (const L of Object.keys(lyBy)) {
    const hasLy = Object.keys(lyBy[L]).some(d => lyBy[L][d] > 0);
    const hasCur = curBy[L] && Object.keys(curBy[L]).some(d => curBy[L][d] > 0);
    if (hasLy && !hasCur) noCurLocs.push(L);
  }
  const all = periodRealComp(rows, locs, range, field);
  return {
    cur, ly, pct: days > 0 && ly > 0 ? (cur - ly) / ly : null, days, stores: matchedStores.size,
    noLyLocs: noLyLocs.sort(), noCurLocs: noCurLocs.sort(), excludedDays, excludedCur, all,
  };
}

// Signed percent for a comp ("+0.20%" / "-3.26%"), 2 decimals like fmtTrendValue's pct. A comp is
// a change, so the sign is part of the answer; Labor %/FOB % are levels and stay unsigned.
export function fmtCompPct(v) {
  if (v == null || isNaN(v)) return '—';
  const p = v * 100;
  return (p > 0 ? '+' : '') + p.toFixed(2) + '%';
}

// The one-line, plain-words second line under a comp headline: the all-stores figure (so it still
// ties to the Operations Report) plus WHY it differs. e.g.
//   "All stores (incl. 2 without last-year, 1 with no sales this year): +4.22%"
export function allStoresCompLine(comp) {
  if (!comp || !comp.all) return null;
  const bits = [];
  if (comp.noLyLocs.length) bits.push(`${comp.noLyLocs.length} without last-year`);
  if (comp.noCurLocs.length) bits.push(`${comp.noCurLocs.length} with no sales this year`);
  return `All stores${bits.length ? ' (incl. ' + bits.join(', ') + ')' : ''}: ${fmtCompPct(comp.all.pct)}`;
}

// `asOf` may be a Date (what lastClosedBusinessDay() returns) or a 'YYYY-MM-DD' string (what the
// panel's As-of control holds). A bare `new Date('2026-12-14')` parses as UTC midnight, which is
// the evening of Dec 13 in any US time zone -- so a string is always read as LOCAL midnight here.
function _asDate(asOf) {
  if (typeof asOf === 'string') return new Date(asOf.slice(0, 10) + 'T00:00:00');
  return new Date(asOf);
}

// Email Summary "As of" rules (owner ask 2026-12-16: "lost date selector here. this is the panel i need to get
// data for my email" -- the monthly PRELIMINARY email for next month's forecasts).
//   max = the last CLOSED business day (never an in-progress day, never the future);
//   min = the first of the month 12 months before max's month. That keeps the deepest fetch (asOf at min:
//         3 trailing months + 1 year of LY legs, ~27 months from today, ~840 days, ~22.7k rollup rows) inside
//         loadQsrActSummary's 30-page x 1000-row paginated ceiling -- a deeper asOf would silently drop the
//         OLDEST rows (the LY legs) and report success, the truncation this file's loader already shipped once.
export function summaryAsOfBounds(lcbd = lastClosedBusinessDay()) {
  const d = _asDate(lcbd);
  return { min: _iso(new Date(d.getFullYear(), d.getMonth() - 12, 1)), max: _iso(d) };
}

// A picked value is usable only if it is a real calendar date inside [min, max]. Anything else (empty,
// 2026-02-30, an in-progress "today", a future day, older than min) -> null, so the caller ignores it.
export function validSummaryAsOf(iso, lcbd = lastClosedBusinessDay()) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = _asDate(iso);
  if (isNaN(d) || _iso(d) !== iso) return null;
  const { min, max } = summaryAsOfBounds(lcbd);
  return iso >= min && iso <= max ? iso : null;
}

// How many days of qsr_daily_activity_rollup history (via loadQsrActSummary(daysBack)) the
// Email Summary view needs fetched to cover every period's LY leg, not just whatever the app's
// already-loaded `ds` happens to hold -- the app's default load window is 60 days (App.js's
// `_stQsrsoftActSummary`), nowhere near enough to reach a full calendar year back from the
// OLDEST of the 3 trailing months. +7 buffers month-length/leap-day edges.
// The loader counts back from NOW, not from `asOf`. `ref` is the day the span is measured FROM: it defaults to
// `asOf` (the original single-argument contract: with asOf = the last closed day this is the figure it always
// was). A caller whose asOf can be OLDER than today MUST pass `ref` = the last closed business day, otherwise the
// span is short by exactly the gap and the LY legs of every comp silently go missing (the Email Summary's As-of
// control passes it). The 7-day buffer absorbs the <= 2 days between that last closed day and now.
export function scopeSummaryFetchDaysBack(asOf = lastClosedBusinessDay(), ref = asOf) {
  const oldestStart = trailingCompleteMonths(3, asOf)[0].s;
  const lyStart = shiftYearBack(oldestStart);
  const days = Math.ceil((Math.max(_asDate(ref), _asDate(asOf)) - new Date(lyStart + 'T00:00:00')) / 86400000);
  return days + 7;
}

export function trailingCompleteMonths(n, asOf = lastClosedBusinessDay()) {
  const d = _asDate(asOf);
  const y = d.getFullYear(), m = d.getMonth() + 1;
  const out = [];
  for (let i = n; i >= 1; i--) {
    let my = y, mm = m - i;
    while (mm <= 0) { mm += 12; my -= 1; }
    out.push({ key: `m-${my}-${String(mm).padStart(2, '0')}`, label: monthLabel(my, mm), ...monthRange(my, mm) });
  }
  return out;
}

// The row after the 3 trailing months: the month `asOf` falls in, from the 1st through asOf.
// DECISION (asOf on the LAST day of a month, 2026-12-16): that month is complete, so the row is the full
// month and says so ("Nov (Full Month - 30 Days)", not "MTD") -- and the trailing months stay the 3 before
// it. There is no "MTD of the next month": asOf can't see past itself, and the next month has 0 days. This is
// what a preliminary monthly email wants once a month closes: Aug, Sep, Oct + the finished Nov. It is also
// the existing arithmetic unchanged (month-of-asOf is already the last row), so the only change is the label
// and `complete:true`; the key stays 'mtd' so nothing keyed on it moves.
export function currentMtdPeriod(asOf = lastClosedBusinessDay()) {
  const d = _asDate(asOf);
  const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
  const complete = day === new Date(y, m, 0).getDate();
  return {
    key: 'mtd',
    label: complete ? `${MONTH_NAMES[m - 1]} (Full Month - ${day} Days)` : `${MONTH_NAMES[m - 1]} (MTD - ${day} Day${day === 1 ? '' : 's'})`,
    s: `${y}-${String(m).padStart(2, '0')}-01`, e: _iso(d), complete,
  };
}

// Default period set for the scope summary: 3 trailing complete months, then current MTD --
// matching the owner's reference table's row order exactly (oldest first, MTD last).
export function scopeSummaryPeriods(asOf = lastClosedBusinessDay()) {
  return [...trailingCompleteMonths(3, asOf), currentMtdPeriod(asOf)];
}

// `actRows`: real per-day {loc, date, sales, gc} rows -- deliberately NOT read from `ds`, which
// (per App.js's own default load) only carries a 60-day trailing window, nowhere near the ~1
// year of history a real calendar-YoY comp needs for the OLDEST of the 3 trailing months. The
// view fetches its own broader window (scopeSummaryFetchDaysBack) once, on entering this mode,
// and passes the result in here.
//
// `extra.closedLocs` (Duet card 5 review): `locs` is the ACTIVE roster. A store that closed mid-window still
// traded part of it, and the all-stores line must tie to the Operations Report, which includes those days -- so
// per PERIOD the locs are widened with any closed store that was open on some day of that period
// (constants.js locsForWindow). The comparable headline is unaffected (a closed store has no this-year days in a
// later window, and in an earlier one its same-store days count exactly as they always did).
export function computeScopeSummary(ds, actRows, activeLocs, periods, extra) {
  const laborMetric = findTrendMetric('laborPct');
  const fobMetric = findTrendMetric('fobPct');
  return periods.map(period => {
    const range = { s: period.s, e: period.e };
    // A comp has TWO legs: a closed store that traded in the window (this-year leg) OR in the same dates last year
    // (LY leg -- old Lindsay's December LY dollars are in the Operations Report's LY column even though it has no
    // December sales). Either way it is part of the all-stores line, so widen with both windows.
    const lyS = shiftYearBack(period.s), lyE = shiftYearBack(period.e);
    const locs = locsForWindow(
      locsForWindow(activeLocs, extra && extra.closedLocs, period.s, period.e, extra && extra.lifecycle, extra && extra.openDates),
      extra && extra.closedLocs, lyS, lyE, extra && extra.lifecycle, extra && extra.openDates);
    // Headline = COMPARABLE-store comp (periodComparableComp); the all-stores comp rides along as
    // salesAllPct/gcAllPct + a ready-made plain-words line (salesAllLine/gcAllLine) so the view,
    // CSV and print all say the same thing. salesComp/gcComp keep the full detail for drill-down.
    const salesComp = periodComparableComp(actRows, locs, range, 'sales');
    const gcComp = periodComparableComp(actRows, locs, range, 'gc');
    return {
      ...period,
      salesPct: salesComp.pct,
      gcPct: gcComp.pct,
      salesAllPct: salesComp.all ? salesComp.all.pct : null,
      gcAllPct: gcComp.all ? gcComp.all.pct : null,
      salesAllLine: allStoresCompLine(salesComp),
      gcAllLine: allStoresCompLine(gcComp),
      salesComp, gcComp,
      laborPct: periodValue(ds, locs, range, laborMetric),
      fobPct: periodValue(ds, locs, range, fobMetric),
    };
  });
}
