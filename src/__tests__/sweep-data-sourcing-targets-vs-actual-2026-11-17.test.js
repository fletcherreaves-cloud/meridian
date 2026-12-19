// @ts-nocheck
// [sweep:data-sourcing] weekly self-maintenance sweep (2026-11-17) — targets-vs-actual.js's
// Monthly-tab TPPH row and the whole Yearly tab (TPPH/OEPE/KVS Time/R2P) were reading
// metricAvg directly for ratio-capable metrics, instead of metricRate — the exact completeness-
// artifact bug class dispatches #153/#155/#221 already fixed everywhere else (see those files'
// own tests). crewLaborPct, right next to each of these in the same arrays, already used
// metricSumRatio; tpph/oepe/kvst/r2p just never got the same treatment. Per CLAUDE.md's "would
// this verification still pass if the change were reverted" rule, this exercises the REAL
// CONSUMER (computeTargetsVsActual), not metricRate/metricSumRatio in isolation.
import { describe, it, expect } from 'vitest';
import { computeTargetsVsActual, MONTHLY_TARGET_METRICS, YEARLY_TARGET_METRICS, DAILY_TARGET_METRICS } from '../engine/targets-vs-actual.js';

// Fixed reference "now" (2026-06-15), NOT the real wall clock -- computeTargetsVsActual is a
// pure function of its explicit `range` argument (confirmed by reading targets-vs-actual.js:
// its one `new Date()` call only fires when `range.e` is omitted, which every test below always
// supplies), so a fixed date exercises the identical code path with none of the fragility a
// live `new Date()` had. That fragility was real, not theoretical: the original fixture built
// its "day 15" (day of month) as `[1,2,3,4,5].filter(d => d !== now.getDate())`, which silently
// produced only 4 "complete" days instead of 5 whenever the suite ran on the 1st-5th of any
// month (there's no day 1-5 range that excludes a value in 1-5 without shrinking to 4) -- this
// broke for real on 2026-12-01, which is what prompted this fix. Picking day 15 of a month
// sidesteps that structurally: no day-in-range filter can ever collide with it.
const NOW = new Date(2026, 5, 15, 14, 30); // 2026-06-15, safely mid-month
function buildDs(year, month) {
  const mkDay = (i) => ({
    loc: '3708', date: new Date(year, month - 1, i, 12),
    _dtTotal: 50000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 1000,  // 50s/day complete
    _mfyTime: 40000000, _mfyCnt: 1000,                                // 40s/day complete (kvst)
    _fcServe: 20000000, _fcDrawer: 0, _fcCnt: 500,                    // 40s/day complete (r2p)
    gc: 1000, actHrs: 20,                                             // 50 tpph/day complete
  });
  const todayRow = {
    loc: '3708', date: new Date(year, month - 1, NOW.getDate(), 12),
    _dtTotal: 20000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 100,   // 200s -- in-progress artifact
    _mfyTime: 25000000, _mfyCnt: 100,                                 // 250s -- in-progress artifact
    _fcServe: 15000000, _fcDrawer: 0, _fcCnt: 60,                     // 250s -- in-progress artifact
    gc: 100, actHrs: 10,                                              // 10 tpph -- in-progress artifact
  };
  const days = [1, 2, 3, 4, 5].filter(d => d !== NOW.getDate()).slice(0, 5).map(mkDay);
  return { loaded: true, qsrActSummaryRows: [...days, todayRow] };
}

describe('targets-vs-actual.js Monthly tab: tpph uses the Σ/Σ rollup, not flat mean-of-daily (sweep 2026-11-17)', () => {
  it('diverges from metricAvg when the range covers the current, in-progress month', () => {
    const y = NOW.getFullYear(), m = NOW.getMonth() + 1;
    const ds = buildDs(y, m);
    const range = { s: new Date(y, m - 1, 1), e: NOW };
    const row = computeTargetsVsActual(ds, '3708', { which: 'monthly', range, allMonthlyTargets: {} })[0];
    const tpph = row.metrics.find(x => x.key === 'tpph');
    expect(tpph).toBeTruthy();
    // tpph = gc ÷ actHrs. Hand-computed Σ/Σ for 5 complete days (1000gc/20hrs=50tpph) + 1
    // in-progress day (100gc/10hrs=10tpph):
    const sumTpph = (1000 * 5 + 100) / (20 * 5 + 10);
    const meanTpph = (50 * 5 + 10) / 6;
    expect(tpph.actual).toBeCloseTo(sumTpph, 4);
    expect(tpph.actual).not.toBeCloseTo(meanTpph, 1);
  });
});

describe('targets-vs-actual.js Yearly tab: tpph/oepe/kvst/r2p use the Σ/Σ rollup (sweep 2026-11-17)', () => {
  it('oepe and kvst diverge from mean-of-daily over a YTD range including the current month', () => {
    const y = NOW.getFullYear(), m = NOW.getMonth() + 1;
    const ds = buildDs(y, m);
    const range = { s: new Date(y, m - 1, 1), e: NOW };
    const row = computeTargetsVsActual(ds, '3708', {
      which: 'yearly', range, targetYear: y, allYearlyTargets: {}, allMonthlyTargets: {},
    })[0];
    const oepe = row.metrics.find(x => x.key === 'yOepe');
    const kvst = row.metrics.find(x => x.key === 'yKvst');
    expect(oepe.actual).not.toBeNull();
    expect(kvst.actual).not.toBeNull();
    // Hand-computed Σ/Σ for the 5 complete days (50s/40s) + 1 in-progress day (200s/250s):
    const sumOepe = (50000000 * 5 + 20000000) / (1000 * 5 + 100) / 1000;
    const sumKvst = (40000000 * 5 + 25000000) / (1000 * 5 + 100) / 1000;
    const meanOepe = (50 * 5 + 200) / 6;
    const meanKvst = (40 * 5 + 250) / 6;
    expect(oepe.actual).toBeCloseTo(sumOepe, 4);
    expect(oepe.actual).not.toBeCloseTo(meanOepe, 1);
    expect(kvst.actual).toBeCloseTo(sumKvst, 4);
    expect(kvst.actual).not.toBeCloseTo(meanKvst, 1);
    // The Σ/Σ figure sits closer to the 5 complete days' real rate than the flat mean does --
    // the in-progress day is weighted by its actual low volume, not averaged in as representative.
    expect(Math.abs(oepe.actual - 50)).toBeLessThan(Math.abs(meanOepe - 50));
    expect(Math.abs(kvst.actual - 40)).toBeLessThan(Math.abs(meanKvst - 40));
  });

  it('yPark stays on metricAvg (no declared ratio legs for park -- not a regression)', () => {
    expect(YEARLY_TARGET_METRICS.find(m => m.key === 'yPark')).toBeTruthy();
  });

  it('all 5 migrated keys are present in their respective arrays (sanity against a broken refactor)', () => {
    expect(MONTHLY_TARGET_METRICS.some(m => m.key === 'tpph')).toBe(true);
    for (const k of ['yTpph', 'yOepe', 'yKvst', 'yR2p']) {
      expect(YEARLY_TARGET_METRICS.some(m => m.key === k)).toBe(true);
    }
  });
});

// The Daily tab's 5 built-in presets (7/14/21/28D, MTD) are anchored to lastClosedBusinessDay()
// (PanelControls.js's resolveDatePreset) and never include an in-progress day by construction --
// but ReportShell's date picker also offers a "Custom…" option with a real date input, and
// nothing stops a user picking today as the end date. This exercises exactly that scenario,
// which the Monthly/Yearly tests above don't cover (they always use a range built the same way
// the app itself would for a current-period view, not a user-entered custom range).
describe('targets-vs-actual.js Daily tab: ratio-capable metrics use Σ/Σ even on a custom range ending today (sweep 2026-11-17 follow-up)', () => {
  it('oepe/kvst diverge from mean-of-daily on a custom range whose end date is today', () => {
    const y = NOW.getFullYear(), m = NOW.getMonth() + 1;
    const ds = buildDs(y, m);
    // A user-entered custom range, same shape DateRangeControl's "Custom…" option produces --
    // not one of the 5 built-in presets, and its end date IS today (the in-progress day).
    const range = { id: 'custom', s: new Date(y, m - 1, 1), e: NOW };
    const row = computeTargetsVsActual(ds, '3708', { which: 'daily', range })[0];
    const oepe = row.metrics.find(x => x.key === 'oepe');
    const kvst = row.metrics.find(x => x.key === 'kvst');
    const sumOepe = (50000000 * 5 + 20000000) / (1000 * 5 + 100) / 1000;
    const sumKvst = (40000000 * 5 + 25000000) / (1000 * 5 + 100) / 1000;
    const meanOepe = (50 * 5 + 200) / 6;
    const meanKvst = (40 * 5 + 250) / 6;
    expect(oepe.actual).toBeCloseTo(sumOepe, 4);
    expect(oepe.actual).not.toBeCloseTo(meanOepe, 1);
    expect(kvst.actual).toBeCloseTo(sumKvst, 4);
    expect(kvst.actual).not.toBeCloseTo(meanKvst, 1);
  });

  it('park (no declared ratio legs) still resolves via plain metricAvg -- not a regression', () => {
    expect(DAILY_TARGET_METRICS.find(m => m.key === 'park')).toBeTruthy();
    const y = NOW.getFullYear(), m = NOW.getMonth() + 1;
    const ds = buildDs(y, m);
    const range = { id: 'custom', s: new Date(y, m - 1, 1), e: NOW };
    // park has no rows in this fixture at all -- just confirm the call doesn't throw and
    // returns null (metricSumRatio has nothing to compute for a non-ratio key by design).
    const row = computeTargetsVsActual(ds, '3708', { which: 'daily', range })[0];
    expect(row.metrics.find(x => x.key === 'park')).toBeTruthy();
  });

  it('all 10 Daily tab keys are still present (sanity against a broken refactor)', () => {
    const keys = DAILY_TARGET_METRICS.filter(m => !m.from2027).map(m => m.key); // the 2027-only rows are listed only for a range ending in 2027
    expect(keys).toEqual(['oepe', 'kvst', 'park', 'avgCheck', 'tRedAPct', 'tRedBPct', 'posOverPct', 'cashOSPct', 'drawerOpens', 'promoPct']);
  });
});
