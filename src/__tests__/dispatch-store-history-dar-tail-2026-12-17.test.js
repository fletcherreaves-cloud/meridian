// @ts-nocheck
// Re-wire 2/3 (2026-12-17). Launch Planner's comparable-store history (loadDailySalesForStore /
// loadHourlySalesForStore) read qsr_daily_activity only. A multi-year history window always holds old rows,
// so withDarAutoFallback (engages only when tier 1 is EMPTY) was never reachable and every day since the
// 2026-11-17 freeze was missing from the comparables' baselines. Both now fill just the tail after the newest
// qsr_daily_activity day from LifeLenz DAR -> dar_rows. Real loaders, fake Postgrest client (never a mock of
// withDarAutoFallback itself).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fake[table];
      const chain = {};
      for (const m of ['select', 'gte', 'lte', 'in', 'eq', 'order', 'limit', 'single', 'range', 'gt']) chain[m] = () => chain;
      chain.then = (resolve) => resolve(cfg && cfg.page ? cfg.page() : { data: [], error: null });
      return chain;
    },
  }),
}));

let loadDailySalesForStore, loadHourlySalesForStore;
beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fake)) delete __fake[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ loadDailySalesForStore, loadHourlySalesForStore } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
const OLD = iso(60), TAIL = iso(2), TODAY = iso(0);
function seed() {
  __fake['qsr_daily_activity'] = { page: () => ({ data: [
    { dt: OLD, hour_slot: '12:00', product_sales: 700 }, { dt: OLD, hour_slot: '13:00', product_sales: 300 },
  ], error: null }) };
  __fake['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
  __fake['dar_rows'] = { page: () => ({ data: [
    { loc: '3708', date: TAIL, hour: '12:00', sales: 400, gc: 30 },
    { loc: '3708', date: TAIL, hour: '13:00', sales: 100, gc: 10 },
    { loc: '9999', date: TAIL, hour: '12:00', sales: 5000, gc: 90 },     // another store: must not leak in
  ], error: null }) };
}

describe('comparable-store history after the QSRSoft DAR freeze', () => {
  it('loadDailySalesForStore: old qsr_daily_activity days kept, post-freeze days filled from dar_rows for THIS store only', async () => {
    seed();
    const rows = await loadDailySalesForStore('3708', iso(90), TODAY);
    expect(rows.find(r => r.date === OLD).sales).toBe(1000);           // untouched pre-freeze day
    expect(rows.find(r => r.date === TAIL).sales).toBe(500);           // 400 + 100, the other store's $5,000 excluded
    expect(rows.every(r => r.loc === '3708')).toBe(true);
  });

  it('loadHourlySalesForStore: the tail keeps its hour_slot dimension', async () => {
    seed();
    const rows = await loadHourlySalesForStore('3708', iso(90), TODAY);
    const tail = rows.filter(r => r.date === TAIL).sort((a, b) => a.hourSlot.localeCompare(b.hourSlot));
    expect(tail.map(r => [r.hourSlot, r.sales])).toEqual([['12:00', 400], ['13:00', 100]]);
    expect(rows.filter(r => r.date === OLD)).toHaveLength(2);
  });

  it('no tail query when tier 1 already reaches endDate (healthy table: byte-identical to before)', async () => {
    __fake['qsr_daily_activity'] = { page: () => ({ data: [{ dt: TODAY, hour_slot: '12:00', product_sales: 250 }], error: null }) };
    __fake['dar_rows'] = { page: () => ({ data: [{ loc: '3708', date: TODAY, hour: '12:00', sales: 999999, gc: 1 }], error: null }) };
    const rows = await loadDailySalesForStore('3708', iso(30), TODAY);
    expect(rows).toEqual([{ loc: '3708', date: TODAY, sales: 250 }]);
  });
});
