// @ts-nocheck
// loadQsrOnHand (src/lib/supabase.js) — owner-flagged "long serial pagination tail"
// (2026-12-09, same live trace as dispatch-qsr-act-summary-delta-empty-2026-12-09.test.js's
// finding). Measured cause for THIS table specifically: two At-A-Glance tiles
// (CountFobPulseTile/EOMScoreboardTile, src/views/at-a-glance.js) each call loadQsrOnHand on
// every home-screen mount with no cache at all, and the loader itself was still on fetchAll's
// strictly-sequential one-page-then-wait loop — the exact shape audit_rows/qsr_fob were
// already moved off of (their own 2026-08-07/2026-08-11 comments), but qsr_onhand never got
// the same treatment. Fixed with the same two-part pattern already proven on those tables:
// _pagedParallel instead of fetchAll, plus a TTL cache keyed by period (same shape as this
// file's own _varHistCache/_VARHIST_TTL).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
const __calls = []; // records {table, isCount, isPage, eqArgs} for assertions
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fakeConfig[table];
      const state = { isCount: false, isPage: false, eqArgs: [] };
      const chain = {
        select(_cols, opts) { if (opts && opts.head) state.isCount = true; return chain; },
        eq(col, val) { state.eqArgs.push([col, val]); return chain; },
        gte() { return chain; },
        in() { return chain; },
        order() { return chain; },
        range(from, to) { state.isPage = true; __calls.push({ table, isCount: false, isPage: true, from, to, eqArgs: [...state.eqArgs] }); return chain; },
        then(resolve) {
          if (state.isCount) {
            __calls.push({ table, isCount: true, isPage: false, eqArgs: [...state.eqArgs] });
            return resolve(cfg ? cfg.count() : { count: 0, error: null });
          }
          if (state.isPage) return resolve(cfg ? cfg.page() : { data: [], error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  }),
}));

let loadQsrOnHand;

function onHandRow(loc = '0003708', period = '2026-12') {
  return { loc, period, wrin: '111', descr: 'Beef Patty', cls: 'food', cases: 1, packs: 0, loose: 0, total_units: 100, unit_price: 1.5, on_hand_amt: 150, active: true, recipe_item: true, last_counted: null, last_submitted: null, updated_at: '2026-12-08T00:00:00.000Z' };
}

beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  __calls.length = 0;
  // Same ambient-env-var trap as dispatch-218/dispatch-qsr-act-summary-delta-empty: stub so
  // the module-level `supabase` guard behaves the same locally as it will in CI.
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  ({ loadQsrOnHand } = await import('../lib/supabase.js'));
});

afterEach(() => { vi.unstubAllEnvs(); });

describe('loadQsrOnHand — parallel pagination + TTL cache (2026-12-09 fix)', () => {
  it('pages via the parallel helper (a head-count query, then range pages), not fetchAll', async () => {
    __fakeConfig['qsr_onhand'] = {
      count: () => ({ count: 1, error: null }),
      page: () => ({ data: [onHandRow()], error: null }),
    };

    const rows = await loadQsrOnHand({ period: '2026-12' });

    expect(rows.length).toBe(1);
    expect(rows[0].loc).toBe('3708'); // unpadded, unchanged mapping
    const countCalls = __calls.filter(c => c.isCount);
    const pageCalls = __calls.filter(c => c.isPage);
    expect(countCalls.length).toBe(1); // _pagedParallel's signature head-count query
    expect(pageCalls.length).toBeGreaterThan(0);
  });

  it('filters by period via the real query (eq), not just client-side', async () => {
    __fakeConfig['qsr_onhand'] = {
      count: () => ({ count: 1, error: null }),
      page: () => ({ data: [onHandRow('0003708', '2026-11')], error: null }),
    };

    await loadQsrOnHand({ period: '2026-11' });

    const anyEq = __calls.some(c => c.eqArgs.some(([col, val]) => col === 'period' && val === '2026-11'));
    expect(anyEq).toBe(true);
  });

  it('caches by period — a second call within the TTL makes no further network calls', async () => {
    __fakeConfig['qsr_onhand'] = {
      count: () => ({ count: 1, error: null }),
      page: () => ({ data: [onHandRow('0003708', '2026-12')], error: null }),
    };

    const first = await loadQsrOnHand({ period: '2026-12' });
    const callsAfterFirst = __calls.length;
    const second = await loadQsrOnHand({ period: '2026-12' });

    expect(second).toEqual(first);
    expect(__calls.length).toBe(callsAfterFirst); // no new calls on the cached second read
  });

  it('a different period is NOT served from another period\'s cache entry', async () => {
    __fakeConfig['qsr_onhand'] = {
      count: () => ({ count: 1, error: null }),
      page: () => ({ data: [onHandRow('0003708', '2026-12')], error: null }),
    };

    await loadQsrOnHand({ period: '2026-12' });
    const callsAfterFirst = __calls.length;
    await loadQsrOnHand({ period: '2026-11' });

    expect(__calls.length).toBeGreaterThan(callsAfterFirst); // the second period re-fetched
  });
});
