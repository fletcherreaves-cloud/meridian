// @ts-nocheck
// Found 2026-12-02: metric-source.js's 'sales'/'gc'/'oepe'/'r2p'/'avgCheck' chains read
// darManualRows (src/lib/supabase.js's loadDarManual) directly, with no 'sum'/weighted-average
// aggMode on any of those srcs tuples. _resolveLeg's default 'first' mode -- "first row that
// has a real value wins" -- is correct for a source that's already one row per (loc,date), but
// loadDarManual's raw rows are one row per (loc, date, HOUR). Whenever this source ended up
// being the leg that answered for a day, it silently returned just ONE HOUR's sales/oepe/etc.,
// mislabeled as the day's total/average. Fixed by pre-aggregating through this function (same
// pattern as aggregateLifelenzDarDaily, src/engine/lifelenz-dar-daily.js) before the rows ever
// reach metric-source.js -- App.js's loader for 'darManualDailyRows' now does
// `loadDarManual().then(aggregateDarManualDaily)`.
import { describe, it, expect } from 'vitest';
import { aggregateDarManualDaily } from '../engine/dar-manual-daily.js';

const hr = (loc, date, hour, { sales = 0, gc = 0, oepe, oepePk, r2p, ctp } = {}) =>
  ({ loc, date, hour, sales, gc, oepe, oepePk, r2p, ctp, check: gc > 0 ? sales / gc : 0 });

describe('aggregateDarManualDaily', () => {
  it('sums sales and gc across the day — not just one hour', () => {
    const rows = [
      hr('3708', '2026-11-25', '06:00', { sales: 1000, gc: 80 }),
      hr('3708', '2026-11-25', '07:00', { sales: 1200, gc: 95 }),
      hr('3708', '2026-11-25', '08:00', { sales: 900, gc: 70 }),
    ];
    const daily = aggregateDarManualDaily(rows);
    expect(daily).toHaveLength(1);
    expect(daily[0].sales).toBe(3100);
    expect(daily[0].gc).toBe(245);
  });

  it('gc-weighted daily average for oepe/r2p/ctp -- not a naive mean-of-hours, and not just the first hour', () => {
    const rows = [
      hr('3708', '2026-11-25', '06:00', { gc: 80, oepe: 200, r2p: 30, ctp: 5 }),
      hr('3708', '2026-11-25', '07:00', { gc: 20, oepe: 400, r2p: 60, ctp: 10 }),
    ];
    const daily = aggregateDarManualDaily(rows)[0];
    // naive mean would be 300; the heavier (80 gc) hour should pull it toward 200, not 400
    const expectedOepe = (200 * 80 + 400 * 20) / 100;
    expect(daily.oepe).toBeCloseTo(expectedOepe, 5);
    expect(daily.oepe).not.toBe(200); // not just the first hour either
    const expectedR2p = (30 * 80 + 60 * 20) / 100;
    expect(daily.r2p).toBeCloseTo(expectedR2p, 5);
  });

  it('check (avg check) is recomputed exactly as sumSales/sumGc, not a weighted average of the hourly check field', () => {
    const rows = [
      hr('3708', '2026-11-25', '06:00', { sales: 1240.55, gc: 185 }),
      hr('3708', '2026-11-25', '07:00', { sales: 985.10, gc: 140 }),
    ];
    const daily = aggregateDarManualDaily(rows)[0];
    expect(daily.check).toBeCloseTo((1240.55 + 985.10) / (185 + 140), 6);
  });

  it('separates distinct (loc, date) keys correctly', () => {
    const rows = [
      hr('3708', '2026-11-25', '06:00', { sales: 1000, gc: 80 }),
      hr('6178', '2026-11-25', '06:00', { sales: 500, gc: 40 }),
      hr('3708', '2026-11-26', '06:00', { sales: 1100, gc: 85 }),
    ];
    const daily = aggregateDarManualDaily(rows);
    expect(daily).toHaveLength(3);
    const byKey = Object.fromEntries(daily.map(d => [`${d.loc}|${d.date}`, d]));
    expect(byKey['3708|2026-11-25'].sales).toBe(1000);
    expect(byKey['6178|2026-11-25'].sales).toBe(500);
    expect(byKey['3708|2026-11-26'].sales).toBe(1100);
  });

  it('a row missing loc/date is dropped, not thrown on', () => {
    expect(() => aggregateDarManualDaily([{ hour: '06:00', sales: 100 }])).not.toThrow();
    expect(aggregateDarManualDaily([{ hour: '06:00', sales: 100 }])).toEqual([]);
  });

  it('empty/null input degrades to an empty array', () => {
    expect(aggregateDarManualDaily([])).toEqual([]);
    expect(aggregateDarManualDaily(null)).toEqual([]);
  });

  it('a zero-gc hour contributes to sales/gc sums but not the weighted service-time average (avoids a divide-by-zero skew)', () => {
    const rows = [
      hr('3708', '2026-11-25', '06:00', { sales: 0, gc: 0, oepe: 9999 }), // closed hour, nonsense oepe
      hr('3708', '2026-11-25', '07:00', { sales: 1000, gc: 80, oepe: 200 }),
    ];
    const daily = aggregateDarManualDaily(rows)[0];
    expect(daily.oepe).toBe(200); // the zero-gc hour's 9999 must not pollute the average
  });
});
