// @ts-nocheck
// eBOS purchases -> Purchase Ledger fallback (card req-1797520000007). qsr_ebos_daily stops at
// 2026-11-17; the owner's Purchase Ledger lands in fob_rows.ops_supplies as one month-to-date total
// per store, stamped with the ledger's end date. These tests run the REAL loaders
// (loadEbosDaily / loadEbosMonthlyByStore in src/lib/supabase.js) against an in-memory Supabase
// whose rows are copied from live data (service-role read, 2026-12-19): stores 3708 / 5183 eBOS
// daily ops_purchases for Oct 1 - Nov 17, their fob_rows ops_supplies for Nov 30 / Dec 15, the legacy
// FOB-upload rows on later December dates (including store 5985's 2026-12-16 value, which no ledger
// report ends on), and the real pending_reports filenames of those ledger uploads.
//
// Rule under test (review 2026-12-19): every eBOS day stays; the ledger adds ONE residual row per
// store-month for the days after eBOS (ledger month-to-date total minus eBOS's sum), never negative.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __tables = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const f = []; let ord = null, lim = null, rng = null;
      const chain = {
        select() { return chain; },
        gte(c, v) { f.push(r => String(r[c]) >= v); return chain; },
        lte(c, v) { f.push(r => String(r[c]) <= v); return chain; },
        eq(c, v) { f.push(r => r[c] === v); return chain; },
        not(c, op, v) { if (op === 'is' && v === null) f.push(r => r[c] != null); return chain; },
        order(c, o) { ord = { c, asc: !o || o.ascending !== false }; return chain; },
        limit(n) { lim = n; return chain; },
        range(a, b) { rng = [a, b]; return chain; },
        then(resolve) {
          if (__tables[table] === 'ERROR') return resolve({ data: null, error: { message: 'permission denied' } });
          let rows = (__tables[table] || []).filter(r => f.every(fn => fn(r)));
          if (ord) rows = [...rows].sort((x, y) => (x[ord.c] < y[ord.c] ? -1 : x[ord.c] > y[ord.c] ? 1 : 0) * (ord.asc ? 1 : -1));
          if (rng) rows = rows.slice(rng[0], rng[1] + 1);
          if (lim != null) rows = rows.slice(0, lim);
          return resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  }),
}));

// Live qsr_ebos_daily rows (ops_purchases), store 3708 and 5183, 2026-10-01..2026-11-17.
const EBOS = [
  ['0003708', '2026-10-04', 545.2], ['0003708', '2026-10-07', 21], ['0003708', '2026-10-11', 201.88], ['0003708', '2026-10-14', 357.79],
  ['0003708', '2026-10-18', 257.168], ['0003708', '2026-10-21', 191.878], ['0003708', '2026-10-23', 0], ['0003708', '2026-10-27', 133.001],
  ['0003708', '2026-10-30', 634.02], ['0003708', '2026-11-03', 150.92], ['0003708', '2026-11-06', 546.68], ['0003708', '2026-11-10', 257.474],
  ['0003708', '2026-11-13', 286.722], ['0003708', '2026-11-17', 72.024],
  ['0005183', '2026-10-02', 0], ['0005183', '2026-10-06', 848.21], ['0005183', '2026-10-09', 269.415], ['0005183', '2026-10-13', 659.605],
  ['0005183', '2026-10-20', 901.33], ['0005183', '2026-10-23', 24.861], ['0005183', '2026-10-27', 1220.818], ['0005183', '2026-10-30', 24.861],
  ['0005183', '2026-11-03', 1004.727], ['0005183', '2026-11-06', 24.896], ['0005183', '2026-11-10', 929.966], ['0005183', '2026-11-13', 192.704],
  ['0005183', '2026-11-17', 954.464],
].map(([loc, date, ops_purchases]) => ({ loc, date, ops_purchases }));

// Live fob_rows.ops_supplies (fob_rows.loc is unpadded). Nov 30 / Dec 15 are Purchase Ledger values
// (Total Purchases + Total Transfers); the 0s and 5985's 12-16 value are FOB Excel upload rows.
const FOB = [
  { loc: '3708', date: '2026-11-01', ops_supplies: 0 }, { loc: '3708', date: '2026-11-30', ops_supplies: 1882.618 },
  { loc: '3708', date: '2026-12-04', ops_supplies: 0 }, { loc: '3708', date: '2026-12-15', ops_supplies: 1346.116 },
  { loc: '3708', date: '2026-12-16', ops_supplies: 0 }, { loc: '3708', date: '2026-12-17', ops_supplies: 0 },
  { loc: '3708', date: '2026-12-18', ops_supplies: null },
  { loc: '5183', date: '2026-11-01', ops_supplies: 0 }, { loc: '5183', date: '2026-11-30', ops_supplies: 4025.496 },
  { loc: '5183', date: '2026-12-04', ops_supplies: 0 }, { loc: '5183', date: '2026-12-15', ops_supplies: 3072.064 },
  { loc: '5183', date: '2026-12-16', ops_supplies: 0 }, { loc: '5183', date: '2026-12-17', ops_supplies: 0 },
  { loc: '5985', date: '2026-12-15', ops_supplies: 2761.783 }, { loc: '5985', date: '2026-12-16', ops_supplies: 3015.071 },
];
// Real pending_reports rows for those ledger uploads (report_type 'purchase-ledger').
const REPORTS = ['03708', '05183', '05985'].flatMap(l => [
  `${l}_Ledger_November 2026_2026-11-01_to_2026-11-30.xlsx`, `${l}_Ledger_December 2026_2026-12-01_to_2026-12-15.xlsx`,
]).map(filename => ({ filename, report_type: 'purchase-ledger' }));

const ym = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const sumBy = (rows, loc, m) => rows.filter(r => r.loc === loc && ym(r.date) === m).reduce((s, r) => s + r.opsPurchases, 0);
const r2 = x => Math.round(x * 1000) / 1000;
const D = s => new Date(s + 'T00:00:00');

let sb, warnSpy;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T12:00:00'));
  __tables.qsr_ebos_daily = EBOS.map(r => ({ ...r }));
  __tables.fob_rows = FOB.map(r => ({ ...r }));
  __tables.pending_reports = REPORTS.map(r => ({ ...r }));
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sb = await import('../lib/supabase.js');
});
afterEach(() => { warnSpy.mockRestore(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('loadEbosMonthlyByStore', () => {
  it('November = eBOS Nov 1-17 + a ledger residual for Nov 18-30, so the month equals the ledger total', async () => {
    const m = await sb.loadEbosMonthlyByStore(2026, 11);
    expect(m['3708']).toBeCloseTo(1882.618, 3);   // 1,313.82 eBOS + 568.798 residual
    expect(m['5183']).toBeCloseTo(4025.496, 3);   // 3,106.757 eBOS + 918.739 residual
    expect(m.__meta.ledgerLocs.sort()).toEqual(['3708', '5183']);
    expect(m.__meta.through).toBe('2026-11-30');
  });
  it('December: ledger values only where a ledger report ends; the 5985 FOB-upload value on Dec 16 is not used', async () => {
    const m = await sb.loadEbosMonthlyByStore(2026, 12);
    expect(m['3708']).toBeCloseTo(1346.116, 3);
    expect(m['5183']).toBeCloseTo(3072.064, 3);
    expect(m['5985']).toBeCloseTo(2761.783, 3);   // not 3,015.071
    expect(m.__meta.skipped).toEqual([{ loc: '5985', date: '2026-12-16', reason: expect.stringMatching(/no Purchase Ledger report/) }]);
    expect(m.__meta.through).toBe('2026-12-15');
  });
  it('October: eBOS covers the whole month, so a ledger value there is ignored', async () => {
    __tables.fob_rows.push({ loc: '3708', date: '2026-10-31', ops_supplies: 9999 });
    __tables.pending_reports.push({ filename: '03708_Ledger_October 2026_2026-10-01_to_2026-10-31.xlsx', report_type: 'purchase-ledger' });
    const m = await sb.loadEbosMonthlyByStore(2026, 10);
    expect(r2(m['3708'])).toBe(2341.937);
    expect(m.__meta.ledgerLocs).toEqual([]);
  });
  it('a ledger below the eBOS sum is never served: eBOS stays and the store-month is flagged', async () => {
    __tables.fob_rows.find(r => r.loc === '5183' && r.date === '2026-11-30').ops_supplies = 3000;   // < eBOS 3,106.757
    const m = await sb.loadEbosMonthlyByStore(2026, 11);
    expect(r2(m['5183'])).toBe(3106.757);
    expect(m.__meta.negative).toEqual([{ loc: '5183', month: '2026-11', ledger: 3000, ebos: expect.any(Number) }]);
    expect(warnSpy).toHaveBeenCalled();
  });
  it('a ledger file that does not start on the 1st is skipped (its stored total is not month-to-date)', async () => {
    __tables.pending_reports = __tables.pending_reports.filter(r => !r.filename.startsWith('03708_Ledger_December'));
    __tables.pending_reports.push({ filename: '03708_Ledger_December 2026_2026-12-05_to_2026-12-15.xlsx', report_type: 'purchase-ledger' });
    const m = await sb.loadEbosMonthlyByStore(2026, 12);
    expect(m['3708']).toBeUndefined();
    expect(m.__meta.skipped.find(x => x.loc === '3708').reason).toMatch(/starts 2026-12-05/);
  });
  it('the on-screen note says the ledger part is one total, no daily detail', async () => {
    const { ledgerNote } = await import('../lib/ebos-ledger-fallback.js');
    expect(ledgerNote((await sb.loadEbosMonthlyByStore(2026, 12)).__meta)).toBe('Op supplies after the automatic eBOS pull stopped (Nov 17) come from the Purchase Ledger through Dec 15: one total for those days, no daily detail.');
    expect(ledgerNote((await sb.loadEbosMonthlyByStore(2026, 10)).__meta)).toBeNull();
  });
});

describe('loadEbosDaily: ds.ebosRows', () => {
  it('keeps every eBOS day and adds one residual row per store-month after eBOS coverage', async () => {
    const rows = await sb.loadEbosDaily(400);
    const nov = rows.filter(r => r.loc === '3708' && ym(r.date) === '2026-11');
    expect(nov.filter(r => r.source === 'ebos')).toHaveLength(5);
    const res = nov.filter(r => r.source === 'ledger');
    expect(res).toHaveLength(1);
    expect(res[0].opsPurchases).toBeCloseTo(568.798, 3);
    expect(res[0].ledgerTotal).toBeCloseTo(1882.618, 3);
    expect([res[0].periodStart.getDate(), res[0].periodEnd.getDate(), res[0].date.getDate()]).toEqual([18, 30, 30]);
    const dec = rows.filter(r => r.loc === '3708' && ym(r.date) === '2026-12');
    expect(dec).toHaveLength(1);
    expect([dec[0].periodStart.getDate(), dec[0].periodEnd.getDate()]).toEqual([1, 15]);
    expect(r2(sumBy(rows, '3708', '2026-10'))).toBe(2341.937);
    expect(sumBy(rows, '3708', '2026-11')).toBeCloseTo(1882.618, 3);
    expect(sumBy(rows, '5183', '2026-11')).toBeCloseTo(4025.496, 3);
    expect(sumBy(rows, '5985', '2026-12')).toBeCloseTo(2761.783, 3);
  });
  it('Stream Health still reports the retired eBOS pull\'s own last date (Nov 17), not the ledger\'s', async () => {
    const rows = await sb.loadEbosDaily(400);
    const { streamFreshness } = await import('../engine/stream-freshness.js');
    const e = streamFreshness({ ebosRows: rows }, new Date('2026-12-19T12:00:00')).find(s => s.key === 'ebos');
    expect([e.latestDate.getMonth(), e.latestDate.getDate()]).toEqual([10, 17]);
  });
  it('a failed ledger read leaves eBOS rows exactly as before', async () => {
    __tables.pending_reports = 'ERROR';
    const rows = await sb.loadEbosDaily(400);
    expect(rows.every(r => r.source === 'ebos')).toBe(true);
    expect(r2(sumBy(rows, '3708', '2026-11'))).toBe(1313.82);
  });
});

describe('call sites through the real loader', () => {
  const opSupply = async (loc, s, e) => {
    const rows = await sb.loadEbosDaily(400);
    const { resolveMetricForRange } = await import('../engine/fob-reference.js');
    // fobRows empty: forces fob-reference's eBOS leg (_ebosSum), the path the residual rows feed
    return resolveMetricForRange({ ebosRows: rows, fobRows: [] }, loc, 'opSupplyTarget', { s: D(s), e: D(e) });
  };
  it('a window inside eBOS coverage keeps the real eBOS sum (Nov 1-16), not null and not ledger money', async () => {
    expect(await opSupply('3708', '2026-11-01', '2026-11-16')).toBeCloseTo(1241.796, 3);
    expect(await opSupply('3708', '2026-11-01', '2026-11-17')).toBeCloseTo(1313.82, 3);
  });
  it('the full month equals the ledger total', async () => {
    expect(await opSupply('3708', '2026-11-01', '2026-11-30')).toBeCloseTo(1882.618, 3);
  });
  it('a straddling window (Nov 18 - Dec 15) gets the residual + December, never Nov 1-17 money', async () => {
    expect(await opSupply('3708', '2026-11-18', '2026-12-15')).toBeCloseTo(568.798 + 1346.116, 3);
  });
  it('a residual cannot make a window look complete: a window cutting a ledger period, past the ledger end, or for a store with no ledger is null', async () => {
    expect(await opSupply('3708', '2026-11-18', '2026-11-25')).toBeNull();   // cuts Nov 18-30
    expect(await opSupply('3708', '2026-11-20', '2026-11-30')).toBeNull();   // holds the residual's date but not its whole period
    expect(await opSupply('3708', '2026-12-01', '2026-12-14')).toBeNull();   // cuts Dec 1-15
    expect(await opSupply('3708', '2026-12-01', '2026-12-19')).toBeNull();   // Dec 16-19 has nothing
    __tables.pending_reports = __tables.pending_reports.filter(r => !r.filename.startsWith('05183_Ledger_November'));
    expect(await opSupply('5183', '2026-11-01', '2026-11-30')).toBeNull();   // 3708's residual does not cover 5183
  });
  it('Performance Review auto-fill: month totals, and prior-year rows never mix into the same month number', async () => {
    __tables.qsr_ebos_daily.push({ loc: '0003708', date: '2025-12-09', ops_purchases: 777 }, { loc: '0003708', date: '2025-11-20', ops_purchases: 555 });
    const rows = await sb.loadEbosDaily(400);
    const { autoPopulateKPIs } = await import('../engine/review-engine.js');
    const fill = (year) => { const months = {}; for (let i = 1; i <= 12; i++) months[i] = {}; return autoPopulateKPIs({ loc: '3708', year, role: 'gm', kpis: { months } }, { loaded: true, ebosRows: rows }); };
    const f26 = fill(2026);
    expect(r2(f26.kpis.months[10].opSupplies)).toBe(2341.937);
    expect(f26.kpis.months[11].opSupplies).toBeCloseTo(1882.618, 3);
    expect(f26.kpis.months[12].opSupplies).toBeCloseTo(1346.116, 3);   // not + 777 from Dec 2025
    const f25 = fill(2025);
    expect(f25.kpis.months[12].opSupplies).toBe(777);
    expect(f25.kpis.months[11].opSupplies).toBe(555);
  });
});
