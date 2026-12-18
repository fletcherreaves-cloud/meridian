// @ts-nocheck
// The shared partial-closed-day rule (src/engine/dar-completeness.js) and its manual-daily consumer.
import { describe, it, expect } from 'vitest';
import { findPartialStoreDays, dropPartialClosedDays, darSlotMinutes } from '../engine/dar-completeness.js';
import { aggregateDarManualDaily } from '../engine/dar-manual-daily.js';

const slot = (k) => { const m = (240 + 15 * k) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const day = (loc, date, lastK) => Array.from({ length: 96 }, (_, i) => ({ loc, date, hour: slot(i + 1), sales: i + 1 >= 5 && i + 1 <= lastK ? 50 : 0, gc: 5 }));
const OPTS = { dayField: 'date', slotField: 'hour', salesField: 'sales', closedBefore: '2026-12-18' };
const week = (loc, lastK = 76) => ['10', '11', '12', '13', '14', '15', '16'].flatMap(d => day(loc, `2026-12-${d}`, lastK));

describe('darSlotMinutes', () => {
  it('maps the after-midnight tail of the 4am business day past 24:00', () => {
    expect(darSlotMinutes('05:15')).toBe(315);
    expect(darSlotMinutes('23:00')).toBe(1380);
    expect(darSlotMinutes('00:15')).toBe(15 + 1440);
    expect(darSlotMinutes('04:00')).toBe(240 + 1440);
    expect(darSlotMinutes('25:00')).toBe(1500);
  });
});

describe('findPartialStoreDays', () => {
  it('flags a closed day whose last non-zero slot is 2h+ before the store\'s own median close', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-17', 18)];
    expect([...findPartialStoreDays(rows, OPTS).partial.keys()]).toEqual(['3708|2026-12-17']);
  });
  it('does not flag a day only 1h short of normal close', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-17', 72)];
    expect(findPartialStoreDays(rows, OPTS).partial.size).toBe(0);
  });
  it('does not flag a low-sales day that traded to close', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-17', 76).map(r => ({ ...r, sales: r.sales ? 5 : 0 }))];
    expect(findPartialStoreDays(rows, OPTS).partial.size).toBe(0);
  });
  it('never judges the open (in-progress) business day', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-18', 18)];
    expect(findPartialStoreDays(rows, OPTS).partial.size).toBe(0);
  });
  it('a fully zero day is a closed store, not a partial one', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-17', 0)];
    expect(findPartialStoreDays(rows, OPTS).partial.size).toBe(0);
  });
  it('no history: needs the zero-filled grid as evidence; a sparse upload is not judged', () => {
    const grid = day('3708', '2026-12-17', 18);
    expect(findPartialStoreDays(grid, OPTS).partial.size).toBe(1);
    const sparse = [{ loc: '3708', date: '2026-12-17', hour: '12:00', sales: 500 }, { loc: '3708', date: '2026-12-17', hour: '13:00', sales: 300 }];
    expect(findPartialStoreDays(sparse, OPTS).partial.size).toBe(0);
  });
  it('no history but a remembered baseline judges a narrow read', () => {
    const rows = day('3708', '2026-12-17', 40);       // last trading slot 14:00, grid present
    const withMemo = findPartialStoreDays(rows, { ...OPTS, fallbackBaseline: new Map([['3708', 23 * 60]]) });
    expect(withMemo.partial.size).toBe(1);
  });
  it('is per store: one store\'s short day does not flag its neighbours', () => {
    const rows = [...week('3708'), ...week('6178'), ...day('3708', '2026-12-17', 18), ...day('6178', '2026-12-17', 76)];
    expect([...findPartialStoreDays(rows, OPTS).partial.keys()]).toEqual(['3708|2026-12-17']);
  });
});

describe('dropPartialClosedDays / aggregateDarManualDaily', () => {
  it('drops the partial store-day and keeps everything else, without mutating its input', () => {
    const rows = [...week('3708'), ...day('3708', '2026-12-17', 18)];
    const n = rows.length;
    const out = dropPartialClosedDays(rows, OPTS);
    expect(rows).toHaveLength(n);
    expect(out.some(r => r.date === '2026-12-17')).toBe(false);
    expect(out).toHaveLength(7 * 96);
  });
  it('aggregateDarManualDaily no longer emits a day total for the partial closed day', () => {
    // dated in the past relative to the real clock, so the day is genuinely closed whenever this runs
    const rows = ['2020-03-02', '2020-03-03', '2020-03-04', '2020-03-05', '2020-03-06'].flatMap(d => day('3708', d, 76))
      .concat(day('3708', '2020-03-07', 18));
    const daily = aggregateDarManualDaily(rows);
    expect(daily.map(r => r.date)).toEqual(['2020-03-02', '2020-03-03', '2020-03-04', '2020-03-05', '2020-03-06']);
    expect(daily[0].sales).toBe(72 * 50);
  });
});
