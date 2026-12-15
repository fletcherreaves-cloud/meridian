// @vitest-environment happy-dom
// @ts-nocheck
// Owner approval (Pass decision dec-trends-comp-store-basis-2026-12-15): Performance Trends'
// Sales/GC comps HEADLINE comparable stores only; the all-stores comp stays as a labeled second
// line so it still ties to the Operations Report. Labor %/FOB % are untouched.
//
// Ground truth is the owner's own Operations Report workbooks (Sales tab: Product Sales, Product
// Sales LY, STW GC, STW GC LY per store per day), committed as a compact fixture. Workbook-derived
// matched-day figures: Nov +0.20% sales / -3.26% GC, Dec 1-14 +1.41% / -2.86%; all-stores Nov
// +2.42% / -1.30%, Dec 1-14 +4.22% / -0.23%.
// NOTE on the fixture: the workbook carries QSRSoft's own LY column, not 2025 rows, so each LY value
// is placed on the same calendar date one year back -- this proves the RULE and the wiring through
// the real engine + panel, not that live 2025 rows equal QSRSoft's LY (live may land slightly off).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fixture from './fixtures/trends-comp-opsreport-nov-dec-2026.json';
import {
  periodComparableComp, periodRealComp, computeScopeSummary, fmtCompPct, allStoresCompLine, shiftYearBack,
} from '../engine/trend-report.js';

// ── fixture -> actRows (the row shape loadQsrActSummary hands the panel: {loc,date,sales,gc}) ──
const ACT_ROWS = [];
for (const [loc, date, ps, psLY, gc, gcLY] of fixture.rows) {
  ACT_ROWS.push({ loc, date, sales: ps, gc });
  if (psLY > 0 || gcLY > 0) ACT_ROWS.push({ loc, date: shiftYearBack(date), sales: psLY || 0, gc: gcLY || 0 });
}
const ALL_LOCS = [...new Set(fixture.rows.map(r => r[0]))];
const NOV = { key: 'nov', label: 'Nov 2026', s: '2026-11-01', e: '2026-11-30' };
const DEC = { key: 'dec', label: 'Dec (MTD - 14 Days)', s: '2026-12-01', e: '2026-12-14' };

describe('periodComparableComp -- the definition, on a hand-computable case', () => {
  const range = { s: '2026-08-01', e: '2026-08-02' };
  const rows = [
    // A: trades both years, both days.
    { loc: 'A', date: '2026-08-01', sales: 110, gc: 11 }, { loc: 'A', date: '2026-08-02', sales: 110, gc: 11 },
    { loc: 'A', date: '2025-08-01', sales: 100, gc: 10 }, { loc: 'A', date: '2025-08-02', sales: 100, gc: 10 },
    // N: new store, current only -- no last-year base at all.
    { loc: 'N', date: '2026-08-01', sales: 500, gc: 50 }, { loc: 'N', date: '2026-08-02', sales: 500, gc: 50 },
    // C: closed store -- last-year dollars, current day is 0 (closed) -> drops out, not a -100% drag.
    { loc: 'C', date: '2026-08-01', sales: 0, gc: 0 }, { loc: 'C', date: '2025-08-01', sales: 300, gc: 30 },
    { loc: 'C', date: '2025-08-02', sales: 300, gc: 30 },
    // P: partial -- day 1 has an LY twin, day 2 does not (counts for day 1 only).
    { loc: 'P', date: '2026-08-01', sales: 220, gc: 22 }, { loc: 'P', date: '2026-08-02', sales: 220, gc: 22 },
    { loc: 'P', date: '2025-08-01', sales: 200, gc: 20 },
  ];
  const locs = ['A', 'N', 'C', 'P'];

  it('headline counts only store-days with real data on BOTH sides; both legs share the same days', () => {
    const c = periodComparableComp(rows, locs, range, 'sales');
    expect(c.days).toBe(3); // A x2 + P x1
    expect(c.cur).toBe(110 + 110 + 220);
    expect(c.ly).toBe(100 + 100 + 200);
    expect(c.pct).toBeCloseTo(440 / 400 - 1, 10);
    expect(c.stores).toBe(2);
  });

  it('names who was left out and why: new store (no LY), closed store (no current)', () => {
    const c = periodComparableComp(rows, locs, range, 'sales');
    expect(c.noLyLocs).toEqual(['N']);
    expect(c.noCurLocs).toEqual(['C']);
    expect(c.excludedDays).toBe(3); // N x2 + P day 2
    expect(c.excludedCur).toBe(500 + 500 + 220);
  });

  it('the all-stores comp is exactly periodRealComp (unchanged), and differs from the headline', () => {
    const c = periodComparableComp(rows, locs, range, 'sales');
    expect(c.all).toEqual(periodRealComp(rows, locs, range, 'sales'));
    expect(c.all.pct).not.toBeCloseTo(c.pct, 3);
  });

  it('a closed store still counts for the days it traded (in-window days are never dropped)', () => {
    const live = [
      { loc: 'C', date: '2026-08-01', sales: 90, gc: 9 }, { loc: 'C', date: '2026-08-02', sales: 0, gc: 0 },
      { loc: 'C', date: '2025-08-01', sales: 100, gc: 10 }, { loc: 'C', date: '2025-08-02', sales: 100, gc: 10 },
    ];
    const c = periodComparableComp(live, ['C'], range, 'sales');
    expect(c.days).toBe(1);
    expect(c.cur).toBe(90); expect(c.ly).toBe(100);
    expect(c.noCurLocs).toEqual([]); // it traded in-window, so it is not "no sales this year"
  });

  it('GC is evaluated on its own field -- a sales-only day does not count for GC', () => {
    const r = [
      { loc: 'A', date: '2026-08-01', sales: 100, gc: 0 }, { loc: 'A', date: '2025-08-01', sales: 100, gc: 10 },
    ];
    expect(periodComparableComp(r, ['A'], { s: '2026-08-01', e: '2026-08-01' }, 'gc').pct).toBeNull();
    expect(periodComparableComp(r, ['A'], { s: '2026-08-01', e: '2026-08-01' }, 'sales').pct).toBeCloseTo(0, 10);
  });

  it('honestly null (never a fabricated 0%) when no store-day is comparable', () => {
    const r = [{ loc: 'N', date: '2026-08-01', sales: 500, gc: 50 }];
    const c = periodComparableComp(r, ['N'], { s: '2026-08-01', e: '2026-08-01' }, 'sales');
    expect(c.pct).toBeNull();
    expect(c.noLyLocs).toEqual(['N']);
  });

  it('fmtCompPct signs the number; allStoresCompLine says why the two lines differ', () => {
    expect(fmtCompPct(0.002)).toBe('+0.20%');
    expect(fmtCompPct(-0.0326)).toBe('-3.26%');
    expect(fmtCompPct(null)).toBe('—');
    const c = periodComparableComp(rows, locs, range, 'sales');
    expect(allStoresCompLine(c)).toMatch(/^All stores \(incl\. 1 without last-year, 1 with no sales this year\): [+-]\d/);
  });
});

describe('owner Operations Report workbooks -- the engine against the workbook-derived figures', () => {
  const pct = x => Math.round(x * 10000) / 100;
  it('Nov 2026: comparable +0.20% sales / -3.26% GC; all stores +2.42% / -1.30%', () => {
    const [row] = computeScopeSummary({}, ACT_ROWS, ALL_LOCS, [NOV]);
    expect(pct(row.salesPct)).toBe(0.2);
    expect(pct(row.gcPct)).toBe(-3.26);
    expect(pct(row.salesAllPct)).toBe(2.42);
    expect(pct(row.gcAllPct)).toBe(-1.3);
    expect(row.salesComp.noLyLocs).toEqual(['43701', '44689']);
    expect(row.salesAllLine).toBe('All stores (incl. 2 without last-year): +2.42%');
  });
  it('Dec 1-14: comparable +1.41% sales / -2.86% GC; all stores +4.22% / -0.23%', () => {
    const [row] = computeScopeSummary({}, ACT_ROWS, ALL_LOCS, [DEC]);
    expect(pct(row.salesPct)).toBe(1.41);
    expect(pct(row.gcPct)).toBe(-2.86);
    expect(pct(row.salesAllPct)).toBe(4.22);
    expect(pct(row.gcAllPct)).toBe(-0.23);
    // ~$216K of December current sales has no last-year base (the 2.8-pt gap).
    expect(Math.round(row.salesComp.excludedCur / 1000)).toBe(216);
    // old Lindsay (closed 2026-11-10) has last-year dollars and no current sales in December.
    expect(row.salesComp.noCurLocs).toEqual(['18213']);
    expect(row.salesAllLine).toBe('All stores (incl. 2 without last-year, 1 with no sales this year): +4.22%');
  });
  it('OK / FL scopes use the same rule on their own store lists', () => {
    const fl = ['35242', '38609', '43701', '10915', '31357', '10422', '13113'];
    const flRows = ACT_ROWS.filter(r => fl.includes(r.loc));
    const [row] = computeScopeSummary({}, flRows, fl.filter(l => ALL_LOCS.includes(l)), [DEC]);
    expect(row.salesComp.noLyLocs).toContain('43701');
    expect(row.salesPct).not.toBeCloseTo(row.salesAllPct, 3);
  });
});

// ── Real panel render: Email Summary through the actual view ────────────────────────────────
vi.mock('../utils/print-html.js', () => ({ printHtml: vi.fn() }));
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadQsrActSummary: vi.fn().mockImplementation(() => Promise.resolve(ACT_ROWS)),
  loadOpsLaborSummary: vi.fn().mockResolvedValue([]),
  loadQsrFob: vi.fn().mockResolvedValue([]),
  loadOpsCashSheet: vi.fn().mockResolvedValue([]),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { TrendReportPanel } = await import('../views/trend-report.js');

describe('TrendReportPanel Email Summary -- headline is the comparable comp, all-stores is the labeled second line', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0)); // last closed business day = Dec 14
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  // What App.js really passes since the active-roster change (Duet card 5): `stores` is the ACTIVE roster -- 18213
  // (closed 2026-11-10) is NOT in it -- and the closed store rides along separately as `closedLocs`.
  const ACTIVE_STORES = ALL_LOCS.filter(l => l !== '18213').map(loc => ({ loc }));
  async function openSummary(props = { stores: ACTIVE_STORES, closedLocs: ['18213'] }) {
    await act(async () => {
      root.render(React.createElement(TrendReportPanel, { ds: {}, onClose: () => {}, ...props }));
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }
  const rowCells = (label) => {
    const tr = [...container.querySelectorAll('tbody tr')].find(t => t.querySelector('td')?.textContent === label);
    return tr ? [...tr.querySelectorAll('td')].map(td => td.textContent) : null;
  };

  it('Combined Nov row: Sales comp +0.20% with "All stores (incl. 2 without last-year): +2.42%" beneath; GC -3.26%', async () => {
    await openSummary();
    const nov = rowCells('Nov 2026');
    expect(nov).toBeTruthy();
    expect(nov[1]).toContain('+0.20%');
    expect(nov[1]).toContain('All stores (incl. 2 without last-year): +2.42%');
    expect(nov[2]).toContain('-3.26%');
    expect(nov[2]).toContain('All stores (incl. 2 without last-year): -1.30%');
  });

  it('Combined Dec MTD row: +1.41% / -2.86% headline, +4.22% / -0.23% all-stores', async () => {
    await openSummary();
    const dec = rowCells('Dec (MTD - 14 Days)');
    expect(dec[1]).toContain('+1.41%');
    expect(dec[1]).toContain('+4.22%');
    expect(dec[2]).toContain('-2.86%');
    expect(dec[2]).toContain('-0.23%');
  });

  it('says in plain words what the comp means, and keeps Labor/FOB columns (no all-stores line there)', async () => {
    await openSummary();
    expect(container.textContent).toContain('same-store');
    expect(container.textContent).toContain('without a last-year base');
    const headers = [...container.querySelectorAll('thead th')].map(t => t.textContent);
    expect(headers).toEqual(expect.arrayContaining(['Sales comp', 'GC comp', 'Labor', 'FOB']));
    const nov = rowCells('Nov 2026');
    expect(nov[3]).not.toContain('All stores');
    expect(nov[4]).not.toContain('All stores');
  });
});

describe('card 5 review -- Trends keeps tying to the Operations Report when `stores` is the ACTIVE roster', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });
  const ACTIVE = ALL_LOCS.filter(l => l !== '18213').map(loc => ({ loc }));
  async function open(props) {
    await act(async () => { root.render(React.createElement(TrendReportPanel, { ds: {}, onClose: () => {}, ...props })); for (let i = 0; i < 4; i++) await Promise.resolve(); });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    const cells = label => { const tr = [...container.querySelectorAll('tbody tr')].find(t => t.querySelector('td')?.textContent === label); return tr ? [...tr.querySelectorAll('td')].map(td => td.textContent) : null; };
    return { nov: cells('Nov 2026'), dec: cells('Dec (MTD - 14 Days)') };
  }
  it('active `stores` (no 18213) + closedLocs -> all-stores line still +2.42% (Nov) / +4.22% (Dec) with the "no sales this year" annotation', async () => {
    const { nov, dec } = await open({ stores: ACTIVE, closedLocs: ['18213'] });
    expect(nov[1]).toContain('+0.20%');
    expect(nov[1]).toContain('+2.42%');
    expect(dec[1]).toContain('+1.41%');
    expect(dec[1]).toContain('+4.22%');
    expect(dec[1]).toContain('1 with no sales this year');
  });
  it('control (the bug): the same active `stores` WITHOUT closedLocs drifts the all-stores line to +3.80% / +6.36%; the comparable headline barely moves', async () => {
    const { nov, dec } = await open({ stores: ACTIVE, closedLocs: [] });
    expect(nov[1]).toMatch(/\+0\.(19|20)%/);
    expect(nov[1]).toContain('+3.80%');
    expect(dec[1]).toMatch(/\+1\.4\d%/);
    expect(dec[1]).toContain('+6.36%');
  });
  it('the comp note no longer claims it "ties" to the Operations Report unconditionally', async () => {
    await open({ stores: ACTIVE, closedLocs: ['18213'] });
    expect(container.textContent).toContain('matches the Operations Report sales/guest-count totals when the same stores and days are included');
    expect(container.textContent).not.toContain('and ties to the Operations Report');
  });
});
