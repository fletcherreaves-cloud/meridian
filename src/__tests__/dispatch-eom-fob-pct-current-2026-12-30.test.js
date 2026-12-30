// @ts-nocheck
// Owner report 2026-12-30: the Food-Cost Diagnosis strip showed "— · $5,492" (no FOB %), 16 days old. fob-current.js fills the missing
// product-sales base and adds the Operations Report's newer snapshot. Synthetic numbers, same shapes the loaders return.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { currentFobRows, mtdProductSales } from '../engine/fob-current.js';
import { fobSnapshotByStore } from '../engine/eom-inventory.js';
import { formatDiagnosisReport, runDiagnosis } from '../engine/eom-diagnosis.js';
import { FALLBACK_STORE_OPEN_DATES } from '../constants.js';
import { metricSumRatio } from '../engine/metric-source.js';

const iso = n => `2026-12-${String(n).padStart(2, '0')}`;
const day = s => new Date(s + 'T00:00:00');
const salesRows = (through, { loc = '3708', per = 10000, zero = [], skip = [] } = {}) => {
  const out = [];
  for (let n = 1; n <= through; n++) if (!skip.includes(n)) out.push({ loc, date: day(iso(n)), productSales: zero.includes(n) ? 0 : per, sales: per });
  return out;
};
const contrib = (date, over = {}) => ({ loc: '0003708', date, prodSalesAmt: null, compWasteAmt: 200, rawWasteAmt: 1000, condimentsAmt: 5000,
  empMgrMealsAmt: 600, statVarianceAmt: 4000, unexplainedAmt: -100, discountCouponsAmt: 1000, totalBaseFood: 60000, updatedAt: `${date}T14:00:00Z`, ...over });
const report = (asOf, stamp, over = {}) => ({ loc: '3708', date: day(stamp), asOfDate: asOf, sales: 270000, fobPct: 0.0403, fobDollar: 10890.5, baseFoodPct: 0.23,
  compWaste: 0.0011, rawWaste: 0.0049, condiment: 0.0187, empMeal: 0.0024, statVar: 0.0135, unexplained: -0.0002, discCoupon: 0.004, uploadedAt: `${stamp}T14:00:00Z`, ...over });
const snap = (ds, rows) => fobSnapshotByStore(currentFobRows(ds, rows), '2026-12')['0003708'];

describe('sales base for a snapshot that has none', () => {
  it('divides by month-to-date product sales, a closed day counting as covered', () => {
    const ds = { opsSalesRows: salesRows(29, { zero: [25] }) };
    expect(mtdProductSales(ds, '0003708', iso(30))).toBe(280000);
    const s = snap(ds, [contrib(iso(30))]);
    expect(s.sales).toBe(280000);
    expect(s.fobPct).toBeCloseTo(10700 / 280000, 8);
    expect(s.asOf).toBe(iso(30));
  });
  it('stays blank rather than inflating the percent when an earlier day has no sales', () => {
    const ds = { opsSalesRows: salesRows(29, { skip: [12] }) };
    expect(snap(ds, [contrib(iso(30))]).fobPct).toBe(null);
  });
  it('a store that opened mid-month is not blank for the days before it opened', () => {
    const open = FALLBACK_STORE_OPEN_DATES['44689'];
    expect(open).toMatch(/^\d{4}-\d{2}-\d{2}/);
    const ym = open.slice(0, 7), d0 = Number(open.slice(8, 10));
    const rows = [0, 1, 2].map(i => ({ loc: '44689', date: day(`${ym}-${String(d0 + i).padStart(2, '0')}`), productSales: 9000 }));
    expect(mtdProductSales({ opsSalesRows: rows }, '0044689', `${ym}-${String(d0 + 2).padStart(2, '0')}`)).toBe(27000);
  });
  it('never touches a row that carries its own sales', () => {
    const row = contrib(iso(10), { prodSalesAmt: 90000 });
    expect(currentFobRows({ opsSalesRows: salesRows(29) }, [row])[0]).toBe(row);
  });
});

describe('newest snapshot wins', () => {
  const ds = { opsSalesRows: salesRows(29, { zero: [25, 26] }), fobRows: [report(iso(29), iso(30))] };
  it('uses the Operations Report when it runs later than the last Contributors file, with its own FOB total', () => {
    const s = snap(ds, [contrib(iso(14))]);
    expect(s.asOf).toBe(iso(29));
    expect(s.fob).toBe(10890.5);
    expect((s.fobPct * 100).toFixed(2)).toBe('4.03');
  });
  it('keeps a Contributors file that is newer than the report', () => {
    const s = snap(ds, [contrib(iso(30))]);
    expect(s.asOf).toBe(iso(30));
    expect(s.statv).toBe(4000);
  });
  it('same day: the later upload wins and the store keeps one row for that day', () => {
    const d2 = { ...ds, fobRows: [report(iso(29), iso(30))] };
    const rows = currentFobRows(d2, [contrib(iso(29))]);
    expect(rows).toHaveLength(1);
    expect(rows[0].fobSource).toBe('ops-report');
    const late = currentFobRows(d2, [contrib(iso(29), { updatedAt: '2026-12-30T20:00:00Z' })]);
    expect(late).toHaveLength(1);
    expect(late[0].fobSource).toBeUndefined();
  });
  it('ignores a report whose legs do not add up, or whose sales are not the month', () => {
    expect(snap({ ...ds, fobRows: [report(iso(29), iso(30), { compWaste: 0, rawWaste: 0 })] }, [contrib(iso(14))]).asOf).toBe(iso(14));
    expect(snap({ ...ds, fobRows: [report(iso(29), iso(30), { sales: 20000 })] }, [contrib(iso(14))]).asOf).toBe(iso(14));
  });
});

describe('the EOM panel and store page read the current rows', () => {
  it('every period snapshot in the EOM dashboard goes through fobNow', () => {
    const src = readFileSync('src/views/eom-dashboard.js', 'utf8');
    expect(src).toMatch(/const fobNow\s+= useMemo\(\(\) => currentFobRows\(ds, fobRows\)/);
    expect(src).not.toMatch(/fobByStore\(fobRows/);
    expect(readFileSync('src/views/store-cockpit.js', 'utf8')).toMatch(/currentFobRows\(ds, raw\)/);
  });
});

describe('T-Reds line', () => {
  it('names the before-total and after-total counts the right way round', () => {
    const txt = formatDiagnosisReport(runDiagnosis({ store: '3708', storeName: 'X', period: '2026-12', asOf: day(iso(30)), checks: [], data: {} }),
      { mode: 'full', controls: { cashOSAmt: 0, posOverAmt: 0, refundAmt: 0, tRedBCnt: 3405, tRedBPct: 0.0371, tRedACnt: 163, tRedAPct: 0.0014 } });
    expect(txt).toContain('**3405 before total** (3.71%)');
    expect(txt).toContain('**163 after total** (0.14%)');
  });
  it('has a rate when the only sales on file are the Operations Report sheet', () => {
    const ds = { ctrlRows: [{ loc: '3708', date: day(iso(28)), tRedBAmt: 230, tRedAAmt: 7 }], opsSalesRows: [{ loc: '3708', date: day(iso(28)), allNetSales: 7500, productSales: 7400, sales: 7400 }] };
    expect(metricSumRatio(ds, '3708', { s: iso(28), e: iso(28) }, 'tRedBPct').value).toBeCloseTo(230 / 7500, 8);
  });
});
