// @ts-nocheck
// Tests of lifelenz-dar-pull.mjs's pure row-shaping + window-boundary helpers.
//
// darIntervalToRow's fixture below is the REAL `dar[]` element shape confirmed live (GitHub
// Actions run 44181293382, store 0003708, 2026-11-17) — see
// memory/finding-lifelenz-dar-schema-2026-11-17.md for the full discovery writeup and
// supabase/schema-lifelenz-dar.sql's header for why every FieldValue.value is parsed as
// numeric (the wire shape is a bare String for every fieldCode, including the two that are
// logically integer counts).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  darIntervalToRow,
  locFromName,
  mostRecentlyCompletedHour,
  businessDateChicago,
  FIELD_CODES,
  shouldSkipRun,
  computeWindow,
} from '../../scripts/lifelenz-dar-pull.mjs';

describe('lifelenz-dar-pull: businessDateChicago', () => {
  it('keeps the same calendar date for an hour at/after 4am Central (CST, winter)', () => {
    // 10:00Z = 4:00am CST (UTC-6) — the first hour of the 2026-11-15 business day, matching
    // the live-measured window boundary in memory/finding-lifelenz-dar-schema-2026-11-17.md.
    expect(businessDateChicago('2026-11-15T10:00:00Z')).toBe('2026-11-15');
  });
  it('rolls back to the PRIOR calendar date for an hour before 4am Central', () => {
    // 09:00Z = 3:00am CST — still the tail of the 2026-11-15 business day, not 2026-11-16.
    expect(businessDateChicago('2026-11-16T09:00:00Z')).toBe('2026-11-15');
  });
  it('handles the CDT (summer, UTC-5) offset correctly, not just CST', () => {
    // 09:00Z = 4:00am CDT -- same 4am-local cutover, different UTC offset.
    expect(businessDateChicago('2026-07-15T09:00:00Z')).toBe('2026-07-15');
    expect(businessDateChicago('2026-07-15T08:00:00Z')).toBe('2026-07-14');
  });
});

describe('lifelenz-dar-pull: locFromName', () => {
  it('extracts and zero-pads a store number from a schedule name', () => {
    expect(locFromName('0003708 - Ardmore')).toBe('0003708');
    expect(locFromName('3708 - Ardmore')).toBe('0003708');
  });
  it('returns null when no store number is present', () => {
    expect(locFromName('MCDOK/Emerald Arches')).toBeNull();
  });
});

describe('lifelenz-dar-pull: mostRecentlyCompletedHour', () => {
  it('floors to the current hour, then steps back one more hour', () => {
    const now = new Date('2026-11-17T21:47:12Z');
    const r = mostRecentlyCompletedHour(now);
    expect(r.toISOString()).toBe('2026-11-17T20:00:00.000Z');
  });
  it('rolls over a UTC day boundary correctly', () => {
    const now = new Date('2026-11-17T00:12:00Z');
    const r = mostRecentlyCompletedHour(now);
    expect(r.toISOString()).toBe('2026-11-16T23:00:00.000Z');
  });
});

// Regression coverage for the 2026-12-11 stale-data finding: this cron's actual GitHub-scheduled
// cadence runs every 6-12+ hours despite its `5 * * * *` hourly schedule (measured live over two
// weeks of run history), and a fixed LOOKBACK_HOURS window left a permanent hole for any gap
// wider than it -- the exact cause of a "no data for today" Live Ops banner. computeWindow must
// always widen back to the last row this table actually has, never narrower than lookbackHours,
// never wider than maxLookbackHours.
describe('lifelenz-dar-pull: computeWindow (self-heal widening)', () => {
  const windowEnd = new Date('2026-12-11T04:00:00Z');

  it('uses the plain lookback floor when the table is already fresh (gap <= lookbackHours)', () => {
    const latestStartTime = new Date('2026-12-11T01:00:00Z').toISOString(); // 3h gap
    const r = computeWindow(windowEnd, latestStartTime, { lookbackHours: 6, maxLookbackHours: 168 });
    expect(r.windowStart.toISOString()).toBe('2026-12-10T22:00:00.000Z'); // windowEnd - 6h
    expect(r.windowEnd).toBe(windowEnd);
  });

  it('widens past the floor to cover a real gap larger than lookbackHours (the actual bug)', () => {
    // 18.4h gap, matching the live-measured run that produced the stale banner.
    const latestStartTime = new Date('2026-12-10T09:36:00Z').toISOString();
    const r = computeWindow(windowEnd, latestStartTime, { lookbackHours: 6, maxLookbackHours: 168 });
    expect(r.windowStart.toISOString()).toBe('2026-12-10T09:36:00.000Z'); // exactly the last row, not 6h
  });

  it('never widens past maxLookbackHours, even with a very stale or missing latestStartTime', () => {
    const r = computeWindow(windowEnd, null, { lookbackHours: 6, maxLookbackHours: 168 });
    expect(r.windowStart.toISOString()).toBe('2026-12-10T22:00:00.000Z'); // falls back to the floor
    const ancient = new Date('2026-01-01T00:00:00Z').toISOString();
    const r2 = computeWindow(windowEnd, ancient, { lookbackHours: 6, maxLookbackHours: 168 });
    expect(r2.windowStart.toISOString()).toBe('2026-12-04T04:00:00.000Z'); // windowEnd - 168h, not Jan 1
  });
});

describe('lifelenz-dar-pull: darIntervalToRow', () => {
  // Real response fixture, run 44181293382 (store 0003708, the business day's first hour).
  const REAL_INTERVAL = {
    missingActuals: false,
    startTime: '2026-11-16T04:00:00Z',
    data: [
      { fieldCode: 'net_sales', value: '1247.33' },
      { fieldCode: 'transactions', value: '103' },
      { fieldCode: 'total_transactions_variation', value: '-2' },
      { fieldCode: 'drive_through_transactions_variation', value: '1' },
      { fieldCode: 'window_transactions_variation', value: '-3' },
      { fieldCode: 'sandwiches', value: '211' },
      { fieldCode: 'sandwich_count_variation', value: '4' },
      { fieldCode: 'avg_dt_service_time', value: '168' },
      { fieldCode: 'avg_fc_service_time', value: '205' },
      { fieldCode: 'avg_mfy_service_time', value: '70' },
      { fieldCode: 'actual_punch_hours', value: '3.6166666666666667' },
      { fieldCode: 'total_hours_diff', value: '-1.3833333333333333' },
      { fieldCode: 'total_hours_ideal_variation', value: '0.3666666666666667' },
      { fieldCode: 'transactions_per_punch_hour', value: '2.488479262672811' },
      { fieldCode: 'sales_per_punch_hour', value: '29.52165898617512' },
      { fieldCode: 'labour_percentage_of_sales', value: '45.5027941681496' },
    ],
  };

  it('promotes every real fieldCode into its own numeric column, plus a derived dt', () => {
    const row = darIntervalToRow('0003708', REAL_INTERVAL);
    expect(row.loc).toBe('0003708');
    expect(row.start_time).toBe('2026-11-16T04:00:00Z');
    // 04:00Z - 6h (CST) = 2026-11-15T22:00 local -> same-day, hour 22 >= 4.
    expect(row.dt).toBe('2026-11-15');
    expect(row.missing_actuals).toBe(false);
    expect(row.net_sales).toBe(1247.33);
    expect(row.transactions).toBe(103);
    expect(row.labour_percentage_of_sales).toBeCloseTo(45.5027941681496, 10);
    // Every declared field code must have produced a column — this is what would catch a
    // silently-dropped fieldCode if FIELD_CODES and the row-shaping loop ever drifted apart.
    for (const code of FIELD_CODES) {
      expect(row).toHaveProperty(code);
      expect(row[code]).not.toBeNull();
    }
  });

  it('handles an hour with no real data yet (missingActuals=true, all-zero FieldValues)', () => {
    const interval = {
      missingActuals: true,
      startTime: '2026-11-16T05:00:00Z',
      data: FIELD_CODES.map(code => ({ fieldCode: code, value: '0' })),
    };
    const row = darIntervalToRow('0003708', interval);
    expect(row.missing_actuals).toBe(true);
    expect(row.net_sales).toBe(0);
    expect(row.transactions).toBe(0);
  });

  it('is null, not NaN or a crash, for a fieldCode missing from the response entirely', () => {
    const row = darIntervalToRow('0003708', { missingActuals: false, startTime: '2026-11-16T06:00:00Z', data: [] });
    for (const code of FIELD_CODES) expect(row[code]).toBeNull();
  });
});

// Owner-controlled pause/cadence gate (2026-12-02; Settings → 🔄 Data Pulls panel) -- the Phase-1
// proof-of-concept wiring of scripts/lib/pull-schedule-config.mjs's isDueToRun() into a real
// production pull. shouldSkipRun() is exported specifically so this is testable without mocking
// the rest of the pull pipeline (auth, fetchDarData, upsertRows, ...).
describe('lifelenz-dar-pull: shouldSkipRun (pause/cadence gate)', () => {
  const envNoOverride = {};
  const supabaseStub = (rows) => ({ from: () => ({ select: () => Promise.resolve({ data: rows, error: null }) }) });

  it('an explicit manual backfill window always runs, bypassing the gate entirely', async () => {
    const supabase = supabaseStub([{ key: 'lifelenz-dar-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'paused' }]);
    const r = await shouldSkipRun(supabase, null, { LIFELENZ_DAR_START: '2026-11-01T00:00:00Z', LIFELENZ_DAR_END: '2026-11-02T00:00:00Z' });
    expect(r.skip).toBe(false);
    expect(r.reason).toBe('manual-backfill-window');
  });

  it('no config row at all -> uses the default 60-min cadence, due when stale enough', async () => {
    const supabase = supabaseStub([]);
    const staleRecently = new Date(Date.now() - 5 * 60000).toISOString(); // 5 min ago
    const r1 = await shouldSkipRun(supabase, staleRecently, envNoOverride);
    expect(r1.skip).toBe(true); // not due yet

    const staleEnough = new Date(Date.now() - 65 * 60000).toISOString(); // 65 min ago
    const r2 = await shouldSkipRun(supabase, staleEnough, envNoOverride);
    expect(r2.skip).toBe(false);
  });

  it('paused in the DB -> always skips, surfaces the pausedReason', async () => {
    const supabase = supabaseStub([{ key: 'lifelenz-dar-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'owner paused for testing' }]);
    const r = await shouldSkipRun(supabase, null, envNoOverride);
    expect(r.skip).toBe(true);
    expect(r.reason).toBe('paused');
    expect(r.pausedReason).toBe('owner paused for testing');
  });

  it('a DB cadence override changes when it is due', async () => {
    const supabase = supabaseStub([{ key: 'lifelenz-dar-pull.yml', cadence_minutes: 15, paused: false, paused_reason: null }]);
    const r = await shouldSkipRun(supabase, new Date(Date.now() - 20 * 60000).toISOString(), envNoOverride);
    expect(r.skip).toBe(false); // 20 min elapsed >= 15-min override cadence
  });

  it('never run before (null latestStartTime, no override) -> always runs', async () => {
    const supabase = supabaseStub([]);
    const r = await shouldSkipRun(supabase, null, envNoOverride);
    expect(r.skip).toBe(false);
    expect(r.reason).toBe('never-run');
  });
});
