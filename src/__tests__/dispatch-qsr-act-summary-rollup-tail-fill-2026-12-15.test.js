// @ts-nocheck
// loadQsrActSummary (src/lib/supabase.js) — owner report 2026-12-15, Performance Trends' "Email
// Summary" view: Nov 2026 Sales/GC read -43% across Combined/OK/FL and Dec MTD read "—".
//
// Measured live: qsr_daily_activity_rollup is frozen at 2026-11-17 (compliance pause), so a
// 30-day November had 17 days this year vs 30 last year ($5,048,216 / $8,918,764 = -43.4%, the
// exact figure on screen), while dar_rows held every missing day. The 2026-12-14 fix wired
// withDarAutoFallback only into the HOURLY leg, which is reached only when the rollup probe
// fails. Any window reaching back before 11/17 still returns real rollup rows, so the rollup
// branch returned straight past every fallback.
//
// Fix under test: the rollup branch now fills ONLY the days after the newest rollup date via
// qsr_daily_activity -> withDarAutoFallback (LifeLenz DAR -> dar_rows), without touching days
// the rollup already covers, and without extra requests when the stream is healthy.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
const __calls = { dar_rows: 0, qsr_daily_activity: 0, lifelenz_dar: 0 };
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
          if (table in __calls) __calls[table]++;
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
  for (const k of Object.keys(__calls)) __calls[k] = 0;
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

const dayKey = r => r.date.toISOString().slice(0, 10);
const byDay = rows => Object.fromEntries(rows.map(r => [dayKey(r), r]));

function configureRollup(rollupRows) {
  __fakeConfig['qsr_daily_activity_rollup'] = {
    probe: () => ({ data: rollupRows.slice(0, 1), error: null }),
    page: () => ({ data: rollupRows, error: null }),
  };
}

describe('loadQsrActSummary — rollup-table tail gap-fill (2026-12-15)', () => {
  it('rollup frozen at 11/17, dar_rows holds the missing days -> result contains BOTH, rollup days untouched', async () => {
    configureRollup([
      { loc: '0003708', dt: '2026-11-16', product_sales: 1000, transactions: 80 },
      { loc: '0003708', dt: '2026-11-17', product_sales: 1100, transactions: 90 },
    ]);
    __fakeConfig['qsr_daily_activity'] = {
      count: () => ({ count: 0, error: null }),
      page: () => ({ data: [], error: null }),
    };
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [
          { loc: '3708', date: '2026-11-18', hour: '12:00', sales: 600, gc: 50 },
          { loc: '3708', date: '2026-11-18', hour: '13:00', sales: 400, gc: 30 },
          { loc: '3708', date: '2026-11-19', hour: '12:00', sales: 700, gc: 55 },
        ],
        error: null,
      }),
    };

    const rows = await loadQsrActSummary(400, {});
    const d = byDay(rows);

    expect(rows.length).toBe(4);
    // Days the rollup already covers are exactly as the rollup reported them.
    expect(d['2026-11-16'].sales).toBe(1000);
    expect(d['2026-11-17'].sales).toBe(1100);
    expect(d['2026-11-17'].gc).toBe(90);
    // Post-pause days now come from dar_rows, summed across hour slots per (loc, day).
    expect(d['2026-11-18'].sales).toBeCloseTo(1000, 5);
    expect(d['2026-11-18'].gc).toBe(80);
    expect(d['2026-11-19'].sales).toBeCloseTo(700, 5);
    // Finalized exactly like every other row (tpph/oepe/etc. keys exist), not a raw shape.
    expect(d['2026-11-18']).toHaveProperty('salesVsLYPct');
  });

  it('Performance Trends shape: Nov comp is no longer a -43% artifact once the tail is filled', async () => {
    // 17 rollup days + 13 dar_rows days = a full 30-day Nov at ~equal daily sales -> ~0% vs LY.
    const rollup = [];
    for (let day = 1; day <= 17; day++) {
      rollup.push({ loc: '0003708', dt: `2026-11-${String(day).padStart(2, '0')}`, product_sales: 1000, transactions: 80 });
    }
    configureRollup(rollup);
    __fakeConfig['qsr_daily_activity'] = {
      count: () => ({ count: 0, error: null }),
      page: () => ({ data: [], error: null }),
    };
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    const tail = [];
    for (let day = 18; day <= 30; day++) {
      tail.push({ loc: '3708', date: `2026-11-${String(day).padStart(2, '0')}`, hour: '12:00', sales: 1000, gc: 80 });
    }
    __fakeConfig['dar_rows'] = { page: () => ({ data: tail, error: null }) };

    const rows = await loadQsrActSummary(400, {});
    const novTotal = rows.filter(r => dayKey(r).startsWith('2026-11')).reduce((a, r) => a + r.sales, 0);

    expect(rows.length).toBe(30);
    expect(novTotal).toBeCloseTo(30000, 5);
  });

  it('healthy stream (newest rollup day is yesterday) -> no tail requests at all', async () => {
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    configureRollup([{ loc: '0003708', dt: y, product_sales: 900, transactions: 70 }]);
    __fakeConfig['qsr_daily_activity'] = {
      count: () => ({ count: 0, error: null }),
      page: () => ({ data: [], error: null }),
    };

    const rows = await loadQsrActSummary(60, {});

    expect(rows.length).toBe(1);
    expect(__calls.qsr_daily_activity).toBe(0);
    expect(__calls.lifelenz_dar).toBe(0);
    expect(__calls.dar_rows).toBe(0);
  });

  it('a `since` delta fetch is left alone (no tail fill on the delta path)', async () => {
    configureRollup([{ loc: '0003708', dt: '2026-11-17', product_sales: 1100, transactions: 90 }]);
    __fakeConfig['dar_rows'] = {
      page: () => ({ data: [{ loc: '3708', date: '2026-11-18', hour: '12:00', sales: 600, gc: 50 }], error: null }),
    };

    const rows = await loadQsrActSummary(400, { since: '2026-11-17T00:00:00Z' });

    expect(rows.length).toBe(1);
    expect(__calls.dar_rows).toBe(0);
  });
});
