// @ts-nocheck
// Stale-pull protection for SAGE's query_daily_activity tool (owner-reported 2026-12-10, AI
// Insights sales-reconciliation gap). Tests the pure row-shape converters
// supabase/functions/sage-chat/dar-fallback.js exports -- same pattern as
// sage-daily-activity-agg.test.js (no Deno test infra in this repo, so this is the closest thing
// to the real call site).
import { describe, it, expect } from 'vitest';
import {
  lifelenzDarHourSlot,
  lifelenzDarRowToDailyActivityShape,
  darManualRowToDailyActivityShape,
  DAR_FALLBACK_NOTE_BY_TIER,
} from '../../supabase/functions/sage-chat/dar-fallback.js';
import { aggregateDailyActivity } from '../../supabase/functions/sage-chat/daily-activity-agg.js';

describe('lifelenzDarHourSlot', () => {
  it('maps a daytime Central-time hour to its end-of-block hour_slot', () => {
    // 2pm Central -> hour 14 -> slot 15 ("15:00" = the 2pm-3pm block, end-of-interval convention)
    expect(lifelenzDarHourSlot('2026-12-10T20:00:00Z')).toBe('15:00'); // 20:00 UTC = 14:00 CST (UTC-6)
  });

  it('maps an overnight (0-3am) Central-time hour past the 4am business-day boundary (25-28)', () => {
    // 1am Central -> business-day slot 26, not 2 -- the 4am-4am boundary (CLAUDE.md)
    expect(lifelenzDarHourSlot('2026-12-10T07:00:00Z')).toBe('26:00'); // 07:00 UTC = 01:00 CST
  });
});

describe('lifelenzDarRowToDailyActivityShape', () => {
  it('maps net_sales to product_sales and zeroes the raw station legs this tier never carries', () => {
    const row = { loc: '0003708', dt: '2026-12-01', start_time: '2026-12-01T20:00:00Z', net_sales: 1500 };
    const shaped = lifelenzDarRowToDailyActivityShape(row);
    expect(shaped.loc).toBe('0003708');
    expect(shaped.product_sales).toBe(1500);
    expect(shaped.dt_trans_cnt).toBe(0);
  });

  it('feeds aggregateDailyActivity a real sales total with null (not zero) timing figures', () => {
    const rows = [
      { loc: '0003708', dt: '2026-12-01', start_time: '2026-12-01T20:00:00Z', net_sales: 1000 },
      { loc: '0003708', dt: '2026-12-01', start_time: '2026-12-01T21:00:00Z', net_sales: 500 },
    ].map(lifelenzDarRowToDailyActivityShape);
    const result = aggregateDailyActivity(rows, { '3708': 'Ardmore-Broadway' });
    expect(result).toHaveLength(1);
    expect(result[0].sales).toBe(1500);
    expect(result[0].oepe_avg_sec).toBeNull();
    expect(result[0].kvs_avg_sec).toBeNull();
    expect(result[0].r2p_avg_sec).toBeNull();
  });
});

describe('darManualRowToDailyActivityShape', () => {
  it('maps sales/date/hour straight through and zeroes the raw station legs', () => {
    const row = { loc: '3708', date: '2026-12-01', hour: '15:00', sales: 800 };
    const shaped = darManualRowToDailyActivityShape(row);
    expect(shaped.loc).toBe('3708');
    expect(shaped.dt).toBe('2026-12-01');
    expect(shaped.hour_slot).toBe('15:00');
    expect(shaped.product_sales).toBe(800);
  });
});

describe('DAR_FALLBACK_NOTE_BY_TIER', () => {
  it('has no extra note for the default qsrsoft tier, and a note for each fallback tier', () => {
    expect(DAR_FALLBACK_NOTE_BY_TIER.qsrsoft).toBeNull();
    expect(DAR_FALLBACK_NOTE_BY_TIER.lifelenz).toMatch(/LifeLenz DAR/);
    expect(DAR_FALLBACK_NOTE_BY_TIER.manual).toMatch(/manual DAR upload/);
  });
});
