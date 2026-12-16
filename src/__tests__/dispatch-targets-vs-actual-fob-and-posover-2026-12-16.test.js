// @ts-nocheck
// Owner 2026-12-16: Targets vs Actual actuals "mostly not correct" (Monthly: Comp/Raw Waste "No data", Stat Loss / Unexplained / FOB averaged
// from stale snapshots; Daily: POS Over % "No data"). Measured root causes:
//  1. qsr_fob contributor snapshots (Nov 29 / Nov 30 / Dec 14) carry the six $ legs but prod_sales_amt = NULL -> no sales base -> the delta
//     engine returned nothing and the report fell back to AVERAGING cumulative manual snapshots from different periods.
//  2. posOverPct divided by netSalesAmt, which only the paused qsr_cash_sheet stream carries.
import { describe, it, expect } from 'vitest';
import { resolveMetricForRange, fobDailyDeltas } from '../engine/fob-reference.js';
import { metricRate } from '../engine/metric-source.js';

const D = (iso) => new Date(iso + 'T00:00:00');
const day = (n) => '2026-11-' + String(n).padStart(2, '0');
const sales = (loc, date, v) => ({ loc, date: D(date), productSales: v, sales: v, allNetSales: v * 1.04 });

describe('FOB snapshots without a sales base use the auto-first sales chain', () => {
  // store 5985: real daily cumulative rows Nov 1-3 (with product sales), then a contributor-style snapshot Nov 30 with NO product sales.
  const qsrFobRows = [
    { loc: '0005985', date: day(1), prodSalesAmt: 1000, compWasteAmt: 2, rawWasteAmt: 1, condimentsAmt: 20, empMgrMealsAmt: 2, statVarianceAmt: 10, unexplainedAmt: -1, totalBaseFood: 220 },
    { loc: '0005985', date: day(2), prodSalesAmt: 2000, compWasteAmt: 4, rawWasteAmt: 2, condimentsAmt: 40, empMgrMealsAmt: 4, statVarianceAmt: 20, unexplainedAmt: -2, totalBaseFood: 440 },
    { loc: '0005985', date: day(3), prodSalesAmt: 3000, compWasteAmt: 6, rawWasteAmt: 3, condimentsAmt: 60, empMgrMealsAmt: 6, statVarianceAmt: 30, unexplainedAmt: -3, totalBaseFood: 660 },
    { loc: '0005985', date: day(30), prodSalesAmt: null, compWasteAmt: 60, rawWasteAmt: 30, condimentsAmt: 600, empMgrMealsAmt: 60, statVarianceAmt: 300, unexplainedAmt: -30, totalBaseFood: 6600 },
  ];
  // the settled sales stream: $100 a day all month -> month-to-date through Nov 30 = $3,000? no: 30 days x $100 = 3,000 ... use $1,000/day so Nov 3 = 3,000 and Nov 30 = 30,000
  const opsSalesRows = Array.from({ length: 30 }, (_, i) => sales('5985', day(i + 1), 1000));
  const ds = () => ({ qsrFobRows, opsSalesRows });

  it('the snapshot becomes a real delta: sales positive, legs are the difference from the previous cumulative row', () => {
    const e = fobDailyDeltas(ds())['5985'];
    const last = e[e.length - 1];
    expect(last.sales).toBeCloseTo(30000 - 3000, 6);          // chain MTD through Nov 30 minus the previous real cumulative
    expect(last.legs.compWaste).toBeCloseTo(60 - 6, 6);
    expect(e.every(x => x.sales > 0)).toBe(true);              // before the fix the Nov 30 delta was 0 - 3000 = -3000
  });
  it('a month window answers with the dollar-weighted ratio, not "No data" and not an average of snapshots', () => {
    const range = { s: D(day(1)), e: D(day(30)) };
    expect(resolveMetricForRange(ds(), '5985', 'compWastePct', range)).toBeCloseTo(60 / 30000, 8);
    expect(resolveMetricForRange(ds(), '5985', 'rawWastePct', range)).toBeCloseTo(30 / 30000, 8);
    expect(resolveMetricForRange(ds(), '5985', 'statLossPct', range)).toBeCloseTo(300 / 30000, 8);
  });
  it('a row that already carries its own product sales is left exactly as it was', () => {
    const only = { qsrFobRows: qsrFobRows.slice(0, 3), opsSalesRows };
    const range = { s: D(day(1)), e: D(day(3)) };
    expect(resolveMetricForRange(only, '5985', 'compWastePct', range)).toBeCloseTo(6 / 3000, 8);
  });
  it('with no sales stream at all the snapshot still contributes nothing (never a made-up base)', () => {
    const bare = { qsrFobRows: [qsrFobRows[3]], opsSalesRows: [] };
    expect(resolveMetricForRange(bare, '5985', 'compWastePct', { s: D(day(1)), e: D(day(30)) })).toBeNull();
  });
});

describe('POS Over % keeps resolving after the Operations Report cash-sheet pause', () => {
  const ctrlRows = [{ loc: '5985', date: D('2026-12-14'), posOverAmt: 30.69 }, { loc: '5985', date: D('2026-12-15'), posOverAmt: 99.56 }];
  it('numerator from the Controls sheet, denominator from the emailed sheet / settled sales sheet', () => {
    const ds = {
      ctrlRows,
      glimpseRows: [{ loc: '5985', date: D('2026-12-14'), allNetSales: 20507.58 }],
      opsSalesRows: [{ loc: '5985', date: D('2026-12-15'), allNetSales: 18000, sales: 17000 }],
    };
    const v = metricRate(ds, ['5985'], { s: D('2026-12-14'), e: D('2026-12-15') }, 'posOverPct');
    expect(v).toBeCloseTo((30.69 + 99.56) / (20507.58 + 18000), 8);
  });
  it('control (fails on revert): with only the paused net-sales leg missing the old derive had no denominator', () => {
    const ds = { ctrlRows, glimpseRows: [{ loc: '5985', date: D('2026-12-14'), allNetSales: 20507.58 }] };
    expect(metricRate(ds, ['5985'], { s: D('2026-12-14'), e: D('2026-12-14') }, 'posOverPct')).toBeCloseTo(30.69 / 20507.58, 8);
  });
});
