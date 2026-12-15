// @ts-nocheck
// date.js's sodOf/eodOf had zero direct test coverage despite being live: used repeatedly
// inside date.js itself (rngMode, thisWeek) and imported elsewhere to anchor a trailing window
// to the correct calendar-day boundary.
import { describe, it, expect } from 'vitest';
import { sodOf, eodOf, nDays } from '../utils/date.js';

describe('sodOf', () => {
  it('zeroes the time to local midnight without changing the calendar date', () => {
    const d = new Date(2026, 7, 15, 14, 37, 22, 500);
    const r = sodOf(d);
    expect(r.getFullYear()).toBe(2026);
    expect(r.getMonth()).toBe(7);
    expect(r.getDate()).toBe(15);
    expect(r.getHours()).toBe(0);
    expect(r.getMinutes()).toBe(0);
    expect(r.getSeconds()).toBe(0);
    expect(r.getMilliseconds()).toBe(0);
  });

  it('does not mutate the input Date', () => {
    const d = new Date(2026, 7, 15, 14, 0);
    const before = d.getTime();
    sodOf(d);
    expect(d.getTime()).toBe(before);
  });
});

describe('eodOf', () => {
  it('sets the time to the last millisecond of the local calendar day', () => {
    const d = new Date(2026, 7, 15, 9, 0);
    const r = eodOf(d);
    expect(r.getDate()).toBe(15);
    expect(r.getHours()).toBe(23);
    expect(r.getMinutes()).toBe(59);
    expect(r.getSeconds()).toBe(59);
    expect(r.getMilliseconds()).toBe(999);
  });

  it('does not mutate the input Date', () => {
    const d = new Date(2026, 7, 15, 9, 0);
    const before = d.getTime();
    eodOf(d);
    expect(d.getTime()).toBe(before);
  });
});

describe('nDays', () => {
  it('counts a single day as 1', () => {
    const d = new Date(2026, 7, 15);
    expect(nDays(d, d)).toBe(1);
  });

  it('counts a plain 7-calendar-day span (midnight to midnight) as 7, not 8', () => {
    const s = new Date(2026, 7, 9), e = new Date(2026, 7, 15);
    expect(nDays(s, e)).toBe(7);
  });

  // REGRESSION (owner report, 2026-12-15): the topbar DatePicker's "This Week (Nd)" chip read
  // "(8d)" for a real 7-day week. Root cause: every DATE_PRESETS entry (shell.js) builds its
  // range as sodOf(start)/eodOf(end) -- eodOf's +999ms residue made a genuine 7-day span's
  // ms-diff land at 6.999999988... days, which Math.round rounds UP to 7, then +1 = 8. This
  // reproduces that exact shape directly (not just the clean-midnight case above) to pin the fix.
  it('counts a 7-calendar-day span built from sodOf(start)/eodOf(end) as 7, not 8 (the DATE_PRESETS shape)', () => {
    const s = sodOf(new Date(2026, 11, 9));          // Dec 9, 00:00:00.000
    const e = eodOf(new Date(2026, 11, 9 + 6));       // Dec 15, 23:59:59.999 -- a real 7-day week
    expect(nDays(s, e)).toBe(7);
  });

  it('counts a 14-day span (two weeks) correctly from the sodOf/eodOf shape too', () => {
    const s = sodOf(new Date(2026, 7, 1));
    const e = eodOf(new Date(2026, 7, 14));
    expect(nDays(s, e)).toBe(14);
  });
});
