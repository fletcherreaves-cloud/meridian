// @ts-nocheck
// loadQsrActSummary (src/lib/supabase.js) — owner-reported live 2026-12-14: Net Sales, Guest
// Count, Store Leaderboard, and District Pulse "Sales vs LY" were all reading $0/blank for
// every day since the 2026-11-17 QSRSoft DAR compliance pause, even though the owner has been
// manually uploading real DAR data into `dar_rows` (Data Manager's own manual DAR Excel upload)
// every single day since.
//
// Root cause: loadQsrActSummary was the ONE qsr_daily_activity reader in this file never wired
// through withDarAutoFallback's 3-tier chain (loadDailyActivity/loadDaypartActivity/
// loadOepeHourlyActivity/loadDailyActivityRange/loadDailyActivityRangeForStore/App.js's
// refreshDar all were). Both legs of its own two-tier chain (rollup table, then hourly
// pagination) read ONLY qsr_daily_activity/qsr_daily_activity_rollup — both frozen at
// 2026-11-17 — with zero fallback, so ds.qsrActSummaryRows (the FIRST tier metric-source.js's
// own gc/sales chains check) was structurally empty district-wide for the whole pause, no
// matter how much real data sat in dar_rows.
//
// This file tests the fix: when BOTH of loadQsrActSummary's own tiers come back empty for the
// window, it now falls through to withDarAutoFallback (tier 2 LifeLenz DAR, tier 3 dar_rows
// manual), and the aggregation correctly reads the fallback tiers' `trans_scrubbed` field for
// guest count (those tiers never set plain `transactions`, only the scrubbed pair — see
// darRowsToDailyActivityShape's/lifelenzDarToDailyActivityShape's own header comments).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fakeConfig[table];
      const state = { isProbe: false, isPage: false, hasSince: false, isCount: false };
      const chain = {
        select(_cols, opts) { if (opts && opts.head) state.isCount = true; return chain; },
        gte() { return chain; },
        lte() { return chain; },
        in() { return chain; },
        eq() { return chain; },
        order() { return chain; },
        limit() { state.isProbe = true; return chain; },
        range() { state.isPage = true; return chain; },
        gt(col) { if (col === 'refreshed_at' || col === 'updated_at') state.hasSince = true; return chain; },
        then(resolve) {
          if (!cfg) return resolve({ data: [], error: null, count: 0 });
          if (state.isCount) return resolve(cfg.count ? cfg.count() : { count: 0, error: null });
          if (state.isProbe) return resolve(cfg.probe());
          if (state.isPage) return resolve(cfg.page(state.hasSince));
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  }),
}));

let loadQsrActSummary;
let warnSpy, logSpy;

beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ loadQsrActSummary } = await import('../lib/supabase.js'));
});

afterEach(() => {
  warnSpy.mockRestore();
  logSpy.mockRestore();
  vi.unstubAllEnvs();
});

// Both of loadQsrActSummary's own tiers (rollup table, hourly pagination) empty — the shape of
// every day since the 2026-11-17 pause, with no fallback wired at all before this fix.
function configureBothAutoTiersEmpty() {
  __fakeConfig['qsr_daily_activity_rollup'] = {
    probe: () => ({ data: [], error: null }),
    page: () => ({ data: [], error: null }),
  };
  __fakeConfig['qsr_daily_activity'] = {
    count: () => ({ count: 0, error: null }),
    page: () => ({ data: [], error: null }),
  };
}

describe('loadQsrActSummary — dar_rows manual-upload fallback (2026-12-14)', () => {
  it('both auto tiers (rollup + hourly) empty, LifeLenz DAR also empty -> falls through to dar_rows manual rows', async () => {
    configureBothAutoTiersEmpty();
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [
          { loc: '3708', date: '2026-12-10', hour: '12:00', sales: 500, gc: 40 },
          { loc: '3708', date: '2026-12-10', hour: '13:00', sales: 300, gc: 25 },
        ],
        error: null,
      }),
    };

    const rows = await loadQsrActSummary(35, {});

    expect(rows.length).toBe(1);
    expect(rows[0].loc).toBe('3708');
    // Net sales: both manual rows' `sales` summed — this is the Net Sales tile's own number.
    expect(rows[0].sales).toBeCloseTo(800, 5);
    expect(rows[0].allNetSales).toBeCloseTo(800, 5);
    // Guest count: must come from `gc` (-> trans_scrubbed), NOT read as 0 from a nonexistent
    // plain `transactions` field — this is the exact bug this fix closes.
    expect(rows[0].gc).toBe(65);
    expect(rows[0].txns).toBe(65);
  });

  it('LifeLenz DAR has data -> that tier wins over dar_rows manual (auto-first, same precedence withDarAutoFallback already enforces)', async () => {
    configureBothAutoTiersEmpty();
    __fakeConfig['lifelenz_dar'] = {
      page: () => ({
        data: [{
          loc: '0003708', dt: '2026-12-10', start_time: '2026-12-10T18:00:00Z',
          net_sales: 1200, transactions: 90, actual_punch_hours: 10, labor_dollars: 150,
        }],
        error: null,
      }),
    };
    // Deliberately NOT configuring dar_rows -- if the fix regressed to always hitting tier 3
    // regardless of tier 2, this would hang/throw on an unconfigured table instead of silently
    // passing, since the mock's default branch only kicks in for a config-less table's `then()`.

    const rows = await loadQsrActSummary(35, {});

    expect(rows.length).toBe(1);
    expect(rows[0].sales).toBeCloseTo(1200, 5);
    expect(rows[0].gc).toBe(90);
  });

  it('genuinely nothing in any of the 3 tiers -> returns [] (honest empty, not a crash)', async () => {
    configureBothAutoTiersEmpty();
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = { page: () => ({ data: [], error: null }) };

    const rows = await loadQsrActSummary(35, {});

    expect(rows).toEqual([]);
  });

  it('rollup table has real data -> unaffected, still wins over any fallback (tier 1 precedence unchanged)', async () => {
    __fakeConfig['qsr_daily_activity_rollup'] = {
      probe: () => ({ data: [{ loc: '0003708' }], error: null }),
      page: () => ({
        data: [{
          loc: '0003708', dt: '2026-12-08', product_sales: 1000, transactions: 100,
          healthy_count: 90, unhealthy_count: 10, dt_untilserve: 0, dt_untilstore: 0,
          dt_trans_cnt: 0, dt_carsheld: 0, dt_heldtime: 0, fc_untilserve: 0,
          fc_untilclosedrawer: 0, fc_trans_cnt: 0, mfy1_untilserve: 0, mfy1_trans_cnt: 0,
          mfy2_untilserve: 0, mfy2_trans_cnt: 0, proj_total_transactions: 0,
          proj_sales_dollars: 0, ly_product_sales: 0, ly_transactions: 0,
          actual_punched_hours: 0, total_needed_hours: 0, total_scheduled_hours: 0,
          refreshed_at: '2026-12-08T00:00:00.000Z',
        }],
        error: null,
      }),
    };

    const rows = await loadQsrActSummary(35, {});

    expect(rows.length).toBe(1);
    expect(rows[0].sales).toBe(1000);
    expect(rows[0].gc).toBe(100);
  });
});
