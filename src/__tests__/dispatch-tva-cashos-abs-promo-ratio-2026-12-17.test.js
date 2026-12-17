// @ts-nocheck
// TvA audit fixes #6 and #7 (2026-12-17). Synthetic loc and numbers only.
import { describe, it, expect, afterEach } from 'vitest';
import { DEFAULT_TARGETS } from '../constants.js';
import { computeTargetsVsActual } from '../engine/targets-vs-actual.js';
import { metricRate, metricSumRatio, metricAvg, rollupCapableMetricKeys } from '../engine/metric-source.js';

const LOC = '9999';
const RANGE = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 2) };
afterEach(() => { delete DEFAULT_TARGETS[LOC]; });

const cashRow = (day, cashOSPct, promoAmt, netSalesAmt) => ({ loc: LOC, date: new Date(2026, 10, day, 12), cashOSPct, promoAmt, netSalesAmt });
const dailyRow = (ds, key) => computeTargetsVsActual(ds, [LOC], { which: 'daily', range: RANGE })[0].metrics.find(m => m.key === key);

describe('Cash O/S % grades on absolute value', () => {
  const grade = (actualPct) => {
    DEFAULT_TARGETS[LOC] = { tCashOSPct: -0.0005 };
    return dailyRow({ ctrlRows: [{ loc: LOC, date: new Date(2026, 10, 1, 12), cashOSPct: actualPct }] }, 'cashOSPct');
  };
  it('a large SHORTAGE against a small negative target is a miss, not On Target', () => {
    const m = grade(-0.0118);
    expect(m.actual).toBeCloseTo(-0.0118, 6);
    expect(m.status).toBe('miss');
    expect(m.diff).toBeGreaterThan(0); // Variance agrees with the status: further from zero than the target
  });
  it('a large OVERAGE is equally a miss', () => {
    expect(grade(0.0118).status).toBe('miss');
  });
  it('closer to zero than the target is On Target, on either side', () => {
    expect(grade(-0.0002).status).toBe('ok');
    expect(grade(0.0003).status).toBe('ok');
  });
});

describe('Promo % is Σpromo$ / Σnet sales', () => {
  // Day 1: $100 on $1,000 (10%); day 2: $10 on $10,000 (0.1%). Mean of daily % = 5.05%; true rate = 110/11,000 = 1.0%.
  const rows = [cashRow(1, 0.10, 100, 1000), cashRow(2, 0.001, 10, 10000)];
  const ds = { opsCashRows: rows };
  it('promoPct is ratio-capable, so metricRate answers with the dollar-weighted value', () => {
    expect(rollupCapableMetricKeys()).toContain('promoPct');
    expect(metricSumRatio(ds, [LOC], RANGE, 'promoPct').value).toBeCloseTo(0.01, 6);
    expect(metricRate(ds, [LOC], RANGE, 'promoPct')).toBeCloseTo(0.01, 6);
    expect(metricAvg(ds, [LOC], RANGE, 'promoPct')).toBeCloseTo(0.0505, 6); // what the report used to show
  });
  it('the Daily tab row reports the dollar-weighted value', () => {
    DEFAULT_TARGETS[LOC] = { tPromoPct: 0.03 };
    expect(dailyRow(ds, 'promoPct').actual).toBeCloseTo(0.01, 6);
  });
});
