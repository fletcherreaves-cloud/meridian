// @ts-nocheck
// Tracking to Plan (home-screen widgets, owner-requested 2026-10-08: hourly/daily/weekly/
// monthly/YTD). intradayPace is a verbatim extraction of signals.js's LiveOps `planPace` memo
// (CLAUDE.md: "diff the two computations" rule, applied before a duplicate could drift) --
// these tests pin its existing behavior. periodPace is new: weekly/monthly/YTD derived from
// each store's own official monthly $ target via a flat run-rate, since no separately-uploaded
// weekly/YTD budget exists anywhere in Meridian's data model.
import { describe, it, expect } from 'vitest';
import { intradayPace, periodPace } from '../engine/tracking-to-plan.js';

describe('intradayPace', () => {
  it('computes $ and GC pace from completed hours, and projects EOD from the remaining hours', () => {
    const rows = [
      { product_sales: 100, proj_sales_dollars: 120, transactions: 10, proj_total_transactions: 12 },
      { product_sales: 0, proj_sales_dollars: 80, transactions: 0, proj_total_transactions: 8 },
    ];
    const r = intradayPace(rows);
    expect(r.doneActual).toBe(100);
    expect(r.fullProj).toBe(200);
    expect(r.pacePct).toBeCloseTo(100 / 120 * 100, 5);
    expect(r.projectedEOD).toBe(100 + 80); // actual so far + remaining hour's projection
    expect(r.hasGC).toBe(true);
    expect(r.gcPacePct).toBeCloseTo(10 / 12 * 100, 5);
  });

  it('returns null when the day has no projection at all (regression guard)', () => {
    expect(intradayPace([])).toBeNull();
    expect(intradayPace([{ product_sales: 0, proj_sales_dollars: 0 }])).toBeNull();
  });

  it('degrades to $-only pace when GC projections are absent (narrower select, e.g. shared darRows)', () => {
    const rows = [{ product_sales: 50, proj_sales_dollars: 100 }];
    const r = intradayPace(rows);
    expect(r.pacePct).toBeCloseTo(50, 5);
    expect(r.hasGC).toBe(false);
    expect(r.gcPacePct).toBeNull();
  });
});

describe('periodPace', () => {
  const LOC = '3708'; // real DEFAULT_TARGETS store, tProdSales:111513.16

  it('with no actual sales loaded at all, plans to zero (nothing to pace against) rather than a flat full-period run-rate', () => {
    // 2026-12-15 fix: the plan-to-date is prorated by real data COVERAGE, not just calendar
    // days elapsed (see tracking-to-plan.js's periodPace header comment). With zero rows
    // loaded, coverage is 0 for every period, so the plan collapses to 0 right along with the
    // actual -- pacePct reads null ("—"), not a misleading 0% behind a full week/month's plan.
    const today = new Date(2026, 9, 8); // Oct 8 2026, 31-day month, 8 days elapsed
    const r = periodPace({}, [LOC], { today });
    expect(r.monthly.fullMonthTarget).toBeCloseTo(111513.16, 2);
    expect(r.monthly.plan).toBe(0);
    expect(r.weekly.plan).toBe(0);
    expect(r.monthly.actual).toBe(0);
    expect(r.monthly.pacePct).toBeNull();
    expect(r.weekly.pacePct).toBeNull();
  });

  it('sums actual sales from the real auto-first sales rows into weekly/monthly/YTD actual, and prorates the plan to the days actually present', () => {
    const today = new Date(2026, 9, 8);
    const ds = {
      qsrActSummaryRows: [
        { loc: LOC, date: new Date(2026, 9, 5), sales: 5000 },  // within trailing 7 days AND this month
        { loc: LOC, date: new Date(2026, 9, 8), sales: 4000 },  // today
        { loc: LOC, date: new Date(2026, 0, 15), sales: 3000 }, // January -- counts toward YTD only
      ],
    };
    const r = periodPace(ds, [LOC], { today });
    expect(r.weekly.actual).toBe(9000);
    expect(r.monthly.actual).toBe(9000);
    expect(r.ytd.actual).toBe(12000);
    const dailyRate = 111513.16 / 31;
    // Weekly window (Oct 2-8, 7 days) has rows on exactly 2 of those 7 days (Oct 5, Oct 8) ->
    // coverage 2/7 -> plan paced to 2 days' worth, not a flat 7.
    expect(r.weekly.coverage).toBeCloseTo(2 / 7, 10);
    expect(r.weekly.plan).toBeCloseTo(dailyRate * 2, 2);
    // Monthly window (Oct 1-8, 8 days) also has rows on exactly 2 of those 8 days ->
    // coverage 2/8 -> plan paced to 2 days' worth, not a flat 8.
    expect(r.monthly.coverage).toBeCloseTo(2 / 8, 10);
    expect(r.monthly.plan).toBeCloseTo(dailyRate * 2, 2);
    // YTD target = 9 full months (Jan-Sep, unscaled -- real, already-closed history) +
    // October's coverage-prorated elapsed-day share (the same dailyRate*2 as monthly.plan).
    expect(r.ytd.plan).toBeCloseTo(111513.16 * 9 + dailyRate * 2, 1);
  });

  it('REGRESSION (owner report, 2026-12-15): a week with 5 of 7 days of real data paces against a 5-day plan, not a flat 7-day plan', () => {
    // Mirrors the exact production shape: a trailing week where the most recent 1-2 days
    // haven't posted real sales yet (QSRSoft DAR pause / fallback-pull latency), while the
    // earlier days of the week DID post, and matched the real P&L total exactly. Before this
    // fix, "Tracking to Plan" read a false ~71-76% because the actual (5 real days) was
    // compared against a plan sized for all 7 nominal days of the window.
    const today = new Date(2026, 11, 15); // Dec 15 2026
    const ds = { qsrActSummaryRows: [
      // Dec 9-13 (5 days) have real data; Dec 14-15 do not (not yet loaded).
      { loc: LOC, date: new Date(2026, 11, 9), sales: 900813.51 },
      { loc: LOC, date: new Date(2026, 11, 10), sales: 894074.79 },
      { loc: LOC, date: new Date(2026, 11, 11), sales: 907229.05 },
      { loc: LOC, date: new Date(2026, 11, 12), sales: 940722.87 },
      { loc: LOC, date: new Date(2026, 11, 13), sales: 868111.17 },
    ] };
    const r = periodPace(ds, [LOC], { today });
    const dim = 31; // December
    const dailyRate = 111513.16 / dim;
    expect(r.weekly.coverage).toBeCloseTo(5 / 7, 10);
    // Old (buggy) behavior would have been dailyRate*7; the fix is dailyRate*5 -- the plan
    // scales down with the days that are actually present, same as the actual did.
    expect(r.weekly.plan).toBeCloseTo(dailyRate * 5, 2);
    expect(r.weekly.plan).not.toBeCloseTo(dailyRate * 7, 2);
    // A store genuinely pacing right on target for those 5 real days now reads ~100%, not
    // the false ~71% a flat 7-day plan would have produced.
    const onPaceActual = dailyRate * 5;
    const onPaceR = periodPace({ qsrActSummaryRows: [
      { loc: LOC, date: new Date(2026, 11, 9), sales: onPaceActual / 5 },
      { loc: LOC, date: new Date(2026, 11, 10), sales: onPaceActual / 5 },
      { loc: LOC, date: new Date(2026, 11, 11), sales: onPaceActual / 5 },
      { loc: LOC, date: new Date(2026, 11, 12), sales: onPaceActual / 5 },
      { loc: LOC, date: new Date(2026, 11, 13), sales: onPaceActual / 5 },
    ] }, [LOC], { today });
    expect(onPaceR.weekly.pacePct).toBeCloseTo(100, 5);
  });

  it('sums district-wide across multiple stores rather than averaging (dollar-weighted, never averaged)', () => {
    const today = new Date(2026, 9, 8);
    const ds = { qsrActSummaryRows: [
      { loc: '3708', date: new Date(2026, 9, 8), sales: 1000 },
      { loc: '5183', date: new Date(2026, 9, 8), sales: 2000 },
    ] };
    const r = periodPace(ds, ['3708', '5183'], { today });
    expect(r.monthly.actual).toBe(3000);
    // target is the SUM of both stores' monthly targets, not an average; each store has only
    // 1 of 8 MTD days present (today, Oct 8) -> 2 presence-days total against 16 expected
    // (2 locs x 8 days) -> coverage 1/8 -> plan paced to 1 day's worth, not a flat 8.
    const dailyRate = (111513.16 + 162267.33) / 31;
    expect(r.monthly.coverage).toBeCloseTo(1 / 8, 10);
    expect(r.monthly.plan).toBeCloseTo(dailyRate * 1, 1);
  });

  it('names the derivation method explicitly, so a UI consumer never mistakes it for an uploaded budget', () => {
    const r = periodPace({}, ['3708'], { today: new Date(2026, 9, 8) });
    expect(r.method).toMatch(/derived/i);
    expect(r.method).toMatch(/no separately-uploaded/i);
  });
});
