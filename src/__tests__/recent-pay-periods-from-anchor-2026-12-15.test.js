// @ts-nocheck
// recentPayPeriodsFromAnchor() (owner ask, 2026-12-14/15: "Need to add to Time Off Settings a
// payroll start date. Use one payroll start date range (ask input for one complete 2 week cycle)
// and populate the dropdown for recent pay periods based on that. continue to allow the custom
// start and end entry as well."). Pure-function tests per the dispatch's own explicit coverage
// list: anchor in the past landing on today's period correctly, an anchor a non-trivial number of
// cycles back, `count` honored, and the core correctness property -- every generated period's
// start date is an exact multiple-of-14-days offset from the anchor.
import { describe, it, expect } from 'vitest';
import { recentPayPeriodsFromAnchor } from '../engine/time-off.js';

function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

describe('recentPayPeriodsFromAnchor', () => {
  it('returns [] with no anchorStart', () => {
    expect(recentPayPeriodsFromAnchor(null)).toEqual([]);
    expect(recentPayPeriodsFromAnchor(undefined)).toEqual([]);
    expect(recentPayPeriodsFromAnchor('')).toEqual([]);
  });

  it('an anchor exactly 14 days before today lands today in the SECOND generated period (newest-first), the first being the one still open', () => {
    // Anchor 2026-12-01 (a Tuesday), today 2026-12-15 -- exactly one 14-day cycle later, so
    // today is day 0 of the period starting 2026-12-15, and the anchor's own period
    // (2026-12-01..2026-12-14) is the previous one.
    const periods = recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15', count: 3 });
    expect(periods[0]).toEqual({ start: '2026-12-15', end: '2026-12-28' });
    expect(periods[1]).toEqual({ start: '2026-12-01', end: '2026-12-14' });
    expect(periods[2]).toEqual({ start: '2026-11-17', end: '2026-11-30' });
  });

  it('an anchor in the past, mid-cycle, lands today inside the CURRENT (first) period', () => {
    // Anchor 2026-12-01, today 2026-12-10 -- 9 days in, still inside the anchor's own period.
    const periods = recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-10', count: 1 });
    expect(periods[0]).toEqual({ start: '2026-12-01', end: '2026-12-14' });
  });

  it('an anchor a non-trivial number of cycles back (e.g. roughly a full year, 26 cycles) still lands exactly', () => {
    // 2026-01-05 to 2027-01-05 is 365 days (2026 is not a leap year); floor(365/14) = 26 whole
    // cycles, i.e. 364 days -- so the 26th period starts 2026-01-05 + 364 days = 2027-01-04, one
    // day before the `today` given, and today (day 365) is the 2nd day of that period. Confirms
    // the walk-forward math holds over a long span, not just a few nearby cycles.
    const periods = recentPayPeriodsFromAnchor('2026-01-05', { todayStr: '2027-01-05', count: 1 });
    expect(periods[0]).toEqual({ start: '2027-01-04', end: '2027-01-17' });
  });

  it('an anchor in the future (relative to today) still resolves correctly -- today falls in the period BEFORE the anchor', () => {
    // Anchor 5 days ahead of today -- the period containing today is [anchor-14, anchor-1].
    const periods = recentPayPeriodsFromAnchor('2026-12-20', { todayStr: '2026-12-15', count: 1 });
    expect(periods[0]).toEqual({ start: '2026-12-06', end: '2026-12-19' });
  });

  it('honors a custom `count`', () => {
    expect(recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15', count: 1 }).length).toBe(1);
    expect(recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15', count: 6 }).length).toBe(6);
    expect(recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15', count: 10 }).length).toBe(10);
  });

  it('defaults count to 6 when omitted', () => {
    expect(recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15' }).length).toBe(6);
  });

  it('returns periods newest-first', () => {
    const periods = recentPayPeriodsFromAnchor('2026-01-01', { todayStr: '2026-12-15', count: 5 });
    for (let i = 1; i < periods.length; i++) expect(periods[i].start < periods[i - 1].start).toBe(true);
  });

  it('every period is a 14-day inclusive span (end = start + 13 days) by default', () => {
    const periods = recentPayPeriodsFromAnchor('2026-03-17', { todayStr: '2026-12-15', count: 8 });
    for (const p of periods) expect(daysBetween(p.start, p.end)).toBe(13);
  });

  // The core correctness property the dispatch calls out explicitly: every generated period's
  // start date must be an EXACT multiple-of-14-days offset from the anchor -- never drift by a
  // day, whatever today/anchor combination is given. Checked across many anchor/today pairs,
  // not just a couple of hand-picked examples.
  it('every generated period start is an exact multiple of periodDays away from the anchor (core property)', () => {
    const cases = [
      ['2026-01-01', '2026-12-15'],
      ['2025-06-15', '2026-12-15'],
      ['2026-12-10', '2026-12-15'], // anchor only 5 days before today
      ['2026-12-20', '2026-12-15'], // anchor in the future
      ['2024-02-29', '2026-12-15'], // anchor on a leap day
      ['2026-12-15', '2026-12-15'], // anchor == today
    ];
    for (const [anchor, today] of cases) {
      const periods = recentPayPeriodsFromAnchor(anchor, { todayStr: today, count: 12 });
      for (const p of periods) {
        const offset = daysBetween(anchor, p.start);
        // `offset % 14` can be a mathematical -0 for a negative-but-exact offset (JS's % keeps
        // the dividend's sign) -- Object.is(-0, 0) is false, so compare via === rather than
        // vitest's strict .toBe(0) to avoid a false failure on a value that IS exactly zero.
        expect(offset % 14 === 0).toBe(true);
      }
    }
  });

  it('respects a non-default periodDays (e.g. weekly, 7 days)', () => {
    const periods = recentPayPeriodsFromAnchor('2026-12-01', { todayStr: '2026-12-15', count: 2, periodDays: 7 });
    expect(periods[0]).toEqual({ start: '2026-12-15', end: '2026-12-21' });
    expect(periods[1]).toEqual({ start: '2026-12-08', end: '2026-12-14' });
  });

  it('defaults todayStr to the real current date when omitted (sanity: returns something usable, not a crash)', () => {
    const periods = recentPayPeriodsFromAnchor('2020-01-01', { count: 1 });
    expect(periods.length).toBe(1);
    expect(periods[0].start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('rejects a malformed anchor date gracefully (never throws, returns [])', () => {
    expect(recentPayPeriodsFromAnchor('not-a-date')).toEqual([]);
  });
});
