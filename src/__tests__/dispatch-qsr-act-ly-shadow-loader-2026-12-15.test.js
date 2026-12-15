// @ts-nocheck
// loadQsrActLyShadow: the lazy prior-year DAR slice behind vs-ly.js's GC LY leg. Pins the window
// (LY days of a 60-day current window), the narrow column list (egress), pagination and row shape.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
const __q = { selects: [], gte: null, lte: null, ranges: [], pages: [] };
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const chain = {
        select(cols) { __q.selects.push([table, cols]); return chain; },
        gte(c, v) { __q.gte = v; return chain; }, lte(c, v) { __q.lte = v; return chain; },
        order() { return chain; },
        range(a, b) { __q.ranges.push([a, b]); return chain; },
        then(resolve) { return resolve({ data: __q.pages.shift() || [], error: null }); },
      };
      return chain;
    },
  }),
}));
let loadQsrActLyShadow;
beforeEach(async () => {
  vi.resetModules(); Object.assign(__q, { selects: [], gte: null, lte: null, ranges: [], pages: [] });
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'k');
  ({ loadQsrActLyShadow } = await import('../lib/supabase.js'));
});
afterEach(() => vi.unstubAllEnvs());

describe('loadQsrActLyShadow', () => {
  it('reads only the 4 needed columns from the rollup for [today-424d, today-362d] and maps to the vs-ly row shape', async () => {
    __q.pages = [[{ loc: '0000007', dt: '2025-12-02', product_sales: 1000.5, transactions: 90 }]];
    const rows = await loadQsrActLyShadow(60);
    expect(__q.selects).toEqual([['qsr_daily_activity_rollup', 'loc,dt,product_sales,transactions']]);
    const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    expect(__q.gte).toBe(day(424)); expect(__q.lte).toBe(day(362));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ loc: '7', sales: 1000.5, allNetSales: 1000.5, gc: 90, _isLyShadow: true });
    expect(rows[0].date.toISOString().slice(0, 10)).toBe('2025-12-02');
  });
});
