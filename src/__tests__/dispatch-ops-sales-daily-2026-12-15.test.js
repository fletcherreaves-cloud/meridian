// @vitest-environment happy-dom
// @ts-nocheck
// ops_sales_daily -- the Operations Report SALES sheet, parsed, mapped, stored, loaded, chained and used by
// loadQsrActSummary's reconcile (owner decision 2026-12-15: "lots of great data there to be saved and used").
// Fixture = real rows (verbatim two-row header + 5985 Nov 11/12, new store 44689 Nov 16, closed store 18213, the
// "Total" row) from the owner's Operations Report 2026-11-01..11-30.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';

const SHEET = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ops-sales-sheet-2026-11.json'), 'utf8'));

const __fakeConfig = {};
const __upserts = [];
function mkBuilder(table) {
  const cfg = __fakeConfig[table] || { rows: [] };
  const filters = [];
  let rangeArgs = null;
  const b = {
    select() { return b; }, order() { return b; }, limit() { return b; },
    eq(c, v) { filters.push(r => String(r[c]) === String(v)); return b; },
    gte(c, v) { filters.push(r => r[c] >= v); return b; },
    lte(c, v) { filters.push(r => r[c] <= v); return b; },
    gt(c, v) { filters.push(r => (r[c] || 0) > v); return b; },
    in(c, vs) { filters.push(r => vs.includes(r[c])); return b; },
    range(a, z) { rangeArgs = [a, z]; return b; },
    upsert(rows, opts) { __upserts.push({ table, rows, opts }); return Promise.resolve({ error: null }); },
    then(resolve, reject) {
      if (cfg.fail) return Promise.resolve({ data: null, error: { message: 'relation "' + table + '" does not exist', code: '42P01' } }).then(resolve, reject);
      const m = (cfg.rows || []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: rangeArgs ? m.slice(rangeArgs[0], rangeArgs[1] + 1) : m, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => mkBuilder(t) }) }));

let S, parseOpsSalesData, ensureParsersXLSXReady, mapOpsSalesRows, mergeDS, metricDaily;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T15:00:00Z'));
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  __upserts.length = 0;
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  S = await import('../lib/supabase.js');
  ({ parseOpsSalesData, ensureParsersXLSXReady } = await import('../parsers/index.js'));
  await ensureParsersXLSXReady();
  ({ mapOpsSalesRows } = await import('../../scripts/qsrsoft-email-parse.mjs'));
  ({ mergeDS } = await import('../engine/pipeline.js'));
  ({ metricDaily } = await import('../engine/metric-source.js'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const wbOf = (rows, { header0 = SHEET.header0, header1 = SHEET.header1, name = 'Sales 2026-11-01 to 2026-11-30' } = {}) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header0, header1, ...rows]), name);
  return wb;
};
const dayOf = d => d.toISOString().slice(0, 10);

describe('parseOpsSalesData (two-row header, daily only)', () => {
  it('reads the report\'s own numbers exactly: Product Sales, All Net Sales, STW GC, LY, channels; skips the sub-header and Total rows', () => {
    const rows = parseOpsSalesData(wbOf(SHEET.rows));
    const r = rows.find(x => x.loc === '5985' && dayOf(x.date) === '2026-11-11');
    expect(rows.length).toBe(4);
    expect(r.productSales).toBe(22779.53); expect(r.allNetSales).toBe(23115.72); expect(r.stwGc).toBe(2066);
    // LY and channel columns equal the fixture cell under the same header name (looked up independently of the parser)
    const at = (name, i = 0) => SHEET.rows[i][SHEET.header1.indexOf(name)];
    expect(r.allNetSalesLY).toBe(at('All Net Sales LY')); expect(r.productSalesLY).toBe(at('Product Sales LY')); expect(r.stwGcLY).toBe(at('STW GC LY'));
    expect(r.avgCheck).toBe(at('Average Check')); expect(r.avgCheckLY).toBe(at('Average Check LY'));
    expect(r.dtSales).toBe(at('DT Sales')); expect(r.dtSalesLY).toBe(at('DT Sales LY')); expect(r.dtGc).toBe(at('DT GC')); expect(r.dtGcLY).toBe(at('DT GC LY'));
    expect(r.mopSales).toBe(at('MOP Sales')); expect(r.mopGcLY).toBe(at('MOP GC LY'));
    expect(r.takeoutSales).toBe(at('Takeout Sales')); expect(r.kioskGc).toBe(at('Kiosk GC')); expect(r.delivSalesLY).toBe(at('McDelivery Net Sales LY'));
    expect(r.productSalesLY).toBeGreaterThan(0);
    expect(r.sales).toBe(r.productSales); expect(r.gc).toBe(r.stwGc);          // metric-source aliases
  });
  it('a CLOSED store\'s decorated Loc cell ("18213 (Closed) (18213)") is kept as store 18213 (the other Operations Report parsers drop it)', () => {
    const rows = parseOpsSalesData(wbOf(SHEET.rows));
    const r = rows.find(x => x.loc === '18213');
    expect(r).toBeTruthy(); expect(r.productSales).toBe(6407.26); expect(r.stwGc).toBe(722);
  });
  it('exact header matching: "DT Sales" never lands on "DT Sales LY" (the LY value differs from the current one)', () => {
    const r = parseOpsSalesData(wbOf(SHEET.rows)).find(x => x.loc === '5985' && dayOf(x.date) === '2026-11-11');
    expect(r.dtSales).not.toBe(r.dtSalesLY);
  });
  it('a PERIOD-SUMMARY sheet (no Date column) returns [] -- never stored as a day', () => {
    const h0 = SHEET.header0.map(x => (x === 'Date' ? null : x));
    const noDate = wbOf(SHEET.rows.map(r => r.filter((_, i) => i !== 1)), { header0: h0.filter((_, i) => i !== 1), header1: SHEET.header1.filter((_, i) => i !== 1) });
    expect(parseOpsSalesData(noDate)).toEqual([]);
  });
  it('absent values are null, never a fabricated 0', () => {
    const blank = SHEET.rows[0].map((v, i) => (i === 40 ? null : v));          // McDelivery Net Sales
    const r = parseOpsSalesData(wbOf([blank]))[0];
    expect(r.delivSales).toBeNull();
  });
});

describe('handler mapping (scripts/qsrsoft-email-parse.mjs mapOpsSalesRows)', () => {
  it('maps to the table\'s snake_case columns with tenant_id, unpadded loc, ISO date, source tag, channel columns', () => {
    const p = parseOpsSalesData(wbOf(SHEET.rows)).find(x => x.loc === '5985' && dayOf(x.date) === '2026-11-12');
    const m = mapOpsSalesRows(p);
    expect(m).toMatchObject({ tenant_id: '00000000-0000-0000-0000-000000000001', loc: '5985', date: '2026-11-12', product_sales: 18847.95, all_net_sales: 19171.95, stw_gc: 1655, source: 'ops_report_email' });
    expect(m.dt_sales).toBe(p.dtSales); expect(m.eat_in_gc_ly).toBe(p.eatInGcLY); expect(m.in_store_sales).toBe(p.inStoreSales);
  });
  it('the DDL file declares every column the mapping writes, with a (tenant_id, loc, date) primary key and RLS', () => {
    const ddl = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'schema-ops-sales-daily.sql'), 'utf8');
    const m = mapOpsSalesRows(parseOpsSalesData(wbOf(SHEET.rows))[0]);
    for (const col of Object.keys(m)) expect(ddl, col).toMatch(new RegExp('\\b' + col + '\\b'));
    expect(ddl).toMatch(/primary key \(tenant_id, loc, date\)/);
    expect(ddl).toMatch(/enable row level security/); expect(ddl).toMatch(/my_locs\(\)/);
    const sql = ddl.split('\n').filter(l => !/^\s*--/.test(l)).join('\n');                       // ignore comments
    // one permissive ALL policy on current_tenant_id() (like ctrl_rows / ops_rows / sales_ledger_daily), no tenant literal in any policy
    expect(sql).toMatch(/create policy "ops_sales_daily_tenant" on public\.ops_sales_daily\s+for all to authenticated\s+using \(tenant_id = public\.current_tenant_id\(\)\)\s+with check \(tenant_id = public\.current_tenant_id\(\)\)/);
    const policyText = sql.split('create policy').slice(1).join('create policy');
    expect(policyText).not.toMatch(/00000000-0000-0000-0000-000000000001/);
    // the restrictive loc-scope policy is kept
    expect(sql).toMatch(/create policy "ops_sales_daily: loc scope" on public\.ops_sales_daily\s+as restrictive for all to authenticated/);
    // privileges: anon gets nothing; authenticated cannot TRUNCATE
    expect(sql).toMatch(/revoke select, insert, update, delete, truncate on public\.ops_sales_daily from anon;/);
    expect(sql).toMatch(/revoke truncate on public\.ops_sales_daily from authenticated;/);
    // the old per-op policies are dropped, not left behind
    expect(sql).toMatch(/drop policy if exists "ops_sales_daily: tenant read"/); expect(sql).toMatch(/drop policy if exists "ops_sales_daily: tenant write"/);
  });
});

describe('manual upload path (pipeline.mergeDS -> saveOpsSalesRows)', () => {
  it('an Operations Report upload fills ds.opsSalesRows and saveOpsSalesRows upserts on (tenant_id,loc,date) tagged manual_upload', async () => {
    const wb = wbOf(SHEET.rows);
    wb.SheetNames.push('Service 2026-11-01 to 2026-11-30'); wb.Sheets['Service 2026-11-01 to 2026-11-30'] = XLSX.utils.aoa_to_sheet([['Loc', 'Date'], []]);
    const existing = { laborRows: [], opsRows: [], ctrlRows: [], weatherRows: [], fobRows: [], opsSalesRows: [] };
    const ds = mergeDS(existing, wb, 'ops_report', 'Operations Report 2026-11-01 to 2026-11-30.xlsx');
    expect(ds.opsSalesRows.length).toBe(4);
    expect(existing.opsSalesRows.length).toBe(0);                              // existing state not mutated
    const res = await S.saveOpsSalesRows(ds.opsSalesRows);
    expect(res.saved).toBe(4);
    expect(__upserts[0].table).toBe('ops_sales_daily');
    expect(__upserts[0].opts.onConflict).toBe('tenant_id,loc,date');
    expect(__upserts[0].rows.every(r => r.source === 'manual_upload')).toBe(true);
  });
});

describe('loadOpsSalesDaily + metric chains', () => {
  it('loads camel rows with sales/gc aliases; a missing table (DDL not run yet) is a QUIET [] -- no data-error banner', async () => {
    __fakeConfig.ops_sales_daily = { rows: [{ loc: '0005985', date: '2026-11-11', product_sales: 22779.53, all_net_sales: 23115.72, stw_gc: 2066, dt_sales: 100 }] };
    const rows = await S.loadOpsSalesDaily(120);
    expect(rows[0]).toMatchObject({ loc: '5985', productSales: 22779.53, sales: 22779.53, gc: 2066, stwGc: 2066, dtSales: 100 });
    expect(rows[0].date.getFullYear()).toBe(2026);
    __fakeConfig.ops_sales_daily = { fail: true };
    expect(await S.loadOpsSalesDaily(120)).toEqual([]);
    expect(S.dataLoadErrors().filter(e => /ops_sales|ops sales/i.test(e.label || ''))).toEqual([]);
  });
  it('sales/gc chains: opsSalesRows is the LAST leg of both (fill-only, behind every auto AND manual stream) -- a day with any other source resolves exactly as before', async () => {
    const { METRIC_SOURCES } = await import('../engine/metric-source.js');
    for (const k of ['sales', 'gc']) {
      const chain = METRIC_SOURCES[k].srcs.map(([src]) => src);
      expect(chain[chain.length - 1], k).toBe('opsSalesRows');
      expect(chain.filter(x => x === 'opsSalesRows').length).toBe(1);
    }
    const d = new Date('2026-11-11T00:00:00');
    const ops = { loc: '5985', date: d, sales: 22779.53, gc: 2066 };
    const ll = { loc: '5985', date: d, netSales: 20040, transactions: 1786 };
    expect(metricDaily({ opsSalesRows: [ops], lifelenzDarDailyRows: [ll] }, '5985', d, 'sales')).toBe(20040);   // LifeLenz still wins
    expect(metricDaily({ opsSalesRows: [ops], laborRows: [{ loc: '5985', date: d, sales: 21000 }] }, '5985', d, 'sales')).toBe(21000);
    expect(metricDaily({ qsrActSummaryRows: [{ loc: '5985', date: d, sales: 22000, gc: 2000 }], opsSalesRows: [ops] }, '5985', d, 'sales')).toBe(22000);
    expect(metricDaily({ opsSalesRows: [ops] }, '5985', d, 'sales')).toBe(22779.53);                          // fills an otherwise-empty day
    expect(metricDaily({ opsSalesRows: [ops] }, '5985', d, 'gc')).toBe(2066);
  });
});

describe('freshness: an absent/empty opsSales stream never shows a stale alert (real streamFreshness / worstStream)', () => {
  it('absent, empty, and empty-while-loading give NO opsSales verdict and never make it the worst stream', async () => {
    const { streamFreshness, worstStream } = await import('../engine/stream-freshness.js');
    const asOf = new Date('2026-12-15T15:00:00Z');
    for (const ds of [{}, { opsSalesRows: [] }, { opsSalesRows: [], streamsLoading: true }]) {
      expect(streamFreshness(ds, asOf).find(x => x.key === 'opsSales')).toBeUndefined();
      expect(worstStream(ds, asOf)?.key).not.toBe('opsSales');
    }
  });
  it('once it HAS rows it is judged like any other stream (fresh = ok, 10 days old = crit)', async () => {
    const { streamFreshness } = await import('../engine/stream-freshness.js');
    const asOf = new Date('2026-12-15T15:00:00Z');
    const fresh = streamFreshness({ opsSalesRows: [{ loc: '1', date: new Date('2026-12-14T00:00:00') }] }, asOf).find(x => x.key === 'opsSales');
    const stale = streamFreshness({ opsSalesRows: [{ loc: '1', date: new Date('2026-12-05T00:00:00') }] }, asOf).find(x => x.key === 'opsSales');
    expect(fresh.severity).toBe('ok'); expect(stale.severity).toBe('crit');
  });
  it('no code seeds `opsSalesRows: []` (an empty seed would read as a never-landed stream): not App.js, startup-tiers, nor buildDS', () => {
    for (const f of ['../app/App.js', '../app/startup-tiers.js', '../engine/pipeline.js']) {
      const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      expect(src, f).not.toMatch(/opsSalesRows\s*:\s*\[\s*\]/);
    }
  });
});

describe('App wiring (structural -- App.js cannot mount here)', () => {
  const app = fs.readFileSync(path.join(__dirname, '../app/App.js'), 'utf8');
  it('imports and calls loadOpsSalesDaily on startup and merges the rows into ds.opsSalesRows', () => {
    expect(app).toMatch(/import \{[^}]*\bloadOpsSalesDaily\b[^}]*\} from '\.\.\/lib\/supabase\.js'/);
    expect(app).toMatch(/await loadOpsSalesDaily\(\)/);
    expect(app).toMatch(/setDs\(prev=>\{if\(!prev\)return prev;return \{\.\.\.prev,opsSalesRows\};\}\)/);
  });
  it('a manual Operations Report upload saves ONLY the newly-parsed rows via saveOpsSalesRows', () => {
    expect(app).toMatch(/import \{[^}]*\bsaveOpsSalesRows\b[^}]*\} from '\.\.\/lib\/supabase\.js'/);
    expect(app).toMatch(/_bOS=\(currentDS\.opsSalesRows\|\|\[\]\)\.length/);
    expect(app).toMatch(/_freshOpsSalesRows\.push\(\.\.\.\(currentDS\.opsSalesRows\|\|\[\]\)\.slice\(_bOS\)\)/);
    expect(app).toMatch(/if\(_freshOpsSalesRows\.length>0\) saveOpsSalesRows\(_freshOpsSalesRows\)/);
  });
});

describe('email handler wiring: the REAL HANDLERS map + OPS_REPORT_SIDE_WRITES run on a real workbook', () => {
  it('ops_report keeps ops_rows (Service) and its side writes are ctrl_rows + ops_sales_daily on the right conflict keys', async () => {
    const { HANDLERS, OPS_REPORT_SIDE_WRITES } = await import('../../scripts/qsrsoft-email-parse.mjs');
    expect(HANDLERS.ops_report.table).toBe('ops_rows');
    expect(OPS_REPORT_SIDE_WRITES.map(w => [w.table, w.onConflict])).toEqual([['ctrl_rows', 'loc,date'], ['ops_sales_daily', 'tenant_id,loc,date']]);
    const wb = wbOf(SHEET.rows);
    const w = OPS_REPORT_SIDE_WRITES.find(x => x.table === 'ops_sales_daily');
    const rows = w.parse(wb, 'Operations Report 2026-11-01 to 2026-11-30.xlsx').map(w.map);
    expect(rows.length).toBe(4);
    expect(rows.every(r => r.tenant_id && r.loc && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.source === 'ops_report_email')).toBe(true);
    expect(rows.find(r => r.loc === '5985' && r.date === '2026-11-11').product_sales).toBe(22779.53);
    expect(rows.find(r => r.loc === '18213')).toBeTruthy();
  });
  it('a period-summary workbook feeds the Sales side write nothing', async () => {
    const { OPS_REPORT_SIDE_WRITES } = await import('../../scripts/qsrsoft-email-parse.mjs');
    const w = OPS_REPORT_SIDE_WRITES.find(x => x.table === 'ops_sales_daily');
    const noDate = wbOf(SHEET.rows.map(r => r.filter((_, i) => i !== 1)), { header0: SHEET.header0.filter((_, i) => i !== 1), header1: SHEET.header1.filter((_, i) => i !== 1) });
    expect(w.parse(noDate, 'x.xlsx')).toEqual([]);
  });
});

describe('loadQsrActSummary reconcile prefers EXACT Product Sales from ops_sales_daily', () => {
  const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
  function seed({ withOps, withLedger }) {
    __fakeConfig.qsr_daily_activity_rollup = { rows: days.map((dt, i) => ({ loc: '0000007', dt, product_sales: i === 5 ? 500 : 980, transactions: i === 5 ? 50 : 100 })) };
    __fakeConfig.qsr_daily_activity = { rows: [] }; __fakeConfig.lifelenz_dar = { rows: [] }; __fakeConfig.dar_rows = { rows: [] };
    __fakeConfig.sales_ledger_daily = { rows: withLedger ? days.map(date => ({ loc: '0000007', date, all_net_sales: 1000, gc: 100 })) : [] };
    __fakeConfig.ops_sales_daily = { rows: withOps ? days.map(date => ({ loc: '0000007', date, product_sales: date === '2026-11-06' ? 987.65 : 980, all_net_sales: 1000, stw_gc: 100 })) : [] };
  }
  it('with the Sales-sheet row: sales is the report\'s exact Product Sales (987.65), basis "exact", source ops_sales_daily', async () => {
    seed({ withOps: true, withLedger: true });
    const r = (await S.loadQsrActSummary(400, {})).find(x => dayOf(x.date) === '2026-11-06');
    expect(r.sales).toBe(987.65); expect(r.gc).toBe(100); expect(r.allNetSales).toBe(1000);
    expect(r.reconciled).toMatchObject({ src: 'ops_sales_daily', ratioBasis: 'exact' });
  });
  it('without it (table empty / not created): falls back to the ledger estimate exactly as v6.159', async () => {
    seed({ withOps: false, withLedger: true });
    const r = (await S.loadQsrActSummary(400, {})).find(x => dayOf(x.date) === '2026-11-06');
    expect(r.reconciled.src).toBe('sales_ledger_daily'); expect(r.reconciled.ratioBasis).toBe('store'); expect(r.sales).toBeCloseTo(980, 6);
  });
  it('ops_sales_daily alone (ledger read fails) still reconciles exactly; both failing leaves the DAR untouched, silently', async () => {
    seed({ withOps: true, withLedger: true });
    __fakeConfig.sales_ledger_daily.fail = true;
    expect((await S.loadQsrActSummary(400, {})).find(x => dayOf(x.date) === '2026-11-06').sales).toBe(987.65);
    __fakeConfig.ops_sales_daily.fail = true;
    expect((await S.loadQsrActSummary(400, {})).filter(x => x.reconciled).length).toBe(0);
    expect(S.dataLoadErrors().length).toBe(0);
  });
  it('an ops row with NO All Net Sales never borrows Product Sales for allNetSales: it stays the ledger\'s net (or null)', async () => {
    seed({ withOps: true, withLedger: true });
    __fakeConfig.ops_sales_daily.rows = __fakeConfig.ops_sales_daily.rows.map(r => ({ ...r, all_net_sales: null }));
    const withLedger = (await S.loadQsrActSummary(400, {})).find(x => dayOf(x.date) === '2026-11-06');
    expect(withLedger.sales).toBe(987.65); expect(withLedger.allNetSales).toBe(1000);        // the ledger's net, not 987.65
    __fakeConfig.sales_ledger_daily.rows = [];
    const alone = (await S.loadQsrActSummary(400, {})).find(x => dayOf(x.date) === '2026-11-06');
    expect(alone.sales).toBe(987.65); expect(alone.allNetSales).toBeNull();
  });
});
