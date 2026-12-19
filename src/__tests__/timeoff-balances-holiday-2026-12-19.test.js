// @ts-nocheck
// Owner ask 2026-12-19: "add holidays to the balances report" -- the holiday bucket gets its own totals, per-person
// line and CSV/PDF row next to Vacation and PTO, and is no longer only folded into the combined total.
import { describe, it, expect } from 'vitest';
import { timeOffUtilizationReport, timeOffBalanceDetailRows } from '../engine/time-off.js';

const bal = (personId, bucket, grantedDays, usedDays, loc = '3708') => ({ personId, bucket, grantedDays, usedDays, carriedInDays: 0, adjustedDays: 0, year: 2027, loc });

describe('Balances report holiday bucket', () => {
  const balances = [bal('p1', 'vacation', 10, 2), bal('p1', 'pto', 5, 1), bal('p1', 'holiday', 3, 1), bal('p2', 'holiday', 3, 0, '6972')];
  const r = timeOffUtilizationReport({ balances, year: 2027 });

  it('totals holiday separately', () => {
    expect(r.holidayGrantedDays).toBe(6);
    expect(r.holidayUsedDays).toBe(1);
    expect(r.holidayUtilizationPct).toBeCloseTo(1 / 6);
    expect(r.totalGrantedDays).toBe(21); // combined total is unchanged
  });
  it('gives each person a holiday available figure and each store a holiday subtotal', () => {
    const p1 = r.byPerson.find(p => p.personId === 'p1');
    expect(p1).toMatchObject({ holidayGranted: 3, holidayUsed: 1, holidayAvailable: 2, holidayGrantedRaw: 3 });
    const s = r.byStore.find(g => g.loc === '3708');
    expect(s).toMatchObject({ holidayGranted: 3, holidayUsed: 1 });
  });
  it('the CSV/PDF rows include a Holiday line for every person and subtotal', () => {
    const { rows } = timeOffBalanceDetailRows(r, { nameOf: id => id, storeLabelOf: l => l });
    const holidayRows = rows.filter(x => x[2] === 'Holiday');
    expect(holidayRows.length).toBe(4); // 2 people + 2 store subtotals
    expect(holidayRows[0].slice(3, 8)).toEqual([3, 0, 1, 0, 2]);
  });
});
