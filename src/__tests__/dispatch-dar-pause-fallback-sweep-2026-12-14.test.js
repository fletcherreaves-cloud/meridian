// @ts-nocheck
// Systematic sweep (dispatch 2026-12-14, memory/finding-dar-pause-fallback-wiring-sweep-2026-12-14.md)
// for src/lib/supabase.js readers of qsr_daily_activity/qsr_daily_activity_rollup that were still
// NOT wired through withDarAutoFallback after the earlier same-day fixes to loadQsrActSummary and
// At-A-Glance's ctrlAuto (see memory/finding-dar-pause-manual-fallback-wiring-gaps-2026-12-14.md).
//
// This file tests two real, confirmed gaps found and fixed in that sweep:
//
// 1. loadDailySales (Smart Targets' trailing sales model fallback fetch, and Yearly Projections'
//    Sales Pace view -- its ONLY source, no mem-first gate) used to `return` as soon as the
//    qsr_daily_activity_rollup probe came back with ANY rows for the window -- which it always
//    does once the window is wide enough to include pre-pause days, i.e. every real caller here.
//    withDarAutoFallback only engages when its tier-1 input is EMPTY, so the old code's early
//    return skipped straight past it for the common case, not a rare one: Yearly Projections' YTD
//    actual and Smart Targets' fallback fetch were both silently missing every day since the
//    2026-11-17 pause, even with real current data sitting in dar_rows the whole time. Fixed to
//    fill ONLY the genuinely-missing tail (from the newest date the rollup covers through today).
//
// 2. loadVisitDAR (the Graded-Visit Predictor's operational-context loader) read ONLY
//    qsr_daily_activity for the visit date, zero fallback -- any graded visit logged after
//    2026-11-17 got a blank "what environment was the store in" picture.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fakeConfig[table];
      const chain = {
        select() { return chain; },
        gte() { return chain; },
        lte() { return chain; },
        in() { return chain; },
        eq() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        single() { return chain; },
        range() { return chain; },
        gt() { return chain; },
        // Every real call site this file exercises either paginates via .range() (fetchAll) or
        // runs a single plain select (loadVisitDAR's qsr_daily_activity/daily_glimpse_daily
        // queries, no .range() at all) -- both just want "the data configured for this table",
        // so one resolution path covers both instead of branching on which chain calls fired.
        then(resolve) {
          return resolve(cfg && cfg.page ? cfg.page() : { data: [], error: null });
        },
      };
      return chain;
    },
  }),
}));

let loadDailySales, loadVisitDAR;
let warnSpy, logSpy;

beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ loadDailySales, loadVisitDAR } = await import('../lib/supabase.js'));
});

afterEach(() => {
  warnSpy.mockRestore();
  logSpy.mockRestore();
  vi.unstubAllEnvs();
});

function isoDaysAgo(n) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

describe('loadDailySales — compliance-pause tail gap-fill (2026-12-14)', () => {
  it('rollup has real pre-pause rows but nothing for the recent tail -> dar_rows manual fills the tail, pre-pause rows untouched', async () => {
    const oldDay = isoDaysAgo(40); // real rollup coverage, well before the pause
    const tailDay = isoDaysAgo(2); // inside the gap -- rollup/hourly both have nothing here
    __fakeConfig['qsr_daily_activity_rollup'] = {
      page: () => ({ data: [{ loc: '0003708', dt: oldDay, product_sales: 1000 }], error: null }),
    };
    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) }; // tail hourly query, empty
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [
          { loc: '3708', date: tailDay, hour: '12:00', sales: 400, gc: 30 },
          { loc: '3708', date: tailDay, hour: '13:00', sales: 100, gc: 10 },
        ],
        error: null,
      }),
    };

    const rows = await loadDailySales(60);

    const oldRow = rows.find(r => r.date.toISOString().slice(0, 10) === oldDay);
    const tailRow = rows.find(r => r.date.toISOString().slice(0, 10) === tailDay);
    expect(oldRow).toBeTruthy();
    expect(oldRow.sales).toBe(1000); // pre-pause rollup row — untouched by the gap-fill
    expect(tailRow).toBeTruthy();
    expect(tailRow.loc).toBe('3708');
    expect(tailRow.sales).toBeCloseTo(500, 5); // the two dar_rows manual rows summed
  });

  it('rollup totally empty for the window -> falls back to hourly qsr_daily_activity, then (that empty too) LifeLenz DAR for the WHOLE window, same as before this fix', async () => {
    const day = isoDaysAgo(5);
    __fakeConfig['qsr_daily_activity_rollup'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['lifelenz_dar'] = {
      page: () => ({
        data: [{ loc: '0003708', dt: day, start_time: day + 'T18:00:00Z', net_sales: 2200, transactions: 150 }],
        error: null,
      }),
    };
    // dar_rows deliberately unconfigured -- if tier 2 (LifeLenz) didn't win, this would need to be
    // read, and the mock's config-less default branch would return [] instead, breaking this case.

    const rows = await loadDailySales(60);

    const row = rows.find(r => r.date.toISOString().slice(0, 10) === day);
    expect(row).toBeTruthy();
    expect(row.loc).toBe('3708');
    expect(row.sales).toBeCloseTo(2200, 5);
  });

  it('rollup already covers through today (no gap) -> no fallback rows invented, nothing double-counted', async () => {
    const today = isoDaysAgo(0);
    __fakeConfig['qsr_daily_activity_rollup'] = {
      page: () => ({ data: [{ loc: '0003708', dt: today, product_sales: 777 }], error: null }),
    };
    // Deliberately unconfigured: qsr_daily_activity / lifelenz_dar / dar_rows -- a regression that
    // always re-queries the tail even with no real gap would hit the config-less default branch
    // and return [], but if it instead double-counted via some other path this assertion on the
    // single row's exact sales total would catch it.

    const rows = await loadDailySales(10);

    expect(rows.length).toBe(1);
    expect(rows[0].sales).toBe(777);
  });
});

describe('loadVisitDAR — Graded-Visit Predictor operational context (2026-12-14)', () => {
  it('visit date inside the DAR pause, qsr_daily_activity empty -> falls back to dar_rows manual hours for that store/day', async () => {
    const visitDate = '2026-12-01';
    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['daily_glimpse_daily'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [
          { loc: '3708', date: visitDate, hour: '11:00', sales: 600, gc: 45, oepe: 180 },
        ],
        error: null,
      }),
    };

    const { hours } = await loadVisitDAR('3708', visitDate);

    expect(hours.length).toBe(1);
    expect(hours[0].product_sales).toBe(600);
    expect(hours[0]._src).toBe('manual');
  });

  it('qsr_daily_activity has real rows for the visit date -> unaffected, fallback never engaged', async () => {
    const visitDate = '2026-09-01'; // well before the pause
    __fakeConfig['qsr_daily_activity'] = {
      page: () => ({ data: [{ hour_slot: '12:00', product_sales: 900, transactions: 60 }], error: null }),
    };
    __fakeConfig['daily_glimpse_daily'] = { page: () => ({ data: [], error: null }) };
    // lifelenz_dar / dar_rows deliberately unconfigured -- tier 1 already has rows, so
    // withDarAutoFallback must return them unchanged without touching tier 2/3 at all.

    const { hours } = await loadVisitDAR('3708', visitDate);

    expect(hours.length).toBe(1);
    expect(hours[0].product_sales).toBe(900);
  });
});
