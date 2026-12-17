// @ts-nocheck
// TvA audit fix #5 (2026-12-17): a range ending on the 1st resolved to the previous month/year in US time zones.
// Run under TZ=America/Chicago (the bug only exists behind UTC); the suite is also run with the default TZ.
import { describe, it, expect } from 'vitest';
import { targetPeriodForRange } from '../engine/targets-vs-actual.js';

describe('targetPeriodForRange', () => {
  it('a range ending on Jan 1 resolves to January of the NEW year', () => {
    expect(targetPeriodForRange({ s: '2026-12-26', e: '2027-01-01' })).toEqual({ targetYear: 2027, targetMonthYm: '2027-1' });
  });
  it('a range ending on the 1st of any month resolves to that month', () => {
    expect(targetPeriodForRange({ s: '2026-11-25', e: '2026-12-01' })).toEqual({ targetYear: 2026, targetMonthYm: '2026-12' });
  });
  it('a mid-month end and a Date object are unchanged', () => {
    expect(targetPeriodForRange({ e: '2026-11-14' })).toEqual({ targetYear: 2026, targetMonthYm: '2026-11' });
    expect(targetPeriodForRange({ e: new Date(2026, 5, 30) })).toEqual({ targetYear: 2026, targetMonthYm: '2026-6' });
  });
  it('no range falls back to now', () => {
    expect(targetPeriodForRange(null, new Date(2026, 6, 4))).toEqual({ targetYear: 2026, targetMonthYm: '2026-7' });
  });
  it('documents the old bug: new Date(\'YYYY-MM-01\') reads back as the previous day behind UTC', () => {
    if (new Date().getTimezoneOffset() > 0) expect(new Date('2027-01-01').getFullYear()).toBe(2026);
  });
});
