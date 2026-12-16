// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-16: "on performance trends, i need to know what i am missing on the numbers not matching ...
// Make it match please. You actually have the data to do so."  The owner's own table (what QSRSoft / the Operations
// Report show) is the ground truth for all 24 Sales/GC cells below.
//
// The fixture is LIVE rows measured 2026-12-16 (service-role reads; see the file's own `note`): the Operations Report
// Sales sheet (ops_sales_daily), the QSRSoft API sales mix (qsr_sales_mix), and -- as competing rows that DISAGREE with
// them -- the DAR stream the Email Summary got before this change (qsr_daily_activity_rollup + the LifeLenz tail).
// Every assertion goes through the real consumer (computeScopeSummary / the rendered panel) and fails on revert:
// without the settled overlay the same stream reads Nov -7.47% / Dec -10.72%.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fx from './fixtures/trends-ops-settled-2026-12-16.json';
import { computeScopeSummary, scopeSummaryPeriods, applySettledRows, lyAlignments, fmtCompPct } from '../engine/trend-report.js';
import { lyBasisForRange, lyDateFor, lyRangeFor } from '../engine/trading-days.js';
import { INV_ORG_COORDS } from '../constants.js';

const DAR = fx.dar.map(([loc, date, sales, gc]) => ({ loc, date, sales, gc }));
const SETTLED = {
  ops: fx.ops.map(([loc, date, sales, salesLy, gc, gcLy]) => ({ loc, date, sales, salesLy, gc, gcLy })),
  mix: fx.mix.map(([loc, date, sales, salesLy, gc, gcLy]) => ({ loc, date, sales, salesLy, gc, gcLy })),
};
const ALL = [...new Set([...fx.dar.map(r => r[0]), ...fx.ops.map(r => r[0])])];
const ACTIVE = ALL.filter(l => l !== '18213');           // App.js passes the ACTIVE roster; the closed store rides in closedLocs
const byState = (a, s) => a.filter(l => (INV_ORG_COORDS[l] || {}).state === s);
const PERIODS = scopeSummaryPeriods('2026-12-14');       // Sep, Oct, Nov, Dec (MTD - 14 Days)

// The owner's table, verbatim: [Sales % vs LY, GC % vs LY].
const OWNER = {
  Combined: [['1.39%', '-2.51%'], ['1.28%', '-4.36%'], ['2.42%', '-1.30%'], ['6.36%', '2.02%']],
  Oklahoma: [['-1.05%', '-4.48%'], ['0.00%', '-5.05%'], ['1.10%', '-2.87%'], ['6.02%', '1.40%']],
  Florida:  [['9.83%', '4.94%'], ['5.62%', '-1.76%'], ['7.09%', '4.68%'], ['7.52%', '4.30%']],
};
const STORES = { Combined: 'Combined', Oklahoma: 'OK', Florida: 'FL' };
const scopeRows = (title, settled = SETTLED) => {
  const locs = title === 'Combined' ? ACTIVE : byState(ACTIVE, STORES[title]);
  const closed = title === 'Florida' ? [] : ['18213'];
  return computeScopeSummary({}, DAR, locs, PERIODS, { closedLocs: closed, settled });
};
const strip = (v) => fmtCompPct(v).replace(/^\+/, '');

describe('Email Summary Sales / GC vs LY -- all 24 cells equal the owner\'s QSRSoft / Operations Report table', () => {
  for (const title of Object.keys(OWNER)) {
    it(`${title}: Sep, Oct, Nov, Dec (MTD - 14 Days) -- Sales and GC to 2 decimals`, () => {
      const rows = scopeRows(title);
      expect(rows.map(r => r.label)).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
      rows.forEach((r, i) => {
        expect([strip(r.salesPct), strip(r.gcPct)], `${title} ${r.label}`).toEqual(OWNER[title][i]);
      });
    });
  }
  it('control (would-fail-on-revert): the same DAR stream with NO settled overlay does not match -- Nov reads -7.47% / Dec -10.72%', () => {
    const rows = scopeRows('Combined', null);
    expect(strip(rows[2].salesPct)).not.toBe('2.42%');
    expect(Math.round(rows[2].salesPct * 10000) / 100).toBe(-7.47);
    expect(Math.round(rows[3].salesPct * 10000) / 100).toBe(-10.72);
  });
});

// Labor % and FOB % (owner: "Labor and FOB are now in scope: match them too (dollar-weighted, never averaged averages)").
// Same overlay: the rate metrics divide by the SAME report sales the comps use, so a DAR glitch/partial day can no longer sit in
// the denominator. Measured through the real engine on live rows (crew labor $, glimpse + ctrl labor %, qsr_fob, fob_rows).
const D = (iso) => new Date(iso + 'T00:00:00');
const RATE_DS = () => ({
  qsrActSummaryRows: DAR.map(r => ({ ...r, date: D(r.date) })),
  opsLaborRows: fx.labor.map(([loc, date, d]) => ({ loc, date: D(date), laborDollar: d, crew_labor_dollars: d })),
  glimpseRows: fx.glimpse.map(([loc, date, laborPct]) => ({ loc, date: D(date), laborPct })),
  ctrlRows: fx.ctrl.map(([loc, date, laborPct]) => ({ loc, date: D(date), laborPct })),
  qsrFobRows: fx.qsrFob.map(([loc, date, prodSalesAmt, compWasteAmt, rawWasteAmt, condimentsAmt, empMgrMealsAmt, statVarianceAmt, unexplainedAmt]) => ({ loc, date, prodSalesAmt, compWasteAmt, rawWasteAmt, condimentsAmt, empMgrMealsAmt, statVarianceAmt, unexplainedAmt })),
  fobRows: fx.fobRows.map(([loc, date, sales, fobPct]) => ({ loc, date, sales, fobPct })),
});
const rateRows = (title, settled = SETTLED) => {
  const locs = title === 'Combined' ? ACTIVE : byState(ACTIVE, STORES[title]);
  return computeScopeSummary(RATE_DS(), DAR, locs, PERIODS, { closedLocs: title === 'Florida' ? [] : ['18213'], settled });
};
const OWNER_RATES = {   // [Labor %, FOB %] per month, the owner's table
  Combined: [[21.78, 4.44], [20.82, 4.26], [21.46, 3.99], [21.03, 3.66]],
  Oklahoma: [[21.37, 4.51], [20.49, 4.40], [21.05, 4.08], [20.61, 3.78]],
  Florida:  [[23.02, 4.23], [21.86, 3.84], [22.82, 3.66], [22.45, 3.24]],
};
describe('Labor % and FOB % against the owner\'s table', () => {
  const p2 = (v) => Math.round(v * 10000) / 100;
  it('FOB Sep and Oct match all 6 cells exactly; Labor Sep matches all 3 exactly', () => {
    for (const title of Object.keys(OWNER_RATES)) {
      const rows = rateRows(title);
      expect(rows.slice(0, 2).map(r => p2(r.fobPct)), `${title} FOB`).toEqual([OWNER_RATES[title][0][1], OWNER_RATES[title][1][1]]);
      expect(p2(rows[0].laborPct), `${title} Sep labor`).toBe(OWNER_RATES[title][0][0]);
    }
  });
  it('the cells that do NOT land exactly are within 0.08 pt (Oct/Nov/Dec labor, Nov/Dec FOB) -- the remainder is data this database does not hold (see the memory file)', () => {
    for (const title of Object.keys(OWNER_RATES)) {
      const rows = rateRows(title);
      rows.forEach((r, i) => {
        expect(Math.abs(p2(r.laborPct) - OWNER_RATES[title][i][0]), `${title} ${r.label} labor ${p2(r.laborPct)}`).toBeLessThanOrEqual(0.08);
        expect(Math.abs(p2(r.fobPct) - OWNER_RATES[title][i][1]), `${title} ${r.label} FOB ${p2(r.fobPct)}`).toBeLessThanOrEqual(0.08);
      });
    }
  });
  it('control (would-fail-on-revert): without the overlay the FOB denominator is the DAR stream and Nov / Dec read 4.23% / 4.31%', () => {
    const rows = rateRows('Combined', null);
    expect(p2(rows[2].fobPct)).toBe(4.23);
    expect(p2(rows[3].fobPct)).toBe(4.31);
    expect(p2(rateRows('Combined')[3].fobPct)).toBe(3.62);
  });
});

describe('store set (owner: "November 18213 closed, so 28 stores org wide and 21 for OK ... December, drop 18213 ... Sep and Oct make sure 44689 not showing")', () => {
  it('Combined 27 / 27 / 28 / 27 and Oklahoma 20 / 20 / 21 / 20 stores trading in Sep / Oct / Nov / Dec', () => {
    expect(scopeRows('Combined').map(r => r.storeCount)).toEqual([27, 27, 28, 27]);
    expect(scopeRows('Oklahoma').map(r => r.storeCount)).toEqual([20, 20, 21, 20]);
  });
  it('44689 (Lindsay, opened 2026-11-16) is not part of Sep or Oct; 18213 is in Nov (traded Nov 1-10) and out of Dec', () => {
    const comb = scopeRows('Combined');
    expect(comb[0].salesComp.noLyLocs).not.toContain('44689');
    expect(comb[1].salesComp.noLyLocs).not.toContain('44689');
    expect(comb[2].salesComp.noLyLocs).toContain('44689');
    // 18213 trades Nov 1-10 (in the November all-stores total) and has no December row of any kind.
    const nov18213 = comb[2].salesComp.all;           // present -> November kept it; the +2.42% above needs it
    expect(nov18213).toBeTruthy();
    expect(comb[3].salesComp.noCurLocs).not.toContain('18213');
  });
  it('18213 IN November moves the Combined comp (3.80% without it) -- so "included" is verified, not assumed', () => {
    const without = computeScopeSummary({}, DAR, ACTIVE, PERIODS, { closedLocs: [], settled: SETTLED });
    expect(strip(without[2].salesPct)).toBe('3.80%');
    expect(strip(scopeRows('Combined')[2].salesPct)).toBe('2.42%');
  });
});

describe('44689 (Lindsay, opened 2026-11-16) with STRAY sales rows in Sep and Oct -- explicitly out of those months, in from its opening month', () => {
  // The live data has no 44689 rows before Nov 6 (zero-filled), so this injects the case the owner worries about: rows that exist.
  const STRAY = [];
  for (const m of ['2026-09', '2026-10']) for (let d = 1; d <= 28; d++) STRAY.push({ loc: '44689', date: `${m}-${String(d).padStart(2, '0')}`, sales: 9000, gc: 800 });
  const withStray = (extra) => computeScopeSummary({}, [...DAR, ...STRAY], ACTIVE, PERIODS, { closedLocs: ['18213'], settled: SETTLED, ...extra });
  it('Sep / Oct Combined still equal the owner\'s table and count 27 stores; Nov counts 28 including 44689', () => {
    const rows = withStray();
    expect([strip(rows[0].salesPct), strip(rows[0].gcPct)]).toEqual(OWNER.Combined[0]);
    expect([strip(rows[1].salesPct), strip(rows[1].gcPct)]).toEqual(OWNER.Combined[1]);
    expect(rows.map(r => r.storeCount)).toEqual([27, 27, 28, 27]);
    expect(rows[2].salesComp.noLyLocs).toContain('44689');
  });
  it('control (fails if the open-date rule is removed): treating 44689 as always open pulls its stray rows into Sep / Oct and moves the comps', () => {
    const rows = withStray({ openDates: { '44689': '1900-01-01' } });
    expect(rows[0].storeCount).toBe(28);
    expect(strip(rows[0].salesPct)).not.toBe(OWNER.Combined[0][0]);
    expect(strip(rows[1].salesPct)).not.toBe(OWNER.Combined[1][0]);
  });
});

describe('where the old numbers came from -- LY alignment is a property of each export, not assumed', () => {
  const chain = new Map();
  for (const r of DAR) chain.set(r.loc + '|' + r.date, r.sales);
  it('ops November LY column = same calendar date; ops December LY column = 364 days back; 18213 November = 364-day', () => {
    const al = lyAlignments(SETTLED.ops, chain);
    expect(al.get('6972|2026-11')).toBe('cal');
    expect(al.get('6972|2026-12')).toBe('t364');
    expect(al.get('18213|2026-11')).toBe('t364');
  });
  it('the 2025 DAR glitch day the table was off by: store 37566 on 2025-12-05 reads $13,926 / 1,190 in the stream, the report\'s own number is $12,973 / 1,111', () => {
    const before = DAR.find(r => r.loc === '37566' && r.date === '2025-12-05');
    expect(Math.round(before.sales)).toBe(13926);
    const settled = applySettledRows(DAR, SETTLED, PERIODS).find(r => r.loc === '37566' && r.date === '2025-12-05');
    expect(Math.round(settled.sales)).toBe(12973);
    expect(settled.gc).toBe(1111);
  });
  it('the 2026 head: store 5985 Nov 11 is $20,040 / 1,786 in the stream and $22,780 / 2,066 in the report -- the report wins', () => {
    const before = DAR.find(r => r.loc === '5985' && r.date === '2026-11-11');
    expect(before.gc).toBe(1786);
    const after = applySettledRows(DAR, SETTLED, PERIODS).find(r => r.loc === '5985' && r.date === '2026-11-11');
    expect(Math.round(after.sales)).toBe(22780);
    expect(after.gc).toBe(2066);
  });
  it('a day neither report holds keeps the DAR value untouched (no overlay is invented)', () => {
    const rows = applySettledRows([...DAR, { loc: '3708', date: '2026-12-15', sales: 111, gc: 22 }], SETTLED, PERIODS);
    expect(rows.find(r => r.loc === '3708' && r.date === '2026-12-15')).toEqual({ loc: '3708', date: '2026-12-15', sales: 111, gc: 22 });
  });
});

describe('owner rule 2026-12-16: 7/14/21/28-day and month-end reporting compare the SAME CALENDAR DATES; any other mix uses trading-day comps', () => {
  it('lyBasisForRange: 7, 14, 21, 28-day windows and month / MTD / month-end windows are calendar; a custom range is trading', () => {
    expect(lyBasisForRange('2026-12-08', '2026-12-14')).toBe('calendar');   // 7
    expect(lyBasisForRange('2026-12-01', '2026-12-14')).toBe('calendar');   // 14 (also MTD)
    expect(lyBasisForRange('2026-11-24', '2026-12-14')).toBe('calendar');   // 21
    expect(lyBasisForRange('2026-11-17', '2026-12-14')).toBe('calendar');   // 28
    expect(lyBasisForRange('2026-11-01', '2026-11-30')).toBe('calendar');   // a month
    expect(lyBasisForRange('2026-12-01', '2026-12-10')).toBe('calendar');   // MTD (starts on the 1st)
    expect(lyBasisForRange('2026-11-20', '2026-11-30')).toBe('calendar');   // ends on the month's last day
    expect(lyBasisForRange('2026-12-03', '2026-12-10')).toBe('trading');    // 8 days, mid-month
    expect(lyBasisForRange('2026-12-02', '2026-12-13')).toBe('trading');    // 12 days, mid-month
    expect(lyBasisForRange('2026-12-14', '2026-12-01')).toBe('trading');    // garbage in -> the safe alignment
  });
  it('lyDateFor / lyRangeFor: calendar = same month/day a year back (Feb 29 -> Feb 28); trading = 364 days back', () => {
    expect(lyDateFor('2026-12-14', 'calendar')).toBe('2025-12-14');
    expect(lyDateFor('2028-02-29', 'calendar')).toBe('2027-02-28');
    expect(lyDateFor('2026-12-14', 'trading')).toBe('2025-12-15');
    expect(lyRangeFor('2026-12-01', '2026-12-14')).toEqual({ start: '2025-12-01', end: '2025-12-14', basis: 'calendar' });
    expect(lyRangeFor('2026-12-03', '2026-12-10')).toEqual({ start: '2025-12-04', end: '2025-12-11', basis: 'trading' });
  });
  it('through the real engine: a month window reads the calendar date, a custom window reads 364 days back (hand-computable)', () => {
    const rows = [
      { loc: 'A', date: '2026-12-10', sales: 200, gc: 20 },
      { loc: 'A', date: '2025-12-10', sales: 100, gc: 10 },   // same calendar date (a Wednesday)
      { loc: 'A', date: '2025-12-11', sales: 400, gc: 40 },   // 364 days back from 2026-12-10 (also a Wednesday -> Thursday 2025-12-11)
    ];
    const mtd = computeScopeSummary({}, rows, ['A'], [{ key: 'm', label: 'm', s: '2026-12-01', e: '2026-12-10' }], {})[0];
    expect(mtd.lyBasis).toBe('calendar');
    expect(mtd.salesPct).toBeCloseTo(1.0, 10);                   // 200 / 100 - 1
    const custom = computeScopeSummary({}, rows, ['A'], [{ key: 'c', label: 'c', s: '2026-12-03', e: '2026-12-10' }], {})[0];
    expect(custom.lyBasis).toBe('trading');
    expect(custom.salesPct).toBeCloseTo(-0.6, 10);               // 200 / (100 + 400) - 1: the LY range is 2025-12-04..12-11, 364 days back
  });
});

// ── the real panel ────────────────────────────────────────────────────────────────────────────
vi.mock('../utils/print-html.js', () => ({ printHtml: vi.fn() }));
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadQsrActSummary: vi.fn().mockImplementation(() => Promise.resolve(DAR)),
  loadOpsLaborSummary: vi.fn().mockResolvedValue([]),
  loadQsrFob: vi.fn().mockResolvedValue([]),
  loadOpsCashSheet: vi.fn().mockResolvedValue([]),
  loadSettledSalesRows: vi.fn().mockImplementation(() => Promise.resolve(SETTLED)),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { TrendReportPanel } = await import('../views/trend-report.js');
const supa = await import('../lib/supabase.js');

describe('TrendReportPanel Email Summary (real render, as of 2026-12-14, default MTD) shows the owner\'s table', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));   // last closed business day = Dec 14
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });
  const stores = ACTIVE.map(loc => ({ loc }));
  async function open() {
    await act(async () => { root.render(React.createElement(TrendReportPanel, { ds: {}, stores, closedLocs: ['18213'], onClose: () => {} })); for (let i = 0; i < 4; i++) await Promise.resolve(); });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 8; i++) await Promise.resolve(); });
  }
  const table = (i) => [...container.querySelectorAll('table')[i].querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent));

  it('the three tables carry the owner\'s Sales / GC to the last decimal, headline all-stores with the same-store figure beneath', async () => {
    await open();
    expect(supa.loadSettledSalesRows).toHaveBeenCalled();
    ['Combined', 'Oklahoma', 'Florida'].forEach((title, t) => {
      table(t).forEach((cells, i) => {
        // cell text = headline + the small second line; the headline is what the owner reads first
        expect(cells[1].startsWith(OWNER[title][i][0] === '0.00%' ? '0.00%' : (OWNER[title][i][0].startsWith('-') ? '' : '+') + OWNER[title][i][0]), `${title} row ${i} sales: ${cells[1]}`).toBe(true);
        expect(cells[2].startsWith((OWNER[title][i][1].startsWith('-') ? '' : '+') + OWNER[title][i][1]), `${title} row ${i} gc: ${cells[2]}`).toBe(true);
      });
    });
    const header = [...container.querySelectorAll('thead th')].map(t => t.textContent);
    expect(header).toEqual(expect.arrayContaining(['Sales vs LY', 'GC vs LY']));
    expect(container.textContent).toContain('Comparable stores');
    expect(container.textContent).toContain('SAME CALENDAR DATES');
  });
});

describe('the settled overlay failing to load is visible, not silent', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); supa.loadSettledSalesRows.mockImplementation(() => Promise.resolve(SETTLED)); });
  const stores = ACTIVE.map(loc => ({ loc }));
  async function open() {
    await act(async () => { root.render(React.createElement(TrendReportPanel, { ds: {}, stores, closedLocs: ['18213'], onClose: () => {} })); for (let i = 0; i < 4; i++) await Promise.resolve(); });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 8; i++) await Promise.resolve(); });
  }
  const NOTE = 'Operations Report numbers not loaded; showing the daily feed';
  it('loaded: no note', async () => {
    await open();
    expect(container.querySelector('[data-testid="settled-missing"]')).toBeNull();
  });
  it('the loader rejects: the note shows and the table still renders from the daily feed', async () => {
    supa.loadSettledSalesRows.mockImplementation(() => Promise.reject(new Error('boom')));
    await open();
    expect(container.querySelector('[data-testid="settled-missing"]').textContent).toContain(NOTE);
    expect(container.querySelectorAll('table').length).toBe(3);
  });
  it('a table read failed (named in `failed`): the note shows even though the other table loaded', async () => {
    supa.loadSettledSalesRows.mockImplementation(() => Promise.resolve({ ...SETTLED, failed: ['qsr_sales_mix'] }));
    await open();
    expect(container.querySelector('[data-testid="settled-missing"]').textContent).toContain(NOTE);
  });
  it('both reads came back empty: the note shows', async () => {
    supa.loadSettledSalesRows.mockImplementation(() => Promise.resolve({ ops: [], mix: [], failed: [] }));
    await open();
    expect(container.querySelector('[data-testid="settled-missing"]')).toBeTruthy();
  });
});
