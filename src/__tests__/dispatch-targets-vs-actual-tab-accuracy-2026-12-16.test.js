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
