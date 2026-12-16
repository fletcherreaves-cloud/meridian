// @ts-nocheck
// loadSettledSalesRows (src/lib/supabase.js): the narrow read behind the Performance Trends Email Summary's settled overlay.
// Mocked client asserts the exact select strings, the date bounds, the 1000-row pagination and the unpadded-loc output.
// The PostgREST JSON-path alias select (`ps:metrics->>product_sales_amt`) was ALSO verified against the real API on
// 2026-12-16 with one narrow GET (service role, date-filtered, 2 rows): HTTP 200, content-range 0-1/*, rows
//   {"loc":"0003708","dt":"2026-10-14","ps":"11553.67","lps":"11531.5","gq":"1122","lgq":"1218"}
// i.e. loc comes back ZERO-PADDED and every alias comes back as a STRING -- which is exactly what these fixtures use.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __cfg = {};
const __calls = [];
function mkBuilder(table) {
  const call = { table, select: null, filters: [], range: null };
  __calls.push(call);
  const cfg = __cfg[table] || { rows: [] };
  const filters = [];
  const b = {
    select(s) { call.select = s; return b; }, order() { return b; }, limit() { return b; },
    gte(c, v) { call.filters.push(['gte', c, v]); filters.push(r => r[c] >= v); return b; },
    lte(c, v) { call.filters.push(['lte', c, v]); filters.push(r => r[c] <= v); return b; },
    range(a, z) { call.range = [a, z]; return b; },
    then(resolve, reject) {
      if (cfg.fail) return Promise.resolve({ data: null, error: { message: 'relation does not exist', code: '42P01' } }).then(resolve, reject);
      const m = (cfg.rows || []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: call.range ? m.slice(call.range[0], call.range[1] + 1) : m, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => mkBuilder(t) }) }));

let loadSettledSalesRows, SETTLED_MIX_SELECT;
beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__cfg)) delete __cfg[k];
  __calls.length = 0;
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ loadSettledSalesRows, SETTLED_MIX_SELECT } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const opsRow = (i) => ({ loc: i % 2 ? '3708' : '5183', date: '2026-11-' + String(1 + (i % 28)).padStart(2, '0'), product_sales: 1000 + i, product_sales_ly: 900 + i, stw_gc: 100 + i, stw_gc_ly: 90 + i });

describe('loadSettledSalesRows', () => {
  it('asks for exactly the narrow columns and the JSON-path aliases, bounded by [start, end]', async () => {
    __cfg.ops_sales_daily = { rows: [opsRow(1)] };
    __cfg.qsr_sales_mix = { rows: [{ loc: '0003708', dt: '2026-10-14', ps: '11553.67', lps: '11531.5', gq: '1122', lgq: '1218' }] };
    await loadSettledSalesRows({ start: '2026-09-01', end: '2026-12-14' });
    const ops = __calls.find(c => c.table === 'ops_sales_daily'), mix = __calls.find(c => c.table === 'qsr_sales_mix');
    expect(ops.select).toBe('loc,date,product_sales,product_sales_ly,stw_gc,stw_gc_ly');
    expect(mix.select).toBe('loc,dt,ps:metrics->>product_sales_amt,lps:metrics->>ly_product_sales_amt,gq:metrics->>gross_sales_qty,lgq:metrics->>ly_gross_sales_qty');
    expect(mix.select).toBe(SETTLED_MIX_SELECT);
    expect(ops.filters).toEqual(expect.arrayContaining([['gte', 'date', '2026-09-01'], ['lte', 'date', '2026-12-14']]));
    expect(mix.filters).toEqual(expect.arrayContaining([['gte', 'dt', '2026-09-01'], ['lte', 'dt', '2026-12-14']]));
  });
  it('unpads loc and parses the string aliases to numbers; ops rows pass straight through', async () => {
    __cfg.ops_sales_daily = { rows: [{ loc: '0003708', date: '2026-11-02', product_sales: 5000.5, product_sales_ly: 4800, stw_gc: 480, stw_gc_ly: 470 }] };
    __cfg.qsr_sales_mix = { rows: [{ loc: '0003708', dt: '2026-10-14', ps: '11553.67', lps: '11531.5', gq: '1122', lgq: null }] };
    const r = await loadSettledSalesRows({ start: '2026-09-01', end: '2026-12-14' });
    expect(r.failed).toEqual([]);
    expect(r.ops).toEqual([{ loc: '3708', date: '2026-11-02', sales: 5000.5, salesLy: 4800, gc: 480, gcLy: 470 }]);
    expect(r.mix).toEqual([{ loc: '3708', date: '2026-10-14', sales: 11553.67, salesLy: 11531.5, gc: 1122, gcLy: null }]);
  });
  it('pages past Supabase\'s 1000-row cap (1,500 rows -> two requests, none dropped)', async () => {
    __cfg.ops_sales_daily = { rows: Array.from({ length: 1500 }, (_, i) => opsRow(i)) };
    const r = await loadSettledSalesRows({ start: '2026-11-01', end: '2026-11-30' });
    expect(r.ops.length).toBe(1500);
    const pages = __calls.filter(c => c.table === 'ops_sales_daily').map(c => c.range);
    expect(pages).toEqual([[0, 999], [1000, 1999]]);
  });
  it('a failing table is NAMED in `failed` (the panel shows its note) and the other table still loads', async () => {
    __cfg.ops_sales_daily = { fail: true };
    __cfg.qsr_sales_mix = { rows: [{ loc: '0005183', dt: '2026-10-14', ps: '1', lps: '1', gq: '1', lgq: '1' }] };
    const r = await loadSettledSalesRows({ start: '2026-09-01', end: '2026-12-14' });
    expect(r.failed).toEqual(['ops_sales_daily']);
    expect(r.ops).toEqual([]);
    expect(r.mix.length).toBe(1);
  });
  it('an EMPTY table is not a failure', async () => {
    const r = await loadSettledSalesRows({ start: '2026-09-01', end: '2026-12-14' });
    expect(r.failed).toEqual([]);
  });
});
