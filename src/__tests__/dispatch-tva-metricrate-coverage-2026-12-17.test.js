// @ts-nocheck
// TvA audit fix #3 (2026-12-17): metricRate returned the Σ/Σ value even when the ratio legs covered only part of the window
// (DAR legs stop at the compliance pause while per-day Operations Report fields continue). Synthetic numbers only.
import { describe, it, expect } from 'vitest';
import { metricRate, metricSumRatio, metricAvg } from '../engine/metric-source.js';

const LOC = '1111';
const day = n => new Date(2026, 10, n, 12);
// DAR-style legs: 5 days at 50 s/transaction (total 50,000,000 us over 1,000 cars).
const legRow = n => ({ loc: LOC, date: day(n), _dtTotal: 50000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 1000 });
const opsRow = (n, oepe) => ({ loc: LOC, date: day(n), oepe });
const RANGE = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 10) };

// Post-pause DAR rows are PRESENT with explicit 0 legs (measured live), not absent -- the shape the real bug has.
const zeroLegRow = n => ({ loc: LOC, date: day(n), _dtTotal: 0, _dtStore: 0, _dtHeldTime: 0, _dtCars: 0 });

describe('metricRate coverage awareness', () => {
  it('explicit zero-weight leg rows after the last real day still count as partial coverage', () => {
    const ds = {
      qsrActSummaryRows: [...[1, 2, 3, 4, 5].map(legRow), ...[6, 7, 8, 9, 10].map(zeroLegRow)],
      opsRows: Array.from({ length: 10 }, (_, i) => opsRow(i + 1, 60)),
    };
    const sr = metricSumRatio(ds, [LOC], RANGE, 'oepe');
    expect(sr.value).toBeCloseTo(50, 6); // the old answer: days 1-5 only
    expect(sr.weighted).toBe(5);
    const v = metricRate(ds, [LOC], RANGE, 'oepe');
    expect(v).toBeCloseTo(metricAvg(ds, [LOC], RANGE, 'oepe'), 6);
    expect(v).not.toBeCloseTo(50, 3);
  });

  it('window straddling a leg\'s last day falls back to the path that covers the whole window', () => {
    const ds = {
      qsrActSummaryRows: [1, 2, 3, 4, 5].map(legRow),
      opsRows: Array.from({ length: 10 }, (_, i) => opsRow(i + 1, 60)),
    };
    // Old behaviour: the sum-ratio over days 1-5 only (50). It would answer for half the window.
    expect(metricSumRatio(ds, [LOC], RANGE, 'oepe').value).toBeCloseTo(50, 6);
    expect(metricSumRatio(ds, [LOC], RANGE, 'oepe').n).toBe(5);
    const v = metricRate(ds, [LOC], RANGE, 'oepe');
    expect(v).toBeCloseTo(metricAvg(ds, [LOC], RANGE, 'oepe'), 6);
    expect(v).not.toBeCloseTo(50, 3);
  });

  it('complete coverage is unchanged: still the Σ/Σ value', () => {
    const ds = {
      qsrActSummaryRows: [1, 2, 3, 4, 5].map(legRow),
      opsRows: [1, 2, 3, 4, 5].map(n => opsRow(n, 60)),
    };
    const r = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 5) };
    expect(metricRate(ds, [LOC], r, 'oepe')).toBe(metricSumRatio(ds, [LOC], r, 'oepe').value);
  });

  it('no legs at all still falls back to metricAvg (unchanged)', () => {
    const ds = { opsRows: [1, 2, 3].map(n => opsRow(n, 70)) };
    expect(metricRate(ds, [LOC], RANGE, 'oepe')).toBeCloseTo(70, 6);
  });

  it('a window entirely inside the leg coverage is unchanged even when later days exist elsewhere', () => {
    const ds = {
      qsrActSummaryRows: [1, 2, 3, 4, 5].map(legRow),
      opsRows: Array.from({ length: 10 }, (_, i) => opsRow(i + 1, 60)),
    };
    const r = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 5) };
    expect(metricRate(ds, [LOC], r, 'oepe')).toBeCloseTo(50, 6);
  });

  // Never flip the whole window for a stray gap (the "never average averages" rule) or an in-progress day.
  const R30 = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 30) };
  it('one uncovered day in a 30-day window keeps the Σ/Σ value (stray gap, not a real one)', () => {
    const days = Array.from({ length: 30 }, (_, i) => i + 1);
    const ds = {
      qsrActSummaryRows: days.filter(n => n !== 15).map(legRow),     // day 15 has no legs...
      opsRows: days.map(n => opsRow(n, 60)),                          // ...but a stored per-day rate
    };
    const sr = metricSumRatio(ds, [LOC], R30, 'oepe');
    expect(sr.weighted).toBe(29);
    expect(metricRate(ds, [LOC], R30, 'oepe')).toBeCloseTo(sr.value, 9);
    expect(metricRate(ds, [LOC], R30, 'oepe')).not.toBeCloseTo(60, 3);
  });
  it('an in-progress TODAY (present, tiny legs, extreme rate) is still weighted by volume, not averaged in', () => {
    const today = { loc: LOC, date: day(30), _dtTotal: 20000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 100 }; // 200 s on 100 cars
    const ds = {
      qsrActSummaryRows: [...Array.from({ length: 29 }, (_, i) => legRow(i + 1)), today],
      opsRows: Array.from({ length: 30 }, (_, i) => opsRow(i + 1, 60)),
    };
    const sr = metricSumRatio(ds, [LOC], R30, 'oepe');
    expect(sr.weighted).toBe(30);
    expect(metricRate(ds, [LOC], R30, 'oepe')).toBeCloseTo(sr.value, 9);
    expect(sr.value).toBeCloseTo((29 * 50000000 + 20000000) / (29 * 1000 + 100) / 1000, 6);
  });
  it('a pause-sized gap (13 of 30 days) still falls back', () => {
    const ds = {
      qsrActSummaryRows: [...Array.from({ length: 17 }, (_, i) => legRow(i + 1)), ...Array.from({ length: 13 }, (_, i) => zeroLegRow(i + 18))],
      opsRows: Array.from({ length: 30 }, (_, i) => opsRow(i + 1, 60)),
    };
    expect(metricRate(ds, [LOC], R30, 'oepe')).toBeCloseTo(metricAvg(ds, [LOC], R30, 'oepe'), 9);
  });
});
