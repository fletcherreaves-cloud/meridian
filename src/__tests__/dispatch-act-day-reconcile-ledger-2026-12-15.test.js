// @ts-nocheck
// loadQsrActSummary store-day reconciliation against sales_ledger_daily (owner-requested 2026-12-15:
// "we should still be able to get those to balance").
//
// Residual after v6.158: on a few store-days the DAR ITSELF is the outlier vs the Operations Report
// (store 5985 Nov 11/12/13, new store 44689's opening day Nov 16). Measured: the Operations Report
// Sales sheet is not ingested anywhere (ops_rows = Service sheet only), but sales_ledger_daily matches
// the report's All Net Sales (within $1) and STW GC (exactly) on all 1,201 store-days Nov 1-Dec 14.
// Fixture = those live rows (rollup 2026 head, rollup 2025 LY, ledger) + the report's tail day totals.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'act-day-reconcile-ledger-2026-12-15.json'), 'utf8'));

const __fakeConfig = {};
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
    then(resolve, reject) {
      if (cfg.failAtOffset != null && rangeArgs && rangeArgs[0] >= cfg.failAtOffset) return Promise.resolve({ data: null, error: { message: 'column sales_ledger_daily.nope does not exist', code: '42703' } }).then(resolve, reject);
      if (cfg.fail) return Promise.resolve({ data: null, error: { message: 'column sales_ledger_daily.nope does not exist', code: '42703' } }).then(resolve, reject);
      const m = (cfg.rows || []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: rangeArgs ? m.slice(rangeArgs[0], rangeArgs[1] + 1) : m, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => mkBuilder(t) }) }));

let loadQsrActSummary, reconcileActDaysWithLedger, ACT_LEDGER_GC_TOLERANCE, dataLoadErrors, clearDataLoadErrors;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T15:00:00Z'));
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ loadQsrActSummary, reconcileActDaysWithLedger, ACT_LEDGER_GC_TOLERANCE, dataLoadErrors, clearDataLoadErrors } = await import('../lib/supabase.js'));
  clearDataLoadErrors();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

import { computeScopeSummary, scopeSummaryPeriods, scopeSummaryFetchDaysBack } from '../engine/trend-report.js';

const dayOf = r => r.date.toISOString().slice(0, 10);
function seedLive({ withLedger }) {
  __fakeConfig.qsr_daily_activity_rollup = {
    rows: [
      ...FIX.rollup2026.map(([loc, dt, product_sales, transactions]) => ({ loc, dt, product_sales, transactions })),
      ...FIX.rollup2025.map(([loc, dt, product_sales, transactions]) => ({ loc, dt, product_sales, transactions })),
    ],
  };
  __fakeConfig.qsr_daily_activity = { rows: [] };
  __fakeConfig.lifelenz_dar = { rows: [] };
  // post-pause tail: one dar_rows row per store-day carrying the day total (dar_rows matched the report there)
  __fakeConfig.dar_rows = { rows: FIX.tailOps.map(([loc, date, sales, gc]) => ({ loc, date, hour: '12:00', sales, gc })) };
  __fakeConfig.sales_ledger_daily = { rows: withLedger ? FIX.ledger.map(([loc, date, all_net_sales, gc]) => ({ loc, date, all_net_sales, gc })) : [] };
}
const ALL_LOCS = [...new Set(FIX.rollup2026.map(r => String(parseInt(r[0], 10))))];
const compsFor = async () => {
  const rows = await loadQsrActSummary(scopeSummaryFetchDaysBack('2026-12-14'), {});
  const act = rows.map(r => ({ loc: r.loc, date: r.date, sales: r.sales, gc: r.gc }));
  const out = computeScopeSummary({}, act, ALL_LOCS, scopeSummaryPeriods('2026-12-14'));
  const g = k => out.find(p => p.key === k);
  return { rows, nov: g('m-2026-11'), dec: g('mtd') };
};

describe('Operations Report Nov/Dec 1-14 all-stores comps through loadQsrActSummary -> computeScopeSummary', () => {
  it('before (no ledger): the DAR outliers leave Nov Sales +2.375% / GC -1.339% off the report (+2.42 / -1.30)', async () => {
    seedLive({ withLedger: false });
    const { nov } = await compsFor();
    expect(nov.salesComp.all.pct * 100).toBeCloseTo(2.375, 2);
    expect(nov.gcComp.all.pct * 100).toBeCloseTo(-1.339, 2);
  });
  it('after: Nov GC total equals the report\'s 834,098 exactly, Nov Sales total within $300 of its $9,134,326; comps +2.4x% / -1.29x% (LY basis is the only residual)', async () => {
    seedLive({ withLedger: true });
    const { nov } = await compsFor();
    expect(nov.gcComp.all.cur).toBe(834098);
    expect(Math.abs(nov.salesComp.all.cur - 9134326)).toBeLessThan(300);
    // report: +2.42% / -1.30% on ITS LY column ($8,918,531 / 845,046); the app's LY is the 2025 rollup ($8,918,764 / 845,019)
    expect(nov.gcComp.all.pct * 100).toBeCloseTo(-1.292, 2);
    expect(Math.abs(nov.salesComp.all.pct * 100 - 2.42)).toBeLessThan(0.01);
  });
  it('Dec 1-14 is on the report: with closed store 18213 dropped (owner 2026-12-16) the all-stores comp is +6.33 / +2.01 on the 2025 rollup LY (the owner\'s +6.36 / +2.02 needs the settled LY overlay, tested in dispatch-trends-ops-report-match-2026-12-16)', async () => {
    seedLive({ withLedger: true });
    const { dec } = await compsFor();
    // Was +4.20 / -0.25 while the closed store's last-year December dollars stayed in the denominator (18213 is passed here as an
    // ACTIVE loc but its lifecycle closes it 2026-11-10, so computeScopeSummary now leaves it out of December).
    expect(dec.salesComp.all.pct * 100).toBeCloseTo(6.33, 1);
    expect(dec.gcComp.all.pct * 100).toBeCloseTo(2.01, 1);
  });
});

describe('the four measured outlier store-days', () => {
  const OUT = [['5985', '2026-11-11'], ['5985', '2026-11-12'], ['5985', '2026-11-13'], ['44689', '2026-11-16']];
  it('GC becomes the report\'s STW GC exactly; sales within 0.7% of the report\'s Product Sales (was 11-24% off); flagged with its source', async () => {
    seedLive({ withLedger: true });
    const { rows } = await compsFor();
    for (const [loc, d] of OUT) {
      const r = rows.find(x => x.loc === loc && dayOf(x) === d);
      const [prod, gc] = FIX.ops[loc + '|' + d];
      expect(r.gc, loc + d).toBe(gc);
      expect(r.txns).toBe(gc);
      expect(Math.abs(r.sales / prod - 1), loc + d).toBeLessThan(0.007);
      expect(r.reconciled.src).toBe('sales_ledger_daily');
      expect(r.reconciled.darGc).not.toBe(gc);
    }
  });
  it('every OTHER store-day is byte-for-byte what the DAR said (no row without a >2% GC deviation is touched)', async () => {
    seedLive({ withLedger: true });
    const { rows } = await compsFor();
    const touched = rows.filter(r => r.reconciled).map(r => r.loc + '|' + dayOf(r)).sort();
    expect(touched).toEqual(['44689|2026-11-16', '5985|2026-11-11', '5985|2026-11-12', '5985|2026-11-13']);
    const base = FIX.rollup2026.find(r => String(parseInt(r[0], 10)) === '3708' && r[1] === '2026-11-05');
    const mine = rows.find(r => r.loc === '3708' && dayOf(r) === '2026-11-05');
    expect(mine.sales).toBe(base[2]); expect(mine.gc).toBe(base[3]);
  });
  it('a failed ledger read leaves the DAR rows untouched, raises NO data-error banner, and only console.warns', async () => {
    seedLive({ withLedger: true });
    __fakeConfig.sales_ledger_daily.fail = true;
    const { rows } = await compsFor();
    expect(rows.filter(r => r.reconciled).length).toBe(0);
    expect(dataLoadErrors().filter(e => /ledger/i.test(e.label || ''))).toEqual([]);
    expect(console.warn.mock.calls.some(c => /day-total reconcile: sales_ledger_daily read failed/.test(String(c[0])))).toBe(true);
  });
  it('PARTIAL guard: ledger page 1 reads fine but page 2 fails -> nothing is reconciled (page 1 alone would reconcile the Nov outliers), no banner', async () => {
    seedLive({ withLedger: true });
    expect(FIX.ledger.length).toBeGreaterThan(1000);
    __fakeConfig.sales_ledger_daily.failAtOffset = 1000;
    const { rows } = await compsFor();
    expect(rows.filter(r => r.reconciled).length).toBe(0);
    expect(dataLoadErrors().filter(e => /ledger/i.test(e.label || ''))).toEqual([]);
    expect(console.warn.mock.calls.some(c => /day-total reconcile: sales_ledger_daily read failed/.test(String(c[0])))).toBe(true);
  });
  it('EMPTY-ledger guard (distinct): a ledger that reads fine but has no rows is a silent no-op -- no warn, no banner, nothing reconciled', async () => {
    seedLive({ withLedger: false });
    const { rows } = await compsFor();
    expect(rows.filter(r => r.reconciled).length).toBe(0);
    expect(console.warn.mock.calls.some(c => /day-total reconcile/.test(String(c[0])))).toBe(false);   // empty ledger: no warn of ANY reconcile kind
    expect(dataLoadErrors().length).toBe(0);
  });
  it('open-day behaviour through the loader: a deviating store-day on/after yesterday-UTC (Dec 14 at the pinned 2026-12-15 clock) is left on the DAR; the same deviation on Dec 13 is reconciled', async () => {
    seedLive({ withLedger: true });
    const halve = new Set(['3708|2026-12-13', '3708|2026-12-14']);
    __fakeConfig.dar_rows.rows = __fakeConfig.dar_rows.rows.map(r => (halve.has(String(parseInt(r.loc, 10)) + '|' + r.date) ? { ...r, sales: r.sales / 2, gc: Math.round(r.gc / 2) } : r));
    const { rows } = await compsFor();
    const d13 = rows.find(r => r.loc === '3708' && dayOf(r) === '2026-12-13');
    const d14 = rows.find(r => r.loc === '3708' && dayOf(r) === '2026-12-14');
    expect(d13.reconciled).toBeTruthy();
    expect(d13.gc).toBe(FIX.tailOps.find(r => r[0] === '3708' && r[1] === '2026-12-13')[3]);
    expect(d14.reconciled).toBeUndefined();
    expect(d14.gc).toBe(Math.round(FIX.tailOps.find(r => r[0] === '3708' && r[1] === '2026-12-14')[3] / 2));
  });
  it('a reconciled day: allNetSales is the EXACT ledger net (not the estimated product sales) and tpph is null, while a normal day keeps txns / actHrs', async () => {
    const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
    __fakeConfig.qsr_daily_activity_rollup = { rows: days.map((dt, i) => ({ loc: '0000007', dt, product_sales: i === 5 ? 500 : 980, transactions: i === 5 ? 50 : 100, actual_punched_hours: 20 })) };
    __fakeConfig.qsr_daily_activity = { rows: [] }; __fakeConfig.lifelenz_dar = { rows: [] }; __fakeConfig.dar_rows = { rows: [] };
    __fakeConfig.sales_ledger_daily = { rows: days.map(date => ({ loc: '0000007', date, all_net_sales: 1000, gc: 100 })) };
    const rows = await loadQsrActSummary(400, {});
    const bad = rows.find(r => dayOf(r) === '2026-11-06'), ok = rows.find(r => dayOf(r) === '2026-11-01');
    expect(bad.reconciled).toBeTruthy();
    expect(bad.allNetSales).toBe(1000);
    expect(bad.sales).toBeCloseTo(980, 6);
    expect(bad.gc).toBe(100);
    expect(bad.tpph).toBeNull();
    expect(ok.tpph).toBeCloseTo(100 / 20, 6);
  });
});

describe('reconcileActDaysWithLedger (pure)', () => {
  const mk = (loc, date, sales, gc) => ({ loc, date: new Date(date + 'T00:00:00Z'), sales, allNetSales: sales, gc, txns: gc });
  const led = (loc, date, net, gc) => ({ loc, date, all_net_sales: net, gc });
  const healthy = Array.from({ length: 5 }, (_, i) => `2026-11-0${i + 1}`);
  const rows = () => [...healthy.map(d => mk('7', d, 980, 100)), mk('7', '2026-11-08', 500, 50)];
  const ledger = () => [...healthy.map(d => led('7', d, 1000, 100)), led('7', '2026-11-08', 1000, 100)];
  it('a store-day whose GC deviates >2% takes the ledger GC and net x the store\'s own healthy-day ratio', () => {
    const out = reconcileActDaysWithLedger(rows(), ledger());
    const r = out.find(x => x.date.toISOString().slice(0, 10) === '2026-11-08');
    expect(r.gc).toBe(100); expect(r.sales).toBeCloseTo(980, 6); expect(r.reconciled.ratioBasis).toBe('store');
  });
  it('a deviation under the 2% tolerance is left alone (ledger/DAR rounding is not an error)', () => {
    const rs = rows(); rs[5] = mk('7', '2026-11-08', 975, 99);   // 1% off on GC
    const out = reconcileActDaysWithLedger(rs, ledger());
    expect(out[5].reconciled).toBeUndefined(); expect(out[5].gc).toBe(99);
    expect(ACT_LEDGER_GC_TOLERANCE).toBe(0.02);
  });
  it('a store with fewer than 3 healthy days borrows the district median ratio, and says so', () => {
    const rs = [...rows(), mk('9', '2026-11-08', 100, 10)];
    const lg = [...ledger(), led('9', '2026-11-08', 500, 50)];
    const out = reconcileActDaysWithLedger(rs, lg);
    const r = out.find(x => x.loc === '9');
    expect(r.reconciled.ratioBasis).toBe('district'); expect(r.sales).toBeCloseTo(500 * 0.98, 6);
  });
  it('closed days only: the day on/after `closedBefore` and days with no ledger row are never touched', () => {
    const out = reconcileActDaysWithLedger(rows(), ledger(), { closedBefore: '2026-11-08' });
    expect(out[5].reconciled).toBeUndefined();
    expect(reconcileActDaysWithLedger(rows(), [])[5].gc).toBe(50);
  });
});
