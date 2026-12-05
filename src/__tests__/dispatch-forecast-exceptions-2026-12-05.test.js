// @ts-nocheck
// Forecasting Command Center Phase 2 -- the exception rail (memory/plan-forecasting-command-
// center-2026-11-04.md §6). computeForecastExceptions is a pure union/selection layer over the
// two already-shipped, already-tested Phase 1 engines (owner-sales-forecast.js's REVIEW flag,
// owner-labor-tpph-forecast.js's trend arrow) -- these tests check the UNION/sort/severity logic
// this module adds, not the underlying models' own arithmetic (already covered by
// dispatch-80-owner-sales-forecast-model.test.js / dispatch-80-phase2-labor-tpph-forecast-
// 2026-11-04.test.js).
import { describe, it, expect } from 'vitest';
import { computeForecastExceptions } from '../engine/forecast-exceptions.js';
import { weekStartOf, addD } from '../utils/date.js';

const ASOF = new Date(2026, 10, 4, 12, 0, 0); // Nov 4, 2026

// Same weekly-comp fixture builder as dispatch-80-owner-sales-forecast-model.test.js -- builds
// `weeks` trailing weeks of current + LY(-364d) daily sales rows reproducing an exact comp% per
// week, via the engine's own week-boundary helper.
function buildWeeklyRows(loc, asOf, weekCompPcts, baseLy = 10000) {
  const curWeekStart = weekStartOf(asOf);
  const rows = [];
  weekCompPcts.forEach((pct, idx) => {
    const i = weekCompPcts.length - idx;
    const wkStart = addD(curWeekStart, -7 * i);
    for (let d = 0; d < 7; d++) {
      const curDate = addD(wkStart, d);
      const lyDate = addD(curDate, -364);
      rows.push({ loc, date: curDate, sales: baseLy * (1 + pct) });
      rows.push({ loc, date: lyDate, sales: baseLy });
    }
  });
  return rows;
}

// Same per-window-day fixture as dispatch-80-phase2-labor-tpph-forecast-2026-11-04.test.js --
// one real day inside each of L3M/L6W/LM/MTD, carrying the raw atoms laborPct (laborDollar÷sales)
// and tpph (gc÷actHrs) actually derive from.
function dayRows(loc, date, { sales, laborDollar, gc, actHrs }) {
  return {
    laborRows: [{ loc, date, sales, gc }],
    opsLaborRows: [{ loc, date, laborDollar }],
    ctrlRows: [{ loc, date, actHrs }],
  };
}
function mergeDs(...parts) {
  const ds = { loaded: true, laborRows: [], opsLaborRows: [], ctrlRows: [] };
  for (const p of parts) {
    ds.laborRows.push(...(p.laborRows || []));
    ds.opsLaborRows.push(...(p.opsLaborRows || []));
    ds.ctrlRows.push(...(p.ctrlRows || []));
  }
  return ds;
}

describe('computeForecastExceptions', () => {
  it('flags a store with a real sales-comp swing crossing the owner review threshold, not a flat one', () => {
    const pctsFlagged = [0, 0, 0, 0, -0.06, -0.06]; // real dip, same fixture as the Phase 1 test
    const pctsFlat = [0, 0, 0, 0, 0, 0];
    const ds = {
      loaded: true,
      laborRows: [
        ...buildWeeklyRows('A', ASOF, pctsFlagged, 10000),
        ...buildWeeklyRows('B', ASOF, pctsFlat, 10000),
      ],
    };
    const out = computeForecastExceptions(ds, ['A', 'B'], ASOF);
    expect(out.targetYear).toBe(2026);
    expect(out.targetMonth).toBe(11);
    const salesEx = out.exceptions.filter(e => e.metric === 'sales');
    expect(salesEx).toHaveLength(1);
    expect(salesEx[0].loc).toBe('A');
    expect(salesEx[0].direction).toBe('down');
    expect(salesEx[0].swing).toBeLessThan(0);
    expect(salesEx[0].reason).toMatch(/down/i);
    expect(salesEx[0].severity).toBeGreaterThan(1); // past the dial, not just near it
    // Flat store B never appears for sales at all.
    expect(out.exceptions.some(e => e.loc === 'B' && e.metric === 'sales')).toBe(false);
  });

  it('flags a store whose labor% is trending up past the slope dial, with the L3M->MTD swing as the number', () => {
    const ds = mergeDs(
      dayRows('C', new Date(2026, 7, 15), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }), // L3M-only window
      dayRows('C', new Date(2026, 8, 25), { sales: 100, laborDollar: 22, gc: 1000, actHrs: 200 }), // L6W+L3M
      dayRows('C', new Date(2026, 9, 10), { sales: 100, laborDollar: 25, gc: 1000, actHrs: 200 }), // LM+L6W+L3M
      dayRows('C', new Date(2026, 10, 2), { sales: 100, laborDollar: 30, gc: 1000, actHrs: 200 }), // MTD+L6W+L3M
    );
    const out = computeForecastExceptions(ds, ['C'], ASOF);
    const laborEx = out.exceptions.filter(e => e.metric === 'laborPct');
    expect(laborEx).toHaveLength(1);
    expect(laborEx[0].direction).toBe('up');
    expect(laborEx[0].swing).toBeGreaterThan(0); // MTD laborPct > L3M laborPct
    expect(laborEx[0].reason).toMatch(/up/i);
  });

  it('flags a store whose TPPH is trending down past the slope dial', () => {
    const ds = mergeDs(
      dayRows('D', new Date(2026, 7, 15), { sales: 100, laborDollar: 15, gc: 1200, actHrs: 200 }), // tpph 6.0, L3M
      dayRows('D', new Date(2026, 8, 25), { sales: 100, laborDollar: 15, gc: 1100, actHrs: 200 }), // tpph 5.5
      dayRows('D', new Date(2026, 9, 10), { sales: 100, laborDollar: 15, gc: 1000, actHrs: 200 }), // tpph 5.0
      dayRows('D', new Date(2026, 10, 2), { sales: 100, laborDollar: 15, gc: 800, actHrs: 200 }),  // tpph 4.0, MTD
    );
    const out = computeForecastExceptions(ds, ['D'], ASOF);
    const tpphEx = out.exceptions.filter(e => e.metric === 'tpph');
    expect(tpphEx).toHaveLength(1);
    expect(tpphEx[0].direction).toBe('down');
    expect(tpphEx[0].swing).toBeLessThan(0);
    expect(tpphEx[0].valueKind).toBe('tpph');
  });

  it('never flags a store with no real swing on any metric (a flat/ordinary store produces zero rows)', () => {
    const ds = mergeDs(
      dayRows('E', new Date(2026, 7, 15), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }),
      dayRows('E', new Date(2026, 8, 25), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }),
      dayRows('E', new Date(2026, 9, 10), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }),
      dayRows('E', new Date(2026, 10, 2), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }),
    );
    const out = computeForecastExceptions(ds, ['E'], ASOF);
    expect(out.exceptions).toHaveLength(0);
  });

  it('never fabricates a sales exception for a store with no comp history at all', () => {
    const ds = { loaded: true, laborRows: [{ loc: 'NEW', date: new Date(2025, 10, 10), sales: 50000 }] };
    const out = computeForecastExceptions(ds, ['NEW'], ASOF);
    expect(out.exceptions.filter(e => e.loc === 'NEW' && e.metric === 'sales')).toHaveLength(0);
  });

  it('sorts the unified list by severity (multiples of each metric\'s own dial) descending, across metrics', () => {
    const salesDs = buildWeeklyRows('A', ASOF, [0, 0, 0, 0, -0.30, -0.30], 10000); // huge, obvious swing
    const laborPart = [
      dayRows('C', new Date(2026, 7, 15), { sales: 100, laborDollar: 20, gc: 1000, actHrs: 200 }),
      dayRows('C', new Date(2026, 8, 25), { sales: 100, laborDollar: 22, gc: 1000, actHrs: 200 }),
      dayRows('C', new Date(2026, 9, 10), { sales: 100, laborDollar: 25, gc: 1000, actHrs: 200 }),
      dayRows('C', new Date(2026, 10, 2), { sales: 100, laborDollar: 30, gc: 1000, actHrs: 200 }), // smaller swing than A's sales, but still over its own (much tighter) dial
    ];
    const merged = mergeDs(...laborPart);
    merged.laborRows.push(...salesDs);
    const out = computeForecastExceptions(merged, ['A', 'C'], ASOF);
    expect(out.exceptions.length).toBeGreaterThanOrEqual(2);
    // Every entry's severity is non-increasing down the list.
    for (let i = 1; i < out.exceptions.length; i++) {
      expect(out.exceptions[i - 1].severity).toBeGreaterThanOrEqual(out.exceptions[i].severity);
    }
  });
});
