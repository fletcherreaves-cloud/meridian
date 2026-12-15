// @ts-nocheck
// Dispatch 2026-12-01: parseFOBData() read the FOB sheet's own date/month column literally --
// but that column ALWAYS carries the FIRST day of the covered month (confirmed against two of
// the owner's real exports: one labeled "Month", one labeled "Date", both holding 2026-11-01
// for a row that covers all of November), since the FOB sheet is inherently one row per store
// per month, never a genuinely daily shape. Reading that value as-is made fob_rows look
// ~20-30 days stale in every Data Manager freshness check IMMEDIATELY after a prompt upload
// ("today minus the 1st of the month" stays large even on upload day). Fixed by normalizing
// any date found in this sheet to that month's LAST day -- the real as-of date for a row that
// covers the whole month.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { parseFOBData, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromAOA(aoa, sheetName) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return wb;
}

describe('parseFOBData — normalizes the FOB sheet\'s period-start date to month-end', () => {
  // All three "completed month" cases below mock `now` to well after the covered month closes
  // (2027-02-01) — a completed month's end-of-month date is always <= today by construction, so
  // this just keeps the test deterministic across whenever it actually runs; it does NOT exercise
  // the new future-date ceiling (that has its own dedicated test below, with `now` INSIDE the
  // covered month).
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 1, 1, 12, 0, 0)); });
  afterEach(() => { vi.useRealTimers(); });

  it('a "Date" column holding the 1st of the month resolves to that month\'s last day', () => {
    const wb = wbFromAOA([
      ['Loc', 'Date', 'Prod Net Sales', 'Base Food %', 'FOB %'],
      ['3708', new Date(2026, 10, 1), 335882.86, 0.2282, 0.0368],
    ], 'FOB');
    const rows = parseFOBData(wb);
    expect(rows).toHaveLength(1);
    expect(rows[0].date.getFullYear()).toBe(2026);
    expect(rows[0].date.getMonth()).toBe(10); // November (0-indexed)
    expect(rows[0].date.getDate()).toBe(30); // last day of November
    expect(rows[0].sales).toBe(335882.86);
  });

  it('a "Month" column holding the 1st of the month resolves the same way (Operations Report FOB sheet shape)', () => {
    const wb = wbFromAOA([
      ['Loc', 'Month', 'Prod Net Sales', 'Base Food %', 'FOB %'],
      ['3708', new Date(2026, 1, 1), 100000, 0.2, 0.03], // February (leap-year-adjacent, 28 days in 2026)
    ], 'FOB');
    const rows = parseFOBData(wb);
    expect(rows[0].date.getMonth()).toBe(1); // February
    expect(rows[0].date.getDate()).toBe(28); // 2026 is not a leap year
  });

  it('handles December correctly (year rollover)', () => {
    const wb = wbFromAOA([
      ['Loc', 'Date', 'Prod Net Sales', 'Base Food %', 'FOB %'],
      ['3708', new Date(2026, 11, 1), 100000, 0.2, 0.03],
    ], 'FOB');
    const rows = parseFOBData(wb);
    expect(rows[0].date.getFullYear()).toBe(2026);
    expect(rows[0].date.getMonth()).toBe(11); // December
    expect(rows[0].date.getDate()).toBe(31);
  });

  // 2026-12-15 (dispatch, production data check): confirmed live, 27 fob_rows rows landed dated
  // 2026-12-31 — 27 days in the FUTURE relative to their 2026-12-04 upload — because the Month
  // column named December itself (the still-in-progress month at upload time), not a completed
  // prior month. The unconditional end-of-month projection above has no ceiling, so it happily
  // produced a date nobody could have real data for yet. Fixed with a ceiling at `now`.
  it('an in-progress (not-yet-closed) month clamps to today, never projecting into the future', () => {
    vi.setSystemTime(new Date(2026, 11, 4, 17, 33, 0)); // 2026-12-04, matching the live incident
    const wb = wbFromAOA([
      ['Loc', 'Month', 'Prod Net Sales', 'Base Food %', 'FOB %'],
      ['3708', new Date(2026, 11, 1), 200000, 0.2, 0.03], // December — not over yet as of "now"
    ], 'FOB');
    const rows = parseFOBData(wb);
    expect(rows[0].date.getFullYear()).toBe(2026);
    expect(rows[0].date.getMonth()).toBe(11); // December
    expect(rows[0].date.getDate()).toBe(4); // clamped to today, NOT 31 (month-end hasn't happened)
    expect(rows[0].date.getTime()).toBeLessThanOrEqual(new Date(2026, 11, 4, 23, 59, 59).getTime());
  });

  it('a month that closes exactly today is NOT clamped (true month-end, not a future date)', () => {
    vi.setSystemTime(new Date(2026, 10, 30, 9, 0, 0)); // 2026-11-30, the real last day of November
    const wb = wbFromAOA([
      ['Loc', 'Month', 'Prod Net Sales', 'Base Food %', 'FOB %'],
      ['3708', new Date(2026, 10, 1), 200000, 0.2, 0.03],
    ], 'FOB');
    const rows = parseFOBData(wb);
    expect(rows[0].date.getMonth()).toBe(10); // November
    expect(rows[0].date.getDate()).toBe(30); // real month-end, same as "today" — unaffected by the clamp
  });
});
