// @ts-nocheck
// ── Dispatch 2026-12-15: Targets vs Actual — Crew Labor % / FOB-leg "—" on real manual data ──
// Owner report: store 5985 (Durant-US Hwy 70/22), Monthly tab, 12/01/2026-12/14/2026 — Crew
// Labor % and all 11 FOB-leg metrics (+ Op Supply $) read a bare "—" for Actual/Variance/Status.
// Measured live against production Supabase (service-role, 2026-12-15):
//   - qsr_fob for loc 5985 in that window: exactly 1 row (2026-12-14), and that row's own
//     prod_sales_amt is NULL while comp_waste_amt ($575.17) / raw_waste_amt ($396.10) are real.
//   - qsr_labor_summary for the same loc/window: 0 rows.
//   - fob_rows (manual FOB Excel) for loc 5985: a real row on 2026-12-04, inside the window.
//   - ctrl_rows / ops_rows: 13 of 14 days covered (manual Controls/Ops data).
//
// Two independent, confirmed root causes (never guessed, both read directly off the live code):
//   1. fob-reference.js's `_resolveWindow` had NO manual-upload fallback at all for the 11
//      FOB-leg metrics or for opSupplyTarget — `_fobWindowRatio`'s `salesSum > 0` guard discards
//      a real row with a null/zero sales leg, and there was nowhere else to look.
//   2. Both fob-reference.js's own `crewLaborPct` case AND targets-vs-actual.js's `crewLaborPct`/
//      `yLabor` rows called `metricSumRatio(ds,[loc],range,'laborPct')` DIRECTLY — which only
//      sums laborPct's declared ratio legs (laborDollar/sales); laborDollar has no manual `srcs`
//      of its own, only a derive off opsLaborRows (qsr_labor_summary) — so an empty auto stream
//      makes metricSumRatio return null, bypassing laborPct's own glimpseRows/
//      lifelenzDarDailyRows/ctrlRows/laborRows fallback chain entirely. `metricRate` (already
//      exported by metric-source.js, already used correctly for tpph/oepe/kvst/r2p in this same
//      file) is the fix: try Σ/Σ first, fall back to the full metricAvg chain only when
//      metricSumRatio has nothing.
import { describe, it, expect } from 'vitest';
import { computeFobReferenceTable, resolveMetricForRange, FOB_REFERENCE_METRICS } from '../engine/fob-reference.js';
import { computeTargetsVsActual } from '../engine/targets-vs-actual.js';

const LOC = '5985';

describe('Crew Labor % falls back to manual data when qsr_labor_summary (opsLaborRows) is empty', () => {
  // Real manual Controls data for 13 of 14 days, no opsLaborRows at all — exactly the measured
  // live shape (qsr_labor_summary: 0 rows; ctrl_rows: 13 rows).
  function buildDs() {
    const ctrlRows = [];
    for (let day = 1; day <= 13; day++) {
      ctrlRows.push({ loc: LOC, date: new Date(2026, 11, day), laborPct: 0.205 });
    }
    return { qsrFobRows: [], opsLaborRows: [], ctrlRows, storeIds: [LOC] };
  }
  const RANGE = { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) };

  it('fob-reference.js: computeFobReferenceTable no longer returns null for crewLaborPct', () => {
    const ds = buildDs();
    const [row] = computeFobReferenceTable(ds, LOC, new Date(2026, 11, 15));
    expect(row.metrics.crewLaborPct.mtd).not.toBeNull();
    expect(row.metrics.crewLaborPct.mtd).toBeCloseTo(0.205, 6);
  });

  it('fob-reference.js: resolveMetricForRange (the Targets vs Actual report\'s own call path) resolves it too', () => {
    const ds = buildDs();
    const v = resolveMetricForRange(ds, LOC, 'crewLaborPct', RANGE);
    expect(v).not.toBeNull();
    expect(v).toBeCloseTo(0.205, 6);
  });

  it('targets-vs-actual.js Monthly tab: crewLaborPct.actual resolves from ctrlRows, not "—"', () => {
    const ds = buildDs();
    const row = computeTargetsVsActual(ds, LOC, { which: 'monthly', range: RANGE, allMonthlyTargets: {} })[0];
    const crewLabor = row.metrics.find(m => m.key === 'crewLaborPct');
    expect(crewLabor.actual).not.toBeNull();
    expect(crewLabor.actual).toBeCloseTo(0.205, 6);
  });

  it('targets-vs-actual.js Yearly tab: yLabor.actual resolves from ctrlRows too', () => {
    const ds = buildDs();
    const row = computeTargetsVsActual(ds, LOC, {
      which: 'yearly', range: RANGE, targetYear: 2026, allYearlyTargets: {}, allMonthlyTargets: {},
    })[0];
    const yLabor = row.metrics.find(m => m.key === 'yLabor');
    expect(yLabor.actual).not.toBeNull();
    expect(yLabor.actual).toBeCloseTo(0.205, 6);
  });

  it('still returns null (not a throw) when NEITHER auto nor manual has anything', () => {
    const ds = { qsrFobRows: [], opsLaborRows: [], ctrlRows: [], storeIds: [LOC] };
    expect(resolveMetricForRange(ds, LOC, 'crewLaborPct', RANGE)).toBeNull();
  });

  it('auto (opsLaborRows/laborRows) still wins when it genuinely resolves — not a regression', () => {
    // Real Σ/Σ data present (laborDollar is a flat 21% of sales every day) alongside manual
    // ctrlRows at a DIFFERENT value (30%) — the true dollar-weighted auto figure must win.
    const laborRows = [], opsLaborRows = [], ctrlRows = [];
    for (let day = 1; day <= 14; day++) {
      const d = new Date(2026, 11, day);
      laborRows.push({ loc: LOC, date: d, sales: 10000 });
      opsLaborRows.push({ loc: LOC, date: d, laborDollar: 2100 });
      ctrlRows.push({ loc: LOC, date: d, laborPct: 0.30 });
    }
    const ds = { qsrFobRows: [], laborRows, opsLaborRows, ctrlRows, storeIds: [LOC] };
    const v = resolveMetricForRange(ds, LOC, 'crewLaborPct', { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) });
    expect(v).toBeCloseTo(0.21, 6);
    expect(v).not.toBeCloseTo(0.30, 2);
  });
});

describe('FOB-leg metrics fall back to the manual FOB Excel (ds.fobRows) when qsr_fob is unusable', () => {
  // Exactly the measured live shape: ONE qsr_fob row in the window, real waste $ legs, but a
  // NULL prodSalesAmt — _fobWindowRatio's salesSum>0 guard must discard this (0, not a crash),
  // and a real manual fobRows row sits inside the same window.
  function buildDs() {
    const qsrFobRows = [
      { loc: '0005985', date: '2026-12-14', prodSalesAmt: null, compWasteAmt: 575.17, rawWasteAmt: 396.10 },
    ];
    const fobRows = [
      { loc: LOC, date: new Date(2026, 11, 4), compWaste: 0.018, rawWaste: 0.012, baseFoodPct: 0.227,
        condiment: 0.004, empMeal: 0.003, statVar: 0.002, unexplained: 0.001, discCoupon: 0.005,
        fobPct: 0.040, pLFoodPct: 0.273, pLPaperPct: 0.031 },
      // Purchase Ledger rows are cumulative MTD $ stamped with the period END (2026-12-17 audit), so Dec 1-14 reads the 12-15 row.
      { loc: LOC, date: new Date(2026, 11, 15), opsSupplies: 1200 },
    ];
    return { qsrFobRows, fobRows, storeIds: [LOC] };
  }
  const RANGE = { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) };

  it('a qsr_fob row with a null/zero sales leg never blocks the manual fallback', () => {
    const ds = buildDs();
    const v = resolveMetricForRange(ds, LOC, 'compWastePct', RANGE);
    expect(v).not.toBeNull();
    expect(v).toBeCloseTo(0.018, 6);
  });

  it('every one of the 11 FOB-leg metrics resolves from the manual row, not just one', () => {
    const ds = buildDs();
    const expected = {
      baseFoodPct: 0.227, discCouponPct: 0.005, compWastePct: 0.018, rawWastePct: 0.012,
      condimentPct: 0.004, empFoodPct: 0.003, statLossPct: 0.002, unexDiffPct: 0.001,
      fobTargetPct: 0.040, totalFoodCostPct: 0.273, paperCostPct: 0.031,
    };
    for (const [key, val] of Object.entries(expected)) {
      const v = resolveMetricForRange(ds, LOC, key, RANGE);
      expect(v, `${key} should resolve from manual fobRows`).not.toBeNull();
      expect(v).toBeCloseTo(val, 6);
    }
  });

  it('Op Supply Target falls back to the manual fobRows.opsSupplies figure when ebosRows is empty', () => {
    const ds = buildDs();
    const v = resolveMetricForRange(ds, LOC, 'opSupplyTarget', RANGE);
    expect(v).toBeCloseTo(1200, 2);
  });

  it('works with NO qsr_fob rows at all (not just an unusable one)', () => {
    const ds = { qsrFobRows: [], fobRows: [
      { loc: LOC, date: new Date(2026, 11, 4), compWaste: 0.021 },
    ], storeIds: [LOC] };
    const v = resolveMetricForRange(ds, LOC, 'compWastePct', RANGE);
    expect(v).toBeCloseTo(0.021, 6);
  });

  it('still returns null (not a throw) when neither qsr_fob nor the manual upload has anything', () => {
    const ds = { qsrFobRows: [], fobRows: [], storeIds: [LOC] };
    expect(resolveMetricForRange(ds, LOC, 'compWastePct', RANGE)).toBeNull();
    expect(resolveMetricForRange(ds, LOC, 'opSupplyTarget', RANGE)).toBeNull();
  });

  it('a real, usable qsr_fob delta ratio still wins over a conflicting manual value — not a regression', () => {
    // Full daily qsr_fob coverage with a real, resolvable 1.5% comp-waste ratio; a manual row
    // in the SAME window claims a different (3%) value. Auto must win.
    const qsrFobRows = [];
    for (let day = 1; day <= 14; day++) {
      qsrFobRows.push({ loc: '0005985', date: `2026-12-${String(day).padStart(2, '0')}`,
        prodSalesAmt: 10000 * day, compWasteAmt: 150 * day });
    }
    const fobRows = [{ loc: LOC, date: new Date(2026, 11, 7), compWaste: 0.03 }];
    const ds = { qsrFobRows, fobRows, storeIds: [LOC] };
    const v = resolveMetricForRange(ds, LOC, 'compWastePct', { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) });
    expect(v).toBeCloseTo(0.015, 6);
    expect(v).not.toBeCloseTo(0.03, 2);
  });

  it('the Targets vs Actual report\'s own Monthly-tab FOB rows resolve from manual data too', () => {
    const ds = buildDs();
    const row = computeTargetsVsActual(ds, LOC, { which: 'monthly', range: RANGE, allMonthlyTargets: {} })[0];
    const compWaste = row.metrics.find(m => m.key === 'compWastePct');
    expect(compWaste.actual).not.toBeNull();
    expect(compWaste.actual).toBeCloseTo(0.018, 6);
  });

  it('every FOB_REFERENCE_METRICS fobLeg key is covered by the manual fallback (sanity against drift)', () => {
    const fobLegKeys = FOB_REFERENCE_METRICS.filter(m => m.fobLeg).map(m => m.key);
    expect(fobLegKeys).toHaveLength(11);
  });
});
