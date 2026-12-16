// @ts-nocheck
// Owner 2026-12-16: "verify data accuracy on all 3 tabs". All 27 stores run through the live engine and compared to the owner's
// Operations Report exports (Dec 1-14 and Jan 1-Dec 14). Four defects found and fixed here:
//  1. P&L Food/Paper cost legs summed absent fields to a literal 0 on contributor-only snapshots -> "Total Food Cost 0.00%".
//  2. avgCheck's derive used PRODUCT sales / GC; the report (and Glimpse, the chain's first source) is ALL net sales / GC (2-4% low).
//  3. TPPH's derive divided by actHrs, which includes salaried managers; the report divides by CREW hours (18 of 27 stores 0.05-0.37 low).
//  4. Daily tab label "POS Over %" -> "POS Overring %".
import { describe, it, expect } from 'vitest';
import { fobDailyDeltas, resolveMetricForRange } from '../engine/fob-reference.js';
import { metricRate } from '../engine/metric-source.js';
import { DAILY_TARGET_METRICS } from '../engine/targets-vs-actual.js';

const D = (iso) => new Date(iso + 'T00:00:00');

describe('P&L cost legs are absent, not zero, when the snapshot carries no inventory fields', () => {
  const qsrFobRows = [
    { loc: '0005985', date: '2026-12-02', prodSalesAmt: 1000, totalBaseFood: 220, compWasteAmt: 1 },
    { loc: '0005985', date: '2026-12-03', prodSalesAmt: 2000, totalBaseFood: 440, compWasteAmt: 2 },
  ];
  it('the delta leg is null and the window falls through to the manual snapshot instead of 0', () => {
    const deltas = fobDailyDeltas({ qsrFobRows })['5985'];
    expect(deltas.every(e => e.legs.pLFoodPct === null && e.legs.pLPaperPct === null)).toBe(true);
    const ds = { qsrFobRows, fobRows: [{ loc: '5985', date: D('2026-12-16'), pLFoodPct: 0.2588, pLPaperPct: 0.0421 }] };
    const range = { s: D('2026-12-01'), e: D('2026-12-20') };
    expect(resolveMetricForRange(ds, '5985', 'totalFoodCostPct', range)).toBeCloseTo(0.2588, 6);
    expect(resolveMetricForRange(ds, '5985', 'paperCostPct', range)).toBeCloseTo(0.0421, 6);
  });
  it('with no manual snapshot either it is null (No data), never 0', () => {
    const range = { s: D('2026-12-01'), e: D('2026-12-14') };
    expect(resolveMetricForRange({ qsrFobRows }, '5985', 'totalFoodCostPct', range)).toBeNull();
  });
  it('real P&L inventory fields still produce a real delta', () => {
    const rows = [
      { loc: '0005985', date: '2026-12-02', prodSalesAmt: 1000, pnlFoodCostBegin: 500, pnlFoodCostPurchases: 300, pnlFoodCostEnd: 520 },
    ];
    expect(fobDailyDeltas({ qsrFobRows: rows })['5985'][0].legs.pLFoodPct).toBeCloseTo(280, 6);
  });
});

describe('Average Check is ALL net sales / GC, like the Operations Report', () => {
  const r = { s: D('2026-12-01'), e: D('2026-12-02') };
  const opsSalesRows = ['2026-12-01', '2026-12-02'].map(d => ({ loc: '5985', date: D(d), allNetSales: 1320, productSales: 1275, sales: 1275, stwGc: 100, gc: 100 }));
  it('uses all net sales, not product sales', () => {
    const v = metricRate({ opsSalesRows }, ['5985'], r, 'avgCheck');
    expect(v).toBeCloseTo(13.2, 6); // product-sales basis would read 12.75
  });
  it('still resolves from product sales on a day only the DAR covers', () => {
    const qsrActSummaryRows = ['2026-12-01', '2026-12-02'].map(d => ({ loc: '5985', date: D(d), sales: 1275, gc: 100 }));
    expect(metricRate({ qsrActSummaryRows }, ['5985'], r, 'avgCheck')).toBeCloseTo(12.75, 6);
  });
});

describe('TPPH divides by crew hours, not punched hours that include salaried managers', () => {
  const r = { s: D('2026-12-01'), e: D('2026-12-02') };
  const ctrlRows = ['2026-12-01', '2026-12-02'].map(d => ({ loc: '38609', date: D(d), actHrs: 204.85, crewHrs: 185.85 }));
  const glimpseRows = ['2026-12-01', '2026-12-02'].map(d => ({ loc: '38609', date: D(d), gc: 1124 }));
  it('GC / crew hours', () => {
    expect(metricRate({ ctrlRows, glimpseRows }, ['38609'], r, 'tpph')).toBeCloseTo(1124 / 185.85, 4); // 6.05 (the report); actHrs basis gave 5.49
  });
  it('a partial-day stub from the paused labor pull does not outrank the settled Operations Report hours', () => {
    // qsr_labor_summary's 2026-11-17 row is a 0.75-hour stub; the Operations Report row for the same day is the full 316 hours
    const opsLaborRows = [{ loc: '38609', date: D('2026-12-01'), crewHrs: 0.75 }];
    expect(metricRate({ ctrlRows, glimpseRows, opsLaborRows }, ['38609'], r, 'tpph')).toBeCloseTo(1124 / 185.85, 4);
  });
  it('falls back to punched hours when no crew-hours source covers the day', () => {
    const rows = ctrlRows.map(x => ({ ...x, crewHrs: undefined }));
    expect(metricRate({ ctrlRows: rows, glimpseRows }, ['38609'], r, 'tpph')).toBeCloseTo(1124 / 204.85, 4);
  });
});

describe('Daily tab label', () => {
  it('reads POS Overring %', () => {
    expect(DAILY_TARGET_METRICS.find(m => m.key === 'posOverPct').label).toBe('POS Overring %');
  });
});

describe('Settled Operations Report snapshot leads on windows that start on the 1st', () => {
  const snap = (date, v) => ({ loc: '5985', date: D(date), baseFoodPct: v, pLFoodPct: v + 0.04, compWaste: 0.0019, rawWaste: 0.0012 });
  const ds = (rows, extra = {}) => ({ fobRows: rows, ...extra });
  const dec = { s: D('2026-12-01'), e: D('2026-12-14') };
  it('a snapshot dated two days after the window end (covering through the day before) is the answer', () => {
    // Dec 4 snapshot is too early to cover Dec 14; the Dec 16 snapshot covers through Dec 15 (E+1)
    const v = resolveMetricForRange(ds([snap('2026-12-04', 0.2229), snap('2026-12-16', 0.2239)]), '5985', 'baseFoodPct', dec);
    expect(v).toBeCloseTo(0.2239, 6);
    expect(resolveMetricForRange(ds([snap('2026-12-04', 0.2229), snap('2026-12-16', 0.2239)]), '5985', 'totalFoodCostPct', dec)).toBeCloseTo(0.2639, 6);
  });
  it('a snapshot that ends before the window end does not count (falls to auto, then the older manual average)', () => {
    const v = resolveMetricForRange(ds([snap('2026-12-04', 0.2229)]), '5985', 'baseFoodPct', dec);
    expect(v).toBeCloseTo(0.2229, 6); // via the existing manual fallback, not the settled tier
  });
  it('a month-end row covers its last day; a row stamped the 1st describes THAT month, never the month before', () => {
    const nov = { s: D('2026-11-01'), e: D('2026-11-30') };
    expect(resolveMetricForRange(ds([snap('2026-11-30', 0.2254)]), '5985', 'baseFoodPct', nov)).toBeCloseTo(0.2254, 6);
    // historical monthly rows are stamped the 1st of the month they describe (store 6972: 2026-01-01 = January's .0561, 2026-02-01 = February's .0873)
    const jan = { s: D('2026-01-01'), e: D('2026-01-31') };
    const rows = [snap('2026-01-01', 0.2265), snap('2026-02-01', 0.227)];
    expect(resolveMetricForRange(ds(rows), '5985', 'baseFoodPct', jan)).toBeCloseTo(0.2265, 6); // not February's 0.227
    expect(resolveMetricForRange(ds([snap('2026-02-01', 0.227)]), '5985', 'baseFoodPct', jan)).toBeNull(); // no January row at all -> auto path
  });
  it('windows that do not start on the 1st, or span months, are untouched (auto path)', () => {
    const rows = [snap('2026-12-16', 0.2239)];
    expect(resolveMetricForRange(ds(rows), '5985', 'baseFoodPct', { s: D('2026-12-02'), e: D('2026-12-14') })).toBeNull();
  });
  it('a stored 0 in a district-wide gap column is not taken as a measured 0', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ loc: String(5985 + i), date: D('2026-12-16'), baseFoodPct: 0.22, compWaste: 0, rawWaste: 0 }));
    expect(resolveMetricForRange(ds(rows), '5985', 'compWastePct', dec)).toBeNull();
  });
});
