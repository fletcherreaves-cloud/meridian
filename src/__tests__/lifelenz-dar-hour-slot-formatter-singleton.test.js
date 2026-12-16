// @ts-nocheck
// Regression guard for the Performance Trends tab crash (v6.146 -> fixed here): the LifeLenz DAR
// converter built a fresh Intl.DateTimeFormat for EVERY hourly row (~19.5k rows per call, ~40k per
// panel open). The formatter must be constructed once, and the slot output must not change.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { lifelenzDarToDailyActivityShape } from '../lib/supabase.js';

const row = (iso) => ({ loc: '0003708', dt: '2026-11-16', startTime: iso, netSales: 10, transactions: 1 });

describe('lifelenzDarToDailyActivityShape hour_slot', () => {
  afterEach(() => vi.restoreAllMocks());

  it('maps Central wall-clock hours to hour_slot incl. the 4am business-day cutover (CST, winter)', () => {
    // 2026-11-16 is CST (UTC-6). 11:00Z = 05:00 local -> slot 06:00; 10:00Z = 04:00 -> 05:00;
    // 09:00Z = 03:00 local -> 3+1+24 = 28 (belongs to the previous business day); 06:00Z = midnight -> 25.
    const out = lifelenzDarToDailyActivityShape([
      row('2026-11-16T11:00:00Z'), row('2026-11-16T10:00:00Z'),
      row('2026-11-16T09:00:00Z'), row('2026-11-16T06:00:00Z'),
    ]).map(r => r.hour_slot);
    expect(out).toEqual(['06:00', '05:00', '28:00', '25:00']);
  });

  it('is DST-aware (CDT, summer: UTC-5)', () => {
    // 2026-07-15 11:00Z = 06:00 CDT -> slot 07:00 (a fixed -6 offset would give 06:00).
    const out = lifelenzDarToDailyActivityShape([row('2026-07-15T11:00:00Z')]);
    expect(out[0].hour_slot).toBe('07:00');
  });

  it('constructs the Intl.DateTimeFormat at most once across thousands of rows', () => {
    const Real = Intl.DateTimeFormat;
    const ctor = vi.fn(function (...a) { return new Real(...a); });
    ctor.supportedLocalesOf = Real.supportedLocalesOf;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(ctor);
    const rows = Array.from({ length: 5000 }, (_, i) => row(new Date(Date.UTC(2026, 10, 16, i % 24)).toISOString()));
    const out = lifelenzDarToDailyActivityShape(rows);
    expect(out).toHaveLength(5000);
    expect(ctor.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('keeps hourCycle pinned h23 (midnight renders 00, never 24)', () => {
    const out = lifelenzDarToDailyActivityShape([row('2026-11-16T06:00:00Z')]); // local midnight
    expect(out[0].hour_slot).toBe('25:00');
  });
});
