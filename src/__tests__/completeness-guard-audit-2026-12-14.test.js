// @ts-nocheck
// Completeness-guard audit (2026-12-14) — "would this verification still pass if the change
// were reverted?" test for the gap this audit closed.
//
// Background: computeWeeklyTrend (at-a-glance.js, dispatch #300) already gates a SUM-type period
// total on (loc x day) PRESENCE coverage — it blanks a week whose window covers <50% of its
// expected cells rather than summing whatever happened to resolve. That guard was built once,
// inline, for exactly one chart. A grep for the same shape (metricSeries summed over a range
// with zero completeness signal) found two other real, currently-unguarded call sites:
// one-pager-data.js's `sumSeries` (feeds the Leadership One-Pager's netSales/gc/opportunity $
// figures) and tracking-to-plan.js's `districtActual` (feeds the Tracking-to-Plan home-screen
// widget's weekly/monthly/YTD actual $). Neither exposed ANY coverage signal before this fix —
// not even the coarse presence-based one computeWeeklyTrend already has.
//
// This closes the GAP by extracting computeWeeklyTrend's own coverage arithmetic into
// `metricSumCoverage` (metric-source.js) and threading it through both call sites as an
// ADDITIVE field — no currently-displayed number changes; a caller can now see how complete the
// window it just summed actually was, where previously it could not. See
// memory/finding-completeness-guard-audit-2026-12-14.md for the full audit and what remains a
// flagged judgment call (whether/how to actually gate the UI on this signal).
//
// If this fix were reverted (coverage silently dropped from any of the three functions below),
// these tests fail — they don't just call the function, they assert the signal is present AND
// numerically distinguishes a complete window from a gappy one, the same bar CLAUDE.md's
// "verification that would catch a revert" rule sets.
import { describe, it, expect } from 'vitest';
import { metricSumCoverage } from '../engine/metric-source.js';
import { buildOnePagerInputs } from '../engine/one-pager-data.js';
import { periodPace } from '../engine/tracking-to-plan.js';

describe('metricSumCoverage — the shared SUM-type completeness signal', () => {
  it('reports full coverage (1.0) when every (loc x day) cell in range resolves', () => {
    const ds = { qsrActSummaryRows: [
      { loc: '1', date: new Date('2026-12-01'), sales: 1000 },
      { loc: '1', date: new Date('2026-12-02'), sales: 1000 },
      { loc: '1', date: new Date('2026-12-03'), sales: 1000 },
    ] };
    const range = { s: new Date('2026-12-01'), e: new Date('2026-12-03') };
    const r = metricSumCoverage(ds, '1', range, 'sales');
    expect(r.sum).toBe(3000);
    expect(r.days).toBe(3);
    expect(r.expectedDays).toBe(3);
    expect(r.coverage).toBe(1);
  });

  it('reports partial coverage when some (loc x day) cells are absent — the exact gap class this audit closed', () => {
    const ds = { qsrActSummaryRows: [
      { loc: '1', date: new Date('2026-12-01'), sales: 1000 },
      // Dec 2 and Dec 3 absent entirely (not present-but-wrong — genuinely missing rows).
    ] };
    const range = { s: new Date('2026-12-01'), e: new Date('2026-12-03') };
    const r = metricSumCoverage(ds, '1', range, 'sales');
    expect(r.sum).toBe(1000);
    expect(r.days).toBe(1);
    expect(r.expectedDays).toBe(3);
    expect(r.coverage).toBeCloseTo(1 / 3, 10);
  });

  it('sums district-wide across multiple locs and divides by the FULL (locs x days) grid', () => {
    const ds = { qsrActSummaryRows: [
      { loc: '1', date: new Date('2026-12-01'), sales: 1000 },
      { loc: '1', date: new Date('2026-12-02'), sales: 1000 },
      { loc: '2', date: new Date('2026-12-01'), sales: 500 },
      // loc 2 / Dec 2 absent.
    ] };
    const range = { s: new Date('2026-12-01'), e: new Date('2026-12-02') };
    const r = metricSumCoverage(ds, ['1', '2'], range, 'sales');
    expect(r.sum).toBe(2500);
    expect(r.expectedDays).toBe(4); // 2 locs x 2 days
    expect(r.days).toBe(3);
    expect(r.coverage).toBeCloseTo(0.75, 10);
  });

  it('returns coverage 0 (not NaN/Infinity) for an empty dataset', () => {
    const r = metricSumCoverage({}, '1', { s: new Date('2026-12-01'), e: new Date('2026-12-03') }, 'sales');
    expect(r.sum).toBe(0);
    expect(r.days).toBe(0);
    expect(r.coverage).toBe(0);
  });
});

describe('buildOnePagerInputs exposes salesCoverage (one-pager-data.js sumSeries)', () => {
  const range = { s: '2026-12-01', e: '2026-12-07' }; // 7-day window, ISO strings (this file's own convention)

  it('reports full coverage and unchanged netSales when every day in the window is present', () => {
    const ds = { qsrActSummaryRows: Array.from({ length: 7 }, (_, i) =>
      ({ loc: '1', date: `2026-12-0${i + 1}`, sales: 1000, allNetSales: 1000 })) };
    const [inp] = buildOnePagerInputs(ds, [], ['1'], range);
    expect(inp.netSales).toBe(7000); // unchanged — this fix is additive, not a behavior change
    expect(inp.salesCoverage).toBe(1);
  });

  it('reports low coverage (without changing netSales) when most of the window is missing — the real gap this audit found', () => {
    // Only 1 of 7 days present. Before this fix, buildOnePagerInputs had NO way to tell this
    // apart from a complete week; netSales would read $1,000 and look like a real, trustworthy
    // weekly figure for the Leadership One-Pager's $ opportunity math with nothing flagging it.
    const ds = { qsrActSummaryRows: [{ loc: '1', date: '2026-12-01', sales: 1000, allNetSales: 1000 }] };
    const [inp] = buildOnePagerInputs(ds, [], ['1'], range);
    expect(inp.netSales).toBe(1000); // the (unchanged, still real) sum
    expect(inp.salesCoverage).toBeCloseTo(1 / 7, 10); // but now visibly sparse
  });
});

describe('periodPace exposes coverage on weekly/monthly/ytd (tracking-to-plan.js districtActual)', () => {
  it('reports full coverage for a fully-populated trailing week, and low coverage for a gappy one', () => {
    const today = new Date(2026, 11, 7); // Dec 7, 2026
    const fullDs = { qsrActSummaryRows: Array.from({ length: 7 }, (_, i) =>
      ({ loc: '3708', date: new Date(2026, 11, i + 1), sales: 1000 })) };
    const full = periodPace(fullDs, ['3708'], { today });
    expect(full.weekly.actual).toBe(7000); // unchanged math
    expect(full.weekly.coverage).toBe(1);

    const gappyDs = { qsrActSummaryRows: [{ loc: '3708', date: new Date(2026, 11, 1), sales: 1000 }] };
    const gappy = periodPace(gappyDs, ['3708'], { today });
    expect(gappy.weekly.actual).toBe(1000); // unchanged math
    expect(gappy.weekly.coverage).toBeCloseTo(1 / 7, 10); // now visibly sparse, where before there was no signal at all
  });

  it('exposes coverage on monthly and ytd too, independent of weekly', () => {
    const today = new Date(2026, 11, 7);
    const ds = { qsrActSummaryRows: [{ loc: '3708', date: new Date(2026, 11, 1), sales: 1000 }] };
    const r = periodPace(ds, ['3708'], { today });
    expect(r.monthly.coverage).toBeGreaterThan(0);
    expect(r.monthly.coverage).toBeLessThan(1);
    expect(r.ytd.coverage).toBeGreaterThan(0);
    expect(r.ytd.coverage).toBeLessThan(r.monthly.coverage); // same 1 real day, diluted over a much longer YTD window
  });
});
