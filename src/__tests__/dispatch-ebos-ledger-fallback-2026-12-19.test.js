// @ts-nocheck
// eBOS purchases -> Purchase Ledger fallback (card req-1797520000007). qsr_ebos_daily stops at
// 2026-11-17; the owner's Purchase Ledger lands in fob_rows.ops_supplies as one month-to-date total
// per store, stamped with the ledger's end date. These tests run the REAL loaders
// (loadEbosDaily / loadEbosMonthlyByStore in src/lib/supabase.js) against an in-memory Supabase
// whose rows are copied from live data (service-role read, 2026-12-19): stores 3708 / 5183 eBOS
// daily ops_purchases for Oct 1 - Nov 17, and their fob_rows ops_supplies for Nov 30 / Dec 15, plus
// the legacy FOB-upload zero rows that sit on later December dates.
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

// Live fob_rows.ops_supplies (fob_rows.loc is unpadded). Nov 30 / Dec 15 are the Purchase Ledger
// (Total Purchases + Total Transfers); the 0s are legacy FOB-upload rows (template gap).
const FOB = [
  { loc: '3708', date: '2026-11-01', ops_supplies: 0 }, { loc: '3708', date: '2026-11-30', ops_supplies: 1882.618 },
  { loc: '3708', date: '2026-12-04', ops_supplies: 0 }, { loc: '3708', date: '2026-12-15', ops_supplies: 1346.116 },
  { loc: '3708', date: '2026-12-16', ops_supplies: 0 }, { loc: '3708', date: '2026-12-17', ops_supplies: 0 },
  { loc: '3708', date: '2026-12-18', ops_supplies: null },
  { loc: '5183', date: '2026-11-01', ops_supplies: 0 }, { loc: '5183', date: '2026-11-30', ops_supplies: 4025.496 },
  { loc: '5183', date: '2026-12-04', ops_supplies: 0 }, { loc: '5183', date: '2026-12-15', ops_supplies: 3072.064 },
  { loc: '5183', date: '2026-12-16', ops_supplies: 0 }, { loc: '5183', date: '2026-12-17', ops_supplies: 0 },
];

const sumBy = (rows, loc, ym) => rows.filter(r => r.loc === loc && `${r.date.getFullYear()}-${String(r.date.getMonth() + 1).padStart(2, '0')}` === ym)
  .reduce((s, r) => s + r.opsPurchases, 0);
const r2 = x => Math.round(x * 1000) / 1000;

let sb, warnSpy;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T12:00:00'));
  __tables.qsr_ebos_daily = EBOS.map(r => ({ ...r }));
  __tables.fob_rows = FOB.map(r => ({ ...r }));
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sb = await import('../lib/supabase.js');
});
afterEach(() => { warnSpy.mockRestore(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('loadEbosMonthlyByStore: Purchase Ledger for months eBOS does not cover', () => {
  it('November: the ledger month total replaces eBOS Nov 1-17, never adds to it', async () => {
    const m = await sb.loadEbosMonthlyByStore(2026, 11);
    expect(m['3708']).toBeCloseTo(1882.618, 3);   // eBOS alone would be 1,313.82 (Nov 1-17 only)
    expect(m['5183']).toBeCloseTo(4025.496, 3);   // eBOS alone would be 3,106.757
    expect(Object.keys(m).sort()).toEqual(['3708', '5183']);
    expect(m.__meta.ledgerLocs.sort()).toEqual(['3708', '5183']);
    expect(m.__meta.through).toBe('2026-11-30');
  });
  it('December: real ledger numbers through Dec 15; later legacy 0 rows are not read as a $0 month', async () => {
    const m = await sb.loadEbosMonthlyByStore(2026, 12);
    expect(m['3708']).toBeCloseTo(1346.116, 3);
    expect(m['5183']).toBeCloseTo(3072.064, 3);
    expect(m.__meta.through).toBe('2026-12-15');
  });
  it('October: eBOS covers the whole month, so eBOS stays the source even when a ledger total exists', async () => {
    __tables.fob_rows.push({ loc: '3708', date: '2026-10-31', ops_supplies: 9999 });
    const m = await sb.loadEbosMonthlyByStore(2026, 10);
    expect(r2(m['3708'])).toBe(2341.937);
    expect(r2(m['5183'])).toBe(3949.1);
    expect(m.__meta.ledgerLocs).toEqual([]);
  });
  it('a store with no ledger for the month keeps its eBOS rows (today\'s behaviour)', async () => {
    __tables.fob_rows = __tables.fob_rows.filter(r => !(r.loc === '5183' && r.date === '2026-11-30'));
    const m = await sb.loadEbosMonthlyByStore(2026, 11);
    expect(r2(m['5183'])).toBe(3106.757);
    expect(m.__meta.ledgerLocs).toEqual(['3708']);
  });
  it('the on-screen note says it is a month total with no daily detail', async () => {
    const { ledgerNote } = await import('../lib/ebos-ledger-fallback.js');
    const m = await sb.loadEbosMonthlyByStore(2026, 12);
    expect(ledgerNote(m.__meta)).toBe('Op supplies from the Purchase Ledger: month total through Dec 15, no daily detail (the automatic eBOS pull stopped Nov 17).');
    expect(ledgerNote((await sb.loadEbosMonthlyByStore(2026, 10)).__meta)).toBeNull();
  });
});

describe('loadEbosDaily: ds.ebosRows', () => {
  it('October stays daily eBOS; November and December are one ledger row per store dated the ledger end', async () => {
    const rows = await sb.loadEbosDaily(400);
    expect(r2(sumBy(rows, '3708', '2026-10'))).toBe(2341.937);
    expect(rows.filter(r => r.loc === '3708' && r.source === 'ebos').length).toBe(9);
    const nov = rows.filter(r => r.loc === '3708' && r.date.getMonth() === 10);
    expect(nov).toHaveLength(1);
    expect(nov[0]).toMatchObject({ source: 'ledger', opsPurchases: 1882.618 });
    expect(nov[0].date.getDate()).toBe(30);
    expect(nov[0].periodStart.getDate()).toBe(1);
    expect(sumBy(rows, '5183', '2026-11')).toBeCloseTo(4025.496, 3);
    expect(sumBy(rows, '3708', '2026-12')).toBeCloseTo(1346.116, 3);
    expect(sumBy(rows, '5183', '2026-12')).toBeCloseTo(3072.064, 3);
  });
  it('Stream Health still reports the retired eBOS pull\'s own last date, not the ledger\'s', async () => {
    const rows = await sb.loadEbosDaily(400);
    const { streamFreshness } = await import('../engine/stream-freshness.js');
    const e = streamFreshness({ ebosRows: rows }, new Date('2026-12-19T12:00:00')).find(s => s.key === 'ebos');
    expect(e.latestDate.getMonth()).toBe(10);
    expect(e.latestDate.getDate()).toBe(17);
  });
  it('call sites: Performance Review auto-fill and the Op Supply Target read the ledger month through ds.ebosRows', async () => {
    const rows = await sb.loadEbosDaily(400);
    const { autoPopulateKPIs } = await import('../engine/review-engine.js');
    const months = {}; for (let i = 1; i <= 12; i++) months[i] = {};
    const filled = autoPopulateKPIs({ loc: '3708', year: 2026, role: 'gm', kpis: { months } }, { loaded: true, ebosRows: rows });
    expect(r2(filled.kpis.months[10].opSupplies)).toBe(2341.937);   // eBOS, unchanged
    expect(filled.kpis.months[11].opSupplies).toBeCloseTo(1882.618, 3); // was 1,313.82 (eBOS Nov 1-17 only)
    expect(filled.kpis.months[12].opSupplies).toBeCloseTo(1346.116, 3); // was blank
    const { resolveMetricForRange } = await import('../engine/fob-reference.js');
    const ds = { ebosRows: rows, fobRows: [] };   // fobRows empty: forces fob-reference's eBOS leg
    expect(resolveMetricForRange(ds, '3708', 'opSupplyTarget', { s: new Date('2026-11-01T00:00:00'), e: new Date('2026-11-30T00:00:00') })).toBeCloseTo(1882.618, 3);
    // a window the ledger total does not answer exactly stays blank rather than showing a partial sum
    expect(resolveMetricForRange(ds, '3708', 'opSupplyTarget', { s: new Date('2026-12-01T00:00:00'), e: new Date('2026-12-14T00:00:00') })).toBeNull();
  });
  it('a failed ledger query leaves eBOS rows exactly as before', async () => {
    delete __tables.fob_rows;
    const rows = await sb.loadEbosDaily(400);
    expect(rows.every(r => r.source === 'ebos')).toBe(true);
    expect(r2(sumBy(rows, '3708', '2026-11'))).toBe(1313.82);
  });
});
