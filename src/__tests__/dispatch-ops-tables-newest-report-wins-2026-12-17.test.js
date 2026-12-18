// @ts-nocheck
// Newest report wins, extended to the handler's other two tables (2026-12-17): ops_rows (Service sheet) and ops_sales_daily
// (Sales sheet). Same rules as ctrl_rows: an older report is skipped, the same date overwrites, a stored NULL never blocks, and a
// null in a newer report omits the key instead of blanking the stored value. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { newestReportRows, omitNulls } from '../engine/report-asof.js';

const store = { stored: [], upserts: [] };
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from(table) {
      const chain = {};
      for (const m of ['select', 'gte', 'lte', 'order', 'eq', 'in', 'limit']) chain[m] = () => chain;
      chain.range = () => Promise.resolve({ data: store.stored, error: null });
      chain.upsert = (rows, opts) => { store.upserts.push({ table, rows, opts }); return Promise.resolve({ error: null }); };
      return chain;
    },
  }),
}));

describe('omitNulls / newestReportRows', () => {
  it('omits null and undefined, keeps 0 and the stamp', () => {
    expect(omitNulls({ a: 0, b: null, c: undefined, d: 'x' })).toEqual({ a: 0, d: 'x' });
  });
  it('stamps the report date and drops a row when a newer report is stored', async () => {
    const fake = { from: () => { const c = {}; for (const m of ['select', 'gte', 'lte', 'order']) c[m] = () => c; c.range = () => Promise.resolve({ data: [{ loc: '9001', date: '2026-12-05', report_asof_date: '2026-12-16' }], error: null }); return c; } };
    const r = await newestReportRows(fake, 'ops_rows', [{ loc: '9001', date: '2026-12-05', oepe: 100, park: null }, { loc: '9001', date: '2026-12-06', oepe: 90 }], '2026-12-10');
    expect(r.skipped.map(x => x.date)).toEqual(['2026-12-05']);
    expect(r.keep).toEqual([{ loc: '9001', date: '2026-12-06', oepe: 90, report_asof_date: '2026-12-10' }]);
  });
});

describe('handler wiring (source-level; main() cannot be driven in a test -- reverting it fails these)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../scripts/qsrsoft-email-parse.mjs'), 'utf8');
  it('ops_rows and ops_sales_daily are both newest-report-wins and go through newestReportRows', () => {
    expect(src).toMatch(/'ops_report': \{ table: 'ops_rows'[^\n]*newestReportWins: true/);
    expect(src).toMatch(/table: 'ops_sales_daily'[^\n]*newestReportWins: true/);
    expect(src).toMatch(/newestReportRows\(sb, h\.table, rows, asofO\)/);
    expect(src).toMatch(/newestReportRows\(sb, w\.table, sideRows, asof\)/);
  });
});

let saveOpsRows, saveOpsSalesRows;
beforeEach(async () => {
  vi.resetModules(); store.stored = []; store.upserts = [];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ saveOpsRows, saveOpsSalesRows } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const today = () => new Date().toISOString().slice(0, 10);
const day = (n) => new Date(2026, 11, n, 12);

describe('saveOpsRows (client) newest report wins', () => {
  it('newer overwrites and the row is stamped', async () => {
    store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2000-01-01' }];
    expect((await saveOpsRows([{ loc: '9001', date: day(5), oepe: 100, park: 0.1 }])).saved).toBe(1);
    expect(store.upserts[0].rows[0]).toMatchObject({ loc: '9001', oepe: 100, park: 0.1, report_asof_date: today() });
  });
  it('same-date re-upload overwrites; stored NULL never blocks', async () => {
    store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: today() }, { loc: '9001', date: '2026-12-06', report_asof_date: null }];
    expect((await saveOpsRows([{ loc: '9001', date: day(5), oepe: 1 }, { loc: '9001', date: day(6), oepe: 2 }])).saved).toBe(2);
  });
  it('older than stored is skipped', async () => {
    store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2999-01-01' }];
    expect((await saveOpsRows([{ loc: '9001', date: day(5), oepe: 1 }])).saved).toBe(0);
    expect(store.upserts).toHaveLength(0);
  });
  it('a null field never blanks a stored value: the key is omitted', async () => {
    await saveOpsRows([{ loc: '9001', date: day(5), oepe: 100, park: null, kvst: undefined }]);
    const row = store.upserts[0].rows[0];
    expect(row.oepe).toBe(100);
    expect('park' in row).toBe(false); expect('kvst' in row).toBe(false);
  });
});

describe('saveOpsSalesRows (client) newest report wins', () => {
  const sales = (n, extra = {}) => ({ loc: '9001', date: day(n), productSales: 1000, allNetSales: 1100, dtSales: 500, ...extra });
  it('newer overwrites and stamps; stored-newer is skipped; same date overwrites', async () => {
    store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2000-01-01' }];
    expect((await saveOpsSalesRows([sales(5)])).saved).toBe(1);
    expect(store.upserts[0].rows[0]).toMatchObject({ loc: '9001', date: '2026-12-05', dt_sales: 500, report_asof_date: today() });
    store.upserts = []; store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2999-01-01' }];
    expect((await saveOpsSalesRows([sales(5)])).saved).toBe(0);
    store.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: today() }];
    expect((await saveOpsSalesRows([sales(5)])).saved).toBe(1);
  });
  it('a channel the newer report lacks is omitted, not written as NULL', async () => {
    await saveOpsSalesRows([sales(5)]);                       // no kiosk/mop/etc in this synthetic row
    const row = store.upserts[0].rows[0];
    expect('kiosk_sales' in row).toBe(false);
    expect(row.dt_sales).toBe(500);
    expect(row.tenant_id).toBeTruthy();
  });
});
