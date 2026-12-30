// @ts-nocheck
// ── Current FOB rows: the qsr_fob snapshots with their missing sales base filled in, plus the Operations Report's newer snapshot ──
// Owner report 2026-12-30 (EOM day): the Food-Cost Diagnosis strip showed "— · $5,492", dollars with no percent, dated 16 days back.
//
// Measured (service role, 2026-12-30):
//  * Every qsr_fob row since 2026-11-29 comes from the FOB Contributors workbook, which carries the six $ legs and base food but NO
//    product sales (prod_sales_amt NULL on 27 of 27 stores for each of Nov 29, Nov 30, Dec 14, and on every Dec 30 row).
//  * Month-to-date product sales from the Operations Report Sales sheet (ds.opsSalesRows) IS the base the report divides by: legs / that sum
//    reproduces the report's own FOB % within 0.01 pt on 27 of 27 stores for Nov 30.
//  * The Operations Report FOB sheet (ds.fobRows) is uploaded most days, so it is often newer than the last Contributors file.
//
// Rules:
//  1. A row that already has sales is returned untouched. A row without gets month-to-date product sales through its own date, but only
//     when every day before that date is covered. A short base would inflate the percent, so a gap leaves it blank.
//  2. The latest Operations Report snapshot of a month is added when it runs through a LATER day than the store's newest qsr_fob row in
//     that month (or that day is the same and the report was uploaded after it).
import { metricSeries } from './metric-source.js';
import { fobSnapshotsFor, fobIso } from './fob-snapshots.js';
import { unpadLoc, isStoreNotYetOpenOn, FALLBACK_STORE_OPEN_DATES } from '../constants.js';

const _iso = d => (typeof d === 'string' ? d.slice(0, 10) : fobIso(d));
const _u = l => String(unpadLoc(String(l == null ? '' : l)));
const _num = v => (v == null || v === '' || isNaN(v)) ? null : Number(v);

const _salesIdx = new WeakMap(); // ds.opsSalesRows -> Map<loc, Map<iso, product sales>>
function _opsSales(ds, loc) {
  const rows = ds?.opsSalesRows;
  if (!Array.isArray(rows)) return null;
  let idx = _salesIdx.get(rows);
  if (!idx) {
    idx = new Map();
    for (const r of rows) {
      const v = _num(r.productSales ?? r.sales);
      if (v == null || !r.date) continue;
      const L = _u(r.loc);
      (idx.get(L) || idx.set(L, new Map()).get(L)).set(_iso(r.date), v);
    }
    _salesIdx.set(rows, idx);
  }
  return idx.get(loc) || null;
}

// Month-to-date product sales for one store through `date`. null when any day before `date` has no figure at all. A reported 0 counts as
// covered (Christmas Day: closed, 0 sales), and so does a day before the store opened. `date` itself is optional: a snapshot taken in the morning has little or none of it.
export function mtdProductSales(ds, loc, date) {
  const L = _u(loc), end = _iso(date), ym = end.slice(0, 7), last = Number(end.slice(8, 10));
  const ops = _opsSales(ds, L);
  let chain = null, sum = 0;
  for (let n = 1; n <= last; n++) {
    const k = `${ym}-${String(n).padStart(2, '0')}`;
    let v = ops ? ops.get(k) : undefined;
    if (v == null) {
      chain = chain || metricSeries(ds, L, { s: new Date(`${ym}-01T00:00:00`), e: new Date(`${end}T00:00:00`) }, 'sales');
      v = chain[k];
    }
    if (v == null) { if (n < last && !isStoreNotYetOpenOn(L, FALLBACK_STORE_OPEN_DATES, k)) return null; v = 0; }
    sum += v;
  }
  return sum > 0 ? sum : null;
}

// One Operations Report FOB row (percents of its own sales) -> the qsr_fob dollar shape. null when the row is not a trustworthy
// month-to-date snapshot: its legs do not add up to its own FOB % (the Nov 30 / Dec 4 files dropped the waste columns), or its sales are
// not the month's (the Dec 19 upload covered two days). Both seen live.
function _fromReport(ds, snap, paddedLoc) {
  const r = snap.row, s = snap.sales, pct = _num(r.fobPct);
  if (!(s > 0) || pct == null) return null;
  const six = ['compWaste', 'rawWaste', 'condiment', 'empMeal', 'statVar', 'unexplained'].map(k => _num(r[k]) || 0);
  if (Math.abs(six.reduce((a, b) => a + b, 0) - pct) > 0.0005) return null;
  const mtd = mtdProductSales(ds, r.loc, snap.asOf);
  if (mtd != null && (s < mtd * 0.85 || s > mtd * 1.05)) return null;
  const [compWasteAmt, rawWasteAmt, condimentsAmt, empMgrMealsAmt, statVarianceAmt, unexplainedAmt] = six.map(p => p * s);
  const fd = _num(r.fobDollar), base = _num(r.baseFoodPct);
  return {
    loc: paddedLoc, date: fobIso(snap.asOf), prodSalesAmt: s,
    compWasteAmt, rawWasteAmt, condimentsAmt, empMgrMealsAmt, statVarianceAmt, unexplainedAmt,
    discountCouponsAmt: (_num(r.discCoupon) || 0) * s,
    totalBaseFood: base > 0 ? base * s : null,
    // The report's own FOB total. The legs above are rebuilt from percents rounded to 0.01, so their sum can sit a few dollars off it.
    fobAmt: fd ? fd : pct * s,
    fobSource: 'ops-report', updatedAt: r.uploadedAt || r.updatedAt || null,
  };
}

const _cache = new WeakMap(); // rows -> { sales, fob, out }
export function currentFobRows(ds, rows) {
  if (!Array.isArray(rows)) return rows || [];
  const hit = _cache.get(rows);
  if (hit && hit.ds === ds) return hit.out;
  const newest = new Map();   // "loc|YYYY-MM" -> { k, row }
  const out = rows.map(r => {
    const k = _iso(r.date), L = _u(r.loc), mk = `${L}|${k.slice(0, 7)}`, cur = newest.get(mk);
    if (!cur || k > cur.k) newest.set(mk, { k, row: r });
    if (_num(r.prodSalesAmt) > 0) return r;
    // A row with no dollars either has nothing to divide.
    if (r.totalBaseFood == null && r.condimentsAmt == null && r.statVarianceAmt == null) return r;
    const s = mtdProductSales(ds, L, k);
    return s ? { ...r, prodSalesAmt: s, salesFilled: true } : r;
  });
  const locs = new Set((ds?.fobRows || []).map(r => _u(r.loc)).filter(Boolean));
  for (const L of locs) {
    const byMonth = new Map();
    for (const snap of fobSnapshotsFor(ds, L)) {
      const row = _fromReport(ds, snap, L.padStart(7, '0'));
      if (row) byMonth.set(row.date.slice(0, 7), row);   // list is ascending by as-of, so the last one kept is the latest
    }
    for (const [ym, row] of byMonth) {
      const q = newest.get(`${L}|${ym}`);
      if (q && q.k > row.date) continue;
      if (q && q.k === row.date) {
        const a = Date.parse(row.updatedAt || ''), b = Date.parse(q.row.updatedAt || '');
        if (!(a > b)) continue;
        const i = rows.indexOf(q.row); if (i >= 0) out[i] = null;   // one row per store-day
      }
      out.push(row);
    }
  }
  const res = out.filter(Boolean);
  _cache.set(rows, { ds, out: res });
  return res;
}
