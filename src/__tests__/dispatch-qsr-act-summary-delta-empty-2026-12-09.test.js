// @ts-nocheck
// loadQsrActSummary (src/lib/supabase.js) — owner-measured live startup trace (2026-12-09,
// "Very slow load" site-health report) caught this treating an EMPTY delta sync as "rollup
// table unavailable" and falling all the way back to the ~40-request hourly-pagination path.
//
// App.js's own watermark delta-sync (`_stQsrsoftActSummary`) persists a `since` value in
// localStorage after the very first load and passes it on every subsequent call — so "the delta
// came back empty because nothing has refreshed since last sync" is the COMMON case, not an
// edge case, and the caller already handles an empty delta correctly (`if (qsrActSince &&
// !qsrActDeltaRows.length) return;`). The bug was inside loadQsrActSummary itself: the probe
// query (which ignores `since`) can correctly confirm the rollup table has real data for the
// window, while the delta-filtered page query legitimately returns zero NEW rows — and the old
// code could not tell that apart from "the table is actually empty/unreachable," triggering the
// expensive fallback on every normal, nothing-changed delta tick.
//
// Verified live in the owner's own startup trace waterfall: dozens of `qsr_daily_activity`
// (hourly, no _rollup suffix) requests firing back-to-back for several seconds, immediately
// after a single successful `qsr_daily_activity_rollup` probe — exactly this code path.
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
        order() { return chain; },
        limit() { state.isProbe = true; return chain; },
        range() { state.isPage = true; return chain; },
        gt(col) { if (col === 'refreshed_at') state.hasSince = true; return chain; },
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
  // See dispatch-218-fetchall-retry.test.js's identical note: this sandbox carries ambient real
  // Supabase env vars, which would mask the module-level `supabase` null-guard short-circuit
  // under CI (no ambient env on the Test step — only the separate Build step gets them) —
  // without this stub every assertion here trivially passes locally and fails in CI exactly as
  // measured, 2026-12-09.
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

function fullRollupRow(loc = '0003708') {
  return {
    loc, dt: '2026-12-08', product_sales: 1000, transactions: 100, healthy_count: 90,
    unhealthy_count: 10, dt_untilserve: 0, dt_untilstore: 0, dt_trans_cnt: 0, dt_carsheld: 0,
    dt_heldtime: 0, fc_untilserve: 0, fc_untilclosedrawer: 0, fc_trans_cnt: 0,
    mfy1_untilserve: 0, mfy1_trans_cnt: 0, mfy2_untilserve: 0, mfy2_trans_cnt: 0,
    proj_total_transactions: 0, proj_sales_dollars: 0, ly_product_sales: 0, ly_transactions: 0,
    actual_punched_hours: 0, total_needed_hours: 0, total_scheduled_hours: 0,
    refreshed_at: '2026-12-08T00:00:00.000Z',
  };
}

describe('loadQsrActSummary — delta sync against the rollup table', () => {
  it('an empty delta (since set, nothing new) returns [] WITHOUT falling back to hourly pagination', async () => {
    __fakeConfig['qsr_daily_activity_rollup'] = {
      probe: () => ({ data: [{ loc: '0003708' }], error: null }),   // table clearly has data
      page: hasSince => (hasSince ? { data: [], error: null } : { data: [fullRollupRow()], error: null }),
    };
    // Deliberately NOT configuring 'qsr_daily_activity' (the hourly fallback table) — if the
    // bug regresses and the code falls through to it, the mock's default branch for an
    // unconfigured table still resolves cleanly, so assert via the warning text instead of a hang.

    const rows = await loadQsrActSummary(60, { since: '2026-12-08T00:00:00.000Z' });

    expect(rows).toEqual([]);
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('rollup table unavailable'));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('0 new rows since last sync'));
  });

  it('a genuinely empty NON-delta window (no since) still falls back to hourly pagination', async () => {
    __fakeConfig['qsr_daily_activity_rollup'] = {
      probe: () => ({ data: [{ loc: '0003708' }], error: null }),
      page: () => ({ data: [], error: null }),
    };
    __fakeConfig['qsr_daily_activity'] = {
      count: () => ({ count: 0, error: null }),
      page: () => ({ data: [], error: null }),
    };

    const rows = await loadQsrActSummary(60, {});

    expect(rows).toEqual([]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('rollup table unavailable'), expect.anything(),
    );
  });

  it('a non-empty delta still returns real rows via the rollup table (unchanged path)', async () => {
    __fakeConfig['qsr_daily_activity_rollup'] = {
      probe: () => ({ data: [{ loc: '0003708' }], error: null }),
      page: hasSince => (hasSince ? { data: [fullRollupRow()], error: null } : { data: [], error: null }),
    };

    const rows = await loadQsrActSummary(60, { since: '2026-12-08T00:00:00.000Z' });

    expect(rows.length).toBe(1);
    expect(rows[0].loc).toBe('3708');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
