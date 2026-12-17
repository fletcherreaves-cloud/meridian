// Targets vs Actual audit fix #1 (2026-12-17): Op Supply $ picks the cumulative Purchase Ledger snapshot, never a partial eBOS sum
// and never an average of cumulative snapshots. All numbers synthetic.
import { describe, it, expect } from 'vitest';
import { resolveMetricForRange } from '../engine/fob-reference.js';

const LOC = '1111';
const d = (y, m, day) => new Date(y, m - 1, day);
const led = (date, v, loc = LOC) => ({ loc, date, opsSupplies: v });
// Other stores carry real nonzero values so the district-wide zero-gap guard never fires.
const filler = ['2222', '3333', '4444', '5555', '6666'].flatMap(l => [led('2026-11-30', 900, l), led('2026-12-15', 400, l)]);
const ebosRange = (from, to, per) => {
  const out = []; for (let t = from.getTime(); t <= to.getTime(); t += 86400000) out.push({ loc: LOC, date: new Date(t), opsPurchases: per });
  return out;
};
const mk = (fobRows, ebosRows = []) => ({ fobRows: [...fobRows, ...filler], ebosRows, qsrFobRows: [], allMonthlyTargets: {} });
const q = (ds, s, e) => resolveMetricForRange(ds, LOC, 'opSupplyTarget', { s, e });

describe('opSupplyTarget -- ledger pick, no partial eBOS, no averaging', () => {
  const ledgers = [led('2026-11-30', 4600), led('2026-12-15', 2000), led('2026-12-16', 2150)];

  it('full November picks the 11-30 ledger over a partial (Nov 1-16) eBOS sum', () => {
    const ds = mk(ledgers, ebosRange(d(2026, 11, 1), d(2026, 11, 16), 125));
    expect(q(ds, d(2026, 11, 1), d(2026, 11, 30))).toBe(4600);
  });
  it('partial eBOS alone (no ledger) is null, never a partial month', () => {
    const ds = mk([], ebosRange(d(2026, 11, 1), d(2026, 11, 16), 125));
    expect(q(ds, d(2026, 11, 1), d(2026, 11, 30))).toBeNull();
  });
  it('Dec 1-15 picks the 12-15 row', () => {
    expect(q(mk(ledgers), d(2026, 12, 1), d(2026, 12, 15))).toBe(2000);
  });
  it('Dec 1-16 picks the 12-16 row, not the mean of 12-15 and 12-16', () => {
    const v = q(mk(ledgers), d(2026, 12, 1), d(2026, 12, 16));
    expect(v).toBe(2150);
    expect(v).not.toBe((2000 + 2150) / 2);
  });
  it('Dec 1-14 takes the 12-15 row (1 day overshoot, within the 2-day rule); Dec 1-12 does not (3 days)', () => {
    const ds = mk([led('2026-12-15', 2000)]);
    expect(q(ds, d(2026, 12, 1), d(2026, 12, 14))).toBe(2000);
    expect(q(ds, d(2026, 12, 1), d(2026, 12, 12))).toBeNull();
  });
  it('a row older than the window end understates it and is not used (Dec 1-16 with only 12-15)', () => {
    expect(q(mk([led('2026-12-15', 2000)]), d(2026, 12, 1), d(2026, 12, 16))).toBeNull();
  });
  it('a window not starting on the 1st gets no ledger value', () => {
    expect(q(mk(ledgers), d(2026, 12, 5), d(2026, 12, 15))).toBeNull();
  });
  it('a 1st-stamped row is not read as a full month', () => {
    expect(q(mk([led('2026-12-01', 50)]), d(2026, 12, 1), d(2026, 12, 1))).toBe(50);
    expect(q(mk([led('2026-12-01', 50)]), d(2026, 12, 1), d(2026, 12, 31))).toBeNull();
  });
  it('a window the eBOS stream fully reaches still uses eBOS', () => {
    const ds = mk([], ebosRange(d(2026, 10, 1), d(2026, 11, 16), 100));
    expect(q(ds, d(2026, 10, 1), d(2026, 10, 31))).toBe(3100);
  });
});
