// @vitest-environment happy-dom
// @ts-nocheck
// Startup audit lever 5 (2026-12-18): vs-ly.js indexes each source ONCE per array identity and memoizes matchedVsLY/autoFirstDaily on array identities +
// loc/range/kind; metric-source.js's per-source day index is keyed on array identity too (it used to live on the ds object and was rebuilt on every setDs).
// Reference = the uncached 6.255 implementation, frozen in fixtures/vs-ly-uncached-reference-6.255.js.
import { describe, it, expect, beforeEach } from 'vitest';
import * as VL from '../engine/vs-ly.js';
import * as REF from './fixtures/vs-ly-uncached-reference-6.255.js';
import { metricDaily } from '../engine/metric-source.js';

const day = (iso) => new Date(iso + 'T00:00:00');
const iso = (d) => d.toISOString().slice(0, 10);
const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
// A row whose `date` getter counts reads: a cache hit must read ZERO dates of an already-indexed array.
function counted(row, counter) { const d = row.date; delete row.date; Object.defineProperty(row, 'date', { get() { counter.n++; return d; }, enumerable: true }); return row; }
beforeEach(() => VL._resetVsLyCachesForTests());

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function randomDs(seed, today) {
  const r = rng(seed), locs = ['3708', '5183', '10034', '44689'];
  const mk = () => [];
  const ds = { qsrActSummaryRows: mk(), qsrActLyRows: mk(), salesLedgerRows: mk(), lifelenzDarDailyRows: mk(), laborRows: mk(), darManualDailyRows: mk() };
  for (const loc of locs) for (let i = 0; i < 400; i++) {
    const d = add(today, -i), dly = add(today, -i - 364);
    if (r() < 0.8) ds.qsrActSummaryRows.push({ loc, date: day(d), sales: r() < 0.1 ? 0 : 3000 + r() * 4000, gc: 300 + r() * 200, lySales: r() < 0.3 ? 2800 + r() * 3000 : 0, lyGc: 280 + r() * 100 });
    if (r() < 0.3) ds.qsrActLyRows.push({ loc, date: day(dly), sales: 2500 + r() * 3000, gc: 250 + r() * 120 });
    if (r() < 0.5) ds.salesLedgerRows.push({ loc, date: day(d), allNetSales: 3000 + r() * 3000, gc: 300 + r() * 100, allNetSalesLY: r() < 0.5 ? 2900 + r() * 2000 : 0 });
    if (r() < 0.5) ds.lifelenzDarDailyRows.push({ loc: r() < 0.5 ? '000' + loc : loc, dt: d, hours: r() < 0.8 ? 24 : 10, netSales: 3000 + r() * 3000, transactions: 300 + r() * 100 });
    if (r() < 0.6) ds.laborRows.push({ loc, date: day(d), sales: 3000 + r() * 3000, gc: 250 + r() * 120 });
    if (r() < 0.4) ds.darManualDailyRows.push({ loc, date: day(d), sales: 3000 + r() * 3000, gc: 300 + r() * 100 });
  }
  // an OPEN business day: today's row is partial in every source
  ds.qsrActSummaryRows.push({ loc: '3708', date: day(today), sales: 120, gc: 9 });
  ds.laborRows.push({ loc: '3708', date: day(today), sales: 90, gc: 7 });
  // padded duplicates for the plain sources (never match the unpadded query -- must not leak in)
  ds.qsrActSummaryRows.push({ loc: '0003708', date: day(add(today, -3)), sales: 99999, gc: 9999 });
  return ds;
}

describe('(1) equals the uncached function over randomized row sets', () => {
  for (const seed of [1, 2, 3, 4]) it(`seed ${seed}: matchedVsLY, autoFirstDaily, autoFirstTotal, lyQuality, firstRealTradingDate`, () => {
    const today = '2026-12-18', ds = randomDs(seed, today);
    const ranges = [{ s: add(today, -6), e: today }, { s: day(add(today, -27)), e: day(add(today, -1)) }, { s: add(today, -90), e: add(today, -60) }];
    for (const range of ranges) for (const kind of ['sales', 'gc']) {
      for (const locs of [['3708'], ['5183', '10034'], ['3708', '5183', '10034', '44689'], '44689']) {
        expect(VL.matchedVsLY(ds, locs, range, kind)).toEqual(REF.matchedVsLY(ds, locs, range, kind));
        expect(VL.matchedVsLY(ds, locs, range, kind)).toEqual(REF.matchedVsLY(ds, locs, range, kind));   // and again, from the memo
      }
      for (const loc of ['3708', '5183', '10034', '44689', '99999']) {
        expect(VL.autoFirstDaily(ds, loc, range, kind)).toEqual(REF.autoFirstDaily(ds, loc, range, kind));
        expect(VL.autoFirstTotal(ds, loc, range, kind)).toEqual(REF.autoFirstTotal(ds, loc, range, kind));
        expect(VL.lyQuality(ds, loc, range)).toEqual(REF.lyQuality(ds, loc, range));
        expect(VL.firstRealTradingDate(ds, loc)).toEqual(REF.firstRealTradingDate(ds, loc));
      }
    }
  });
});

describe('(2) identical calls compute once; changed sources recompute; untouched sources keep their index', () => {
  const build = () => {
    const c = { act: { n: 0 }, labor: { n: 0 } };
    const ds = {
      qsrActSummaryRows: [counted({ loc: '3708', date: day('2026-12-10'), sales: 1000, gc: 100, lySales: 900 }, c.act), counted({ loc: '3708', date: day('2026-12-11'), sales: 1100, gc: 110, lySales: 950 }, c.act)],
      laborRows: [counted({ loc: '3708', date: day('2026-12-12'), sales: 1200, gc: 120 }, c.labor)],
    };
    return { c, ds };
  };
  const range = { s: '2026-12-01', e: '2026-12-15' };
  it('repeated identical calls (same or copied ds) read the rows once', () => {
    const { c, ds } = build();
    const a = VL.matchedVsLY(ds, ['3708'], range, 'sales');
    const reads = c.act.n + c.labor.n; expect(reads).toBeGreaterThan(0);
    const b = VL.matchedVsLY(ds, ['3708'], range, 'sales');
    const copy = { ...ds, other: 1 };
    const d = VL.matchedVsLY(copy, ['3708'], range, 'sales');
    expect(c.act.n + c.labor.n).toBe(reads);
    expect(b).toEqual(a); expect(d).toEqual(a);
    expect(b).not.toBe(a);                                        // callers never share the memoized object
    b.flagged.push({ x: 1 }); expect(VL.matchedVsLY(ds, ['3708'], range, 'sales').flagged).toEqual(a.flagged);
  });
  it('a NEW array for a changed source recomputes (no stale result); the untouched source is not re-read', () => {
    const { c, ds } = build();
    const a = VL.matchedVsLY(ds, ['3708'], range, 'sales');
    const actReads = c.act.n;
    const laborReads = c.labor.n;
    const ds2 = { ...ds, laborRows: [counted({ loc: '3708', date: day('2026-12-12'), sales: 5555, gc: 120 }, c.labor)] };
    const a2 = VL.autoFirstDaily(ds2, '3708', range, 'sales');
    expect(a2.curByDate['2026-12-12']).toBe(5555);                 // changed source seen
    expect(c.labor.n).toBeGreaterThan(laborReads);                 // changed source re-indexed
    expect(c.act.n).toBe(actReads);                                // untouched source kept its index across the ds copy
    expect(VL.autoFirstDaily(ds, '3708', range, 'sales').curByDate['2026-12-12']).toBe(1200);   // the OLD ds still answers with ITS rows
  });
  it('in-place push / splice on a source array is detected (length/last-row guard)', () => {
    const { c, ds } = build();
    expect(VL.autoFirstDaily(ds, '3708', range, 'sales').curByDate['2026-12-13']).toBeUndefined();
    ds.laborRows.push({ loc: '3708', date: day('2026-12-13'), sales: 777, gc: 1 });
    expect(VL.autoFirstDaily(ds, '3708', range, 'sales').curByDate['2026-12-13']).toBe(777);
    ds.laborRows.splice(0, 1);
    expect(VL.autoFirstDaily(ds, '3708', range, 'sales').curByDate['2026-12-12']).toBeUndefined();
  });
  it('the result memo is bounded', () => {
    const { ds } = build();
    for (let i = 0; i < 1800; i++) VL.autoFirstDaily(ds, '3708', { s: add('2026-12-01', -i), e: add('2026-12-15', -i) }, 'sales');
    expect(VL._vsLyMemoSize()).toBeLessThanOrEqual(1500);
  });
});

describe('(3) metric-source day index keyed on array identity', () => {
  it('an untouched source keeps its index across ds copies; a new array is re-indexed; values are unchanged', () => {
    const c = { g: { n: 0 }, c: { n: 0 } };
    const glimpse = [counted({ loc: '3708', date: day('2026-12-10'), empMealAmt: 5 }, c.g)];
    const ctrl = [counted({ loc: '3708', date: day('2026-12-10'), empMealAmt: 9, manualRefAmt: 2 }, c.c)];
    const ds1 = { glimpseRows: glimpse, ctrlRows: ctrl };
    expect(metricDaily(ds1, '3708', day('2026-12-10'), 'empMealAmt')).toBe(5);
    const gReads = c.g.n, cReads = c.c.n;
    expect(gReads).toBeGreaterThan(0);
    const ds2 = { ...ds1, somethingElse: [1] };                    // a "setDs" copy
    expect(metricDaily(ds2, '3708', day('2026-12-10'), 'empMealAmt')).toBe(5);
    expect(c.g.n).toBe(gReads);                                    // not re-indexed
    const ds3 = { ...ds1, glimpseRows: [{ loc: '3708', date: day('2026-12-10'), empMealAmt: 8 }] };
    expect(metricDaily(ds3, '3708', day('2026-12-10'), 'empMealAmt')).toBe(8);   // changed source re-indexed -> fresh value
    expect(metricDaily(ds1, '3708', day('2026-12-10'), 'empMealAmt')).toBe(5);
    ctrl.push({ loc: '3708', date: day('2026-12-11'), empMealAmt: 4 });           // in-place push: guard drops the stale entry
    expect(metricDaily({ glimpseRows: [], ctrlRows: ctrl }, '3708', day('2026-12-11'), 'empMealAmt')).toBe(4);
  });
});
