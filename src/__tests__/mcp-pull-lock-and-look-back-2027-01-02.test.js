// @ts-nocheck
// The QSRSoft connector pull runs one at a time and reads 35 days back once a week, so a day QSRSoft corrects late is picked up.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const { wideDatesPure, WIDE_DAYS_BACK } = await import('../../scripts/qsrsoft-mcp-pull.mjs');
const SUN = { todayISO: '2027-01-03', lastClosedISO: '2027-01-02', reason: 'due', covered: new Set(['2027-01-02']), daysBack: 7 };

describe('weekly look back', () => {
  it('on Sunday reads the 28 days the daily window has already passed, with no day read twice', () => {
    const d = wideDatesPure(SUN);
    expect(d).toHaveLength(WIDE_DAYS_BACK - 7);
    expect(d[0]).toBe('2026-12-26');
    expect(d.at(-1)).toBe('2026-11-29');
  });
  it('would have read all four December days that stayed on the old number', () => {
    const sundays = ['2026-12-13', '2026-12-20', '2026-12-27', '2027-01-03', '2027-01-10'];
    const read = new Set(sundays.flatMap(s => {
      const last = new Date(Date.parse(`${s}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
      return wideDatesPure({ ...SUN, todayISO: s, lastClosedISO: last, covered: new Set([last]) });
    }));
    for (const day of ['2026-12-03', '2026-12-04', '2026-12-23', '2026-12-24']) expect(read.has(day)).toBe(true);
  });
  it('not on another day, not on a late-store run, and not until the last closed day is in', () => {
    expect(wideDatesPure({ ...SUN, todayISO: '2027-01-04', lastClosedISO: '2027-01-03', covered: new Set(['2027-01-03']) })).toEqual([]);
    expect(wideDatesPure({ ...SUN, reason: 'late-stores' })).toEqual([]);
    expect(wideDatesPure({ ...SUN, covered: new Set(['2027-01-01']) })).toEqual([]);
  });
  it('runs after the speed picks are saved', () => {
    const src = readFileSync('scripts/qsrsoft-mcp-pull.mjs', 'utf8');
    expect(src.indexOf('await savePicks(')).toBeGreaterThan(0);
    expect(src.indexOf('pullDays(accessToken, wide, tracker)')).toBeGreaterThan(src.indexOf('await savePicks('));
  });
});

it('only one pull runs at a time, whichever branch started it, and a waiting run is not a cancelled one', () => {
  const yml = readFileSync('.github/workflows/qsrsoft-mcp-pull.yml', 'utf8');
  expect(yml).toMatch(/\nconcurrency:\n  group: qsrsoft-mcp-pull\n  cancel-in-progress: false\n/);
});
