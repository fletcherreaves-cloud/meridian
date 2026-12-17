// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-16 (screenshot of Performance Trends, Email Summary mode): "lost date selector here. this is
// the panel i need to get data for my email" -- the monthly PRELIMINARY email for the next month's forecasts.
//
// Measured before building: src/views/trend-report.js never had a date picker (the Email Summary periods were
// `useMemo(() => scopeSummaryPeriods(), [])`, hard-anchored to the last closed business day). Now Email Summary has
// an "As of" control; these tests render the REAL panel, so reverting the wiring (the control, the periods, the
// fetch window, or any export title) fails them -- an engine-only test could not tell "fixed" from "never wired".
//
// Ground truth for the month-end case is the same Operations-Report fixture dispatch-trends-comp-store-basis
// uses: November's comparable comp is +0.20% sales / -3.26% GC, so the "Full Month" row for asOf=Nov 30 must show
// exactly the figures November already showed as a trailing month.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fixture from './fixtures/trends-comp-opsreport-nov-dec-2026.json';
import {
  scopeSummaryPeriods, currentMtdPeriod, trailingCompleteMonths, scopeSummaryFetchDaysBack,
  summaryAsOfBounds, validSummaryAsOf, shiftYearBack,
} from '../engine/trend-report.js';
import { resolveDatePreset, MTD_PRESET, MONTH_END_PRESET } from '../components/PanelControls.js';

const ACT_ROWS = [];
for (const [loc, date, ps, psLY, gc, gcLY] of fixture.rows) {
  ACT_ROWS.push({ loc, date, sales: ps, gc });
  if (psLY > 0 || gcLY > 0) ACT_ROWS.push({ loc, date: shiftYearBack(date), sales: psLY || 0, gc: gcLY || 0 });
}
const ALL_LOCS = [...new Set(fixture.rows.map(r => r[0]))];
const ACTIVE_STORES = ALL_LOCS.filter(l => l !== '18213').map(loc => ({ loc }));

const printed = vi.hoisted(() => ({ html: [] }));
// What the mocked loaders return. Defaults reproduce the original fixture (Operations-Report ground truth for Sales/GC, nothing
// for Labor/FOB); the Labor/FOB describe below overrides them.
const st = vi.hoisted(() => ({ act: null, labor: [], fob: [] }));
vi.mock('../utils/print-html.js', () => ({ printHtml: (h) => { printed.html.push(h); } }));
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadQsrActSummary: vi.fn().mockImplementation(() => Promise.resolve(st.act || ACT_ROWS)),
  loadOpsLaborSummary: vi.fn().mockImplementation(() => Promise.resolve(st.labor)),
  loadSettledSalesRows: () => Promise.resolve({ ops: [], ledger: [], labor: [] }),
  loadQsrFob: vi.fn().mockImplementation(() => Promise.resolve(st.fob)),
  loadOpsCashSheet: vi.fn().mockResolvedValue([]),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { TrendReportPanel } = await import('../views/trend-report.js');
const { loadQsrActSummary, loadOpsLaborSummary, loadQsrFob } = await import('../lib/supabase.js');

// ── engine: the decisions, in isolation ───────────────────────────────────────────────────────
describe('As-of engine rules', () => {
  it('a Date and the same day as a YYYY-MM-DD string give the same periods (a bare string must not parse as UTC)', () => {
    const fromDate = scopeSummaryPeriods(new Date(2026, 11, 14));
    const fromStr = scopeSummaryPeriods('2026-12-14');
    expect(fromStr).toEqual(fromDate);
    expect(fromStr.map(p => p.label)).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
    expect(fromStr[3].e).toBe('2026-12-14');
  });

  it('asOf on the LAST day of a month: that month is a complete Full Month row, trailing months are the 3 before it, no next-month MTD', () => {
    const p = scopeSummaryPeriods('2026-11-30');
    expect(p.map(x => x.label)).toEqual(['Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov (Full Month - 30 Days)']);
    expect(p[3]).toMatchObject({ key: 'mtd', s: '2026-11-01', e: '2026-11-30', complete: true });
    expect(p.some(x => /^Dec/.test(x.label))).toBe(false);
  });

  it('month-end edge cases: Feb in a non-leap year, Dec 31 across the year boundary, one day short of month-end stays MTD', () => {
    expect(currentMtdPeriod('2027-02-28')).toMatchObject({ label: 'Feb (Full Month - 28 Days)', complete: true });
    expect(currentMtdPeriod('2028-02-28')).toMatchObject({ label: 'Feb (MTD - 28 Days)', complete: false }); // leap year: Feb 29 exists
    expect(currentMtdPeriod('2026-12-31')).toMatchObject({ label: 'Dec (Full Month - 31 Days)', complete: true });
    expect(currentMtdPeriod('2026-11-29')).toMatchObject({ label: 'Nov (MTD - 29 Days)', complete: false });
    expect(trailingCompleteMonths(3, '2027-01-15').map(m => m.label)).toEqual(['Oct 2026', 'Nov 2026', 'Dec 2026']);
  });

  it('MONTH_END_PRESET (shared resolveDatePreset): the whole previous month normally; the day itself\'s month when the last closed day IS a month-end', () => {
    const at = (y, m, d, h = 10) => resolveDatePreset('monthend', [MONTH_END_PRESET], new Date(y, m, d, h));
    expect(at(2026, 11, 15)).toEqual({ id: 'monthend', s: '2026-11-01', e: '2026-11-30' });   // closed day Dec 14
    expect(at(2027, 0, 1)).toEqual({ id: 'monthend', s: '2026-12-01', e: '2026-12-31' });     // closed day Dec 31 -> Dec is complete
    expect(at(2027, 0, 2)).toEqual({ id: 'monthend', s: '2026-12-01', e: '2026-12-31' });     // closed day Jan 1 -> Dec
    expect(at(2027, 2, 2)).toEqual({ id: 'monthend', s: '2027-02-01', e: '2027-02-28' });     // closed day Mar 1 -> Feb (non-leap)
    expect(resolveDatePreset('mtd', [MTD_PRESET], new Date(2026, 11, 15, 10))).toEqual({ id: 'mtd', s: '2026-12-01', e: '2026-12-14' });
  });

  it('validSummaryAsOf accepts only a real closed day inside [min, max]', () => {
    const lcbd = new Date(2026, 11, 14);
    expect(summaryAsOfBounds(lcbd)).toEqual({ min: '2025-12-01', max: '2026-12-14' });
    expect(validSummaryAsOf('2026-12-14', lcbd)).toBe('2026-12-14');
    expect(validSummaryAsOf('2026-11-30', lcbd)).toBe('2026-11-30');
    expect(validSummaryAsOf('2025-12-01', lcbd)).toBe('2025-12-01');
    expect(validSummaryAsOf('2026-12-15', lcbd)).toBeNull();   // today / in-progress
    expect(validSummaryAsOf('2027-01-05', lcbd)).toBeNull();   // future
    expect(validSummaryAsOf('2025-11-30', lcbd)).toBeNull();   // older than the fetch ceiling allows
    expect(validSummaryAsOf('2026-02-30', lcbd)).toBeNull();   // not a calendar date
    expect(validSummaryAsOf('', lcbd)).toBeNull();
    expect(validSummaryAsOf(null, lcbd)).toBeNull();
  });

  it('fetch window: default unchanged (476 = Dec 14 back to the LY start of the oldest trailing month, +7); an older asOf asks for more', () => {
    const ref = new Date(2026, 11, 14);
    // Sep 1 2026's LY start is 2025-09-01; 2025-09-01 -> 2026-12-14 is 469 days; +7 buffer.
    expect(scopeSummaryFetchDaysBack(ref, ref)).toBe(469 + 7);
    // asOf Oct 20: oldest trailing month is Jul 2026 -> LY start 2025-07-01 -> 531 days from Dec 14; +7. Measured from the
    // last closed day, NOT from asOf (the loader counts back from now): measured from asOf it would be 476 + 7 = 483, 55 days short.
    expect(scopeSummaryFetchDaysBack('2026-10-20', ref)).toBe(531 + 7);
    expect(scopeSummaryFetchDaysBack('2026-10-20', ref)).toBeGreaterThan(scopeSummaryFetchDaysBack(ref, ref));
    expect(scopeSummaryFetchDaysBack('2026-10-20')).toBe(476 + 7); // the single-argument contract is unchanged (asOf-relative)
    // the deepest allowed asOf stays inside the loader's 30 x 1000-row ceiling at ~27 stores/day
    const deepest = scopeSummaryFetchDaysBack(summaryAsOfBounds(ref).min, ref);
    expect(deepest).toBeLessThan(870);
    expect(deepest * 27).toBeLessThan(30000);
  });
});

// ── the real panel ────────────────────────────────────────────────────────────────────────────
describe('TrendReportPanel Email Summary -- "As of" control (real render)', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0)); // last closed business day = Dec 14 (matches the owner's screenshot)
    loadQsrActSummary.mockClear(); loadOpsLaborSummary.mockClear(); loadQsrFob.mockClear();
    st.act = null; st.labor = []; st.fob = [];
    printed.html.length = 0;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

  const settle = async (n = 8) => { await act(async () => { for (let i = 0; i < n; i++) await Promise.resolve(); }); };
  async function openSummary() {
    await act(async () => {
      root.render(React.createElement(TrendReportPanel, { ds: {}, stores: ACTIVE_STORES, closedLocs: ['18213'], onClose: () => {} }));
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }
  // Store Detail also calls loadQsrActSummary on mount (its own ~100-day window); Email Summary's window is always >200.
  const summaryFetches = () => loadQsrActSummary.mock.calls.map(c => c[0]).filter(d => d > 200);
  const dateInput = () => container.querySelector('[data-asof-input]');
  const effective = () => dateInput().value;
  const labelsOfFirstTable = () => [...container.querySelectorAll('table')[0].querySelectorAll('tbody tr')].map(tr => tr.querySelector('td').textContent);
  const rowCells = (label) => {
    const tr = [...container.querySelectorAll('tbody tr')].find(t => t.querySelector('td')?.textContent === label);
    return tr ? [...tr.querySelectorAll('td')].map(td => td.textContent) : null;
  };
  const ctlBtn = (text) => [...container.querySelectorAll('[data-asof-control] button')].find(b => b.textContent.trim() === text);
  const setVal = async (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  // Edit ONLY the as-of date input -- nothing else (no start date, no Apply button).
  async function typeDate(iso) { await setVal(dateInput(), iso); await settle(); }
  const pressPreset = async (label) => { await act(async () => { ctlBtn(label).click(); }); await settle(); };

  it('the control exists ONLY in Email Summary mode (detail mode is untouched)', async () => {
    await act(async () => {
      root.render(React.createElement(TrendReportPanel, { ds: {}, stores: ACTIVE_STORES, closedLocs: ['18213'], onClose: () => {} }));
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(container.querySelector('[data-asof-control]')).toBeNull();
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(container.querySelector('[data-asof-control]')).toBeTruthy();
    const detail = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Store Detail');
    await act(async () => { detail.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(container.querySelector('[data-asof-control]')).toBeNull();
  });

  it('DEFAULT is today\'s behaviour exactly: asOf = last closed business day, same periods, same fetch window, same numbers', async () => {
    await openSummary();
    expect(effective()).toBe('2026-12-14');
    // the shared quick picks (resolved through resolveDatePreset) + ONE single-date input; no start/end Custom range
    expect([...container.querySelectorAll('[data-asof-control] button')].map(b => b.textContent.trim())).toEqual(['MTD', 'Last month-end']);
    expect(dateInput().getAttribute('max')).toBe('2026-12-14');   // never an in-progress day
    expect(dateInput().getAttribute('min')).toBe('2025-12-01');
    expect(container.querySelector('label[for="trend-asof-date"]').textContent).toBe('As of');
    expect(labelsOfFirstTable()).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
    // fetch window identical to what scopeSummaryFetchDaysBack() always returned for this day (469 + 7)
    expect(summaryFetches()).toEqual([476]);
    // comparable-comp ground truth unchanged (Operations Report)
    expect(rowCells('Nov 2026')[1]).toContain('+0.20%');
    expect(rowCells('Dec (MTD - 14 Days)')[1]).toContain('+1.41%');
    // subtitle says which asOf is in effect
    expect(container.textContent).toContain('Email Summary as of 2026-12-14');
    expect(container.textContent).toContain('current MTD');
  });

  it('picking an OLDER asOf re-anchors the 3 trailing months + MTD label, and refetches a deeper window', async () => {
    await openSummary();
    await typeDate('2026-10-20');
    expect(effective()).toBe('2026-10-20');
    expect(labelsOfFirstTable()).toEqual(['Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct (MTD - 20 Days)']);
    expect(container.textContent).not.toContain('Dec (MTD');
    expect(container.textContent).toContain('Email Summary as of 2026-10-20');
    // second fetch, deeper: Jul 2026's LY leg starts 2025-07-01 = 531 days before Dec 14, +7
    expect(summaryFetches()).toEqual([476, 538]);
    // Labor and FOB legs are fetched at the same depth (they used to ride on ds's ~60 days)
    expect(loadOpsLaborSummary.mock.calls.map(c => c[0]).filter(d => d > 200)).toEqual([476, 538]);
    expect(loadQsrFob.mock.calls.map(c => c[0] && c[0].daysBack).filter(d => d > 200)).toEqual([476, 538]);
  });

  it('going back to MTD (latest closed day) needs no refetch (deeper rows already held) and restores the default table', async () => {
    await openSummary();
    await typeDate('2026-10-20');
    await pressPreset('MTD');
    expect(effective()).toBe('2026-12-14');
    expect(labelsOfFirstTable()).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
    expect(summaryFetches()).toEqual([476, 538]);
  });

  it('"Last month-end" yields a COMPLETE month row carrying the same numbers November showed as a trailing month', async () => {
    await openSummary();
    const novTrailing = rowCells('Nov 2026');
    await pressPreset('Last month-end');
    expect(effective()).toBe('2026-11-30');
    expect(labelsOfFirstTable()).toEqual(['Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov (Full Month - 30 Days)']);
    expect(container.textContent).toContain('Email Summary as of 2026-11-30');
    expect(container.textContent).toContain('the completed month');
    const full = rowCells('Nov (Full Month - 30 Days)');
    expect(full[1]).toBe(novTrailing[1]);   // sales comp + all-stores line identical
    expect(full[2]).toBe(novTrailing[2]);   // GC comp identical
    expect(full[1]).toContain('+0.20%');
    expect(full[2]).toContain('-3.26%');
  });

  it('cannot pick an in-progress/future/too-old/garbage day: the value is ignored and the table does not move', async () => {
    await openSummary();
    for (const bad of ['2026-12-15', '2027-03-01', '2024-01-01', '2025-11-30', '']) {
      await typeDate(bad);
      expect(effective()).toBe('2026-12-14');
      expect(container.querySelector('[data-asof-note]').textContent).toContain('closed day from 2025-12-01 to 2026-12-14');
      expect(labelsOfFirstTable()).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
    }
    expect(summaryFetches()).toEqual([476]);
  });

  it('editing ONLY the as-of date (no start date, no Apply) re-runs the table for it; a rejected pick keeps the old date and says why; a later valid pick clears the note', async () => {
    await openSummary();
    await typeDate('2026-11-30');                    // the field a user actually edits; the blocker was a disabled Apply here
    expect(effective()).toBe('2026-11-30');
    expect(labelsOfFirstTable()).toEqual(['Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov (Full Month - 30 Days)']);
    expect(rowCells('Nov (Full Month - 30 Days)')[1]).toContain('+0.20%');
    await typeDate('2026-12-15');                    // in-progress -> rejected, note shown
    expect(container.querySelector('[data-asof-note]')).toBeTruthy();
    expect(effective()).toBe('2026-11-30');
    await typeDate('2026-10-20');
    expect(container.querySelector('[data-asof-note]')).toBeNull();
    expect(labelsOfFirstTable()).toEqual(['Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct (MTD - 20 Days)']);
  });

  it('a panel left open across the 4am cutover accepts the quick pick that now resolves to the NEWER closed day (validated against the live max, not the mount-time one)', async () => {
    await openSummary();                              // mounted Dec 15 10:00 -> max Dec 14
    vi.setSystemTime(new Date(2026, 11, 16, 5, 0, 0)); // after 4am Dec 16 the last closed day is Dec 15
    await pressPreset('MTD');
    expect(container.querySelector('[data-asof-note]')).toBeNull();
    expect(effective()).toBe('2026-12-15');
    expect(labelsOfFirstTable()[3]).toBe('Dec (MTD - 15 Days)');
  });

  it('there is deliberately no 14D/28D/60D/90D here: they would all end on the same day and change nothing', async () => {
    await openSummary();
    const labels = [...container.querySelectorAll('[data-asof-control] button')].map(b => b.textContent.trim());
    for (const l of ['14D', '28D', '60D', '90D']) expect(labels).not.toContain(l);
  });

  it('CSV and Print both state the asOf, so an emailed table is self-describing', async () => {
    const captured = { parts: null, name: null };
    class FakeBlob { constructor(parts) { captured.parts = parts; } }
    vi.stubGlobal('Blob', FakeBlob);
    URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () { captured.name = this.download; });

    await openSummary();
    await pressPreset('Last month-end');
    // v6.201: CSV / Print now come from the shared Export menu (Print, CSV, Excel, PDF).
    const pickExport = async (t) => {
      await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent.includes('Export')).click(); });
      await act(async () => { [...document.body.querySelectorAll('button')].find(b => b.textContent.includes(t)).click(); });
    };

    await pickExport('CSV');
    const csv = captured.parts.join('');
    // The shared CSV has no title lines, so the as-of date rides on every row (and in the file name).
    expect(csv.split('\n')[0]).toContain('"As of"');
    expect(csv.split('\n')[1]).toContain('"2026-11-30"');
    expect(csv).toContain('Nov (Full Month - 30 Days)');
    expect(captured.name).toBe('PerformanceTrends_EmailSummary_2026-11-30.csv');

    await pickExport('Print');
    await settle(); await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(printed.html.length).toBe(1);
    expect(printed.html[0]).toContain('As of 2026-11-30');
    expect(printed.html[0]).toContain('Nov (Full Month - 30 Days)');
  });

  it('default exports say As of 2026-12-14', async () => {
    const captured = { parts: null, name: null };
    class FakeBlob { constructor(parts) { captured.parts = parts; } }
    vi.stubGlobal('Blob', FakeBlob);
    URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => {};
    vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function () { captured.name = this.download; });
    await openSummary();
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent.includes('Export')).click(); });
    await act(async () => { [...document.body.querySelectorAll('button')].find(b => b.textContent.includes('CSV')).click(); });
    expect(captured.parts.join('')).toContain('"2026-12-14"');
    expect(captured.name).toBe('PerformanceTrends_EmailSummary_2026-12-14.csv');
  });
});

// ── Labor % and FOB % under an as-of: the Σ/Σ basis comes from the fetched overlay, not from `ds`'s ~60 days ──────
// Two stores with very different sizes so a flat mean of store-day percentages (an average of averages) and the true
// dollar-weighted figure DIFFER:  3708: 30% labor on $1,000/day;  5183: 10% on $3,000/day.
//   Σ$/Σsales = (300+300)/(1000+3000) = 15.00%        flat mean of the two stores' daily pcts = 20.00%
// FOB: 3708 $1,500 on $30,000 (5.00%), 5183 $3,375 on $90,000 (3.75%) for November -> Σ/Σ = 4,875/120,000 = 4.06%
//      (a flat mean of the two stores would read 4.38%). October 1-20 is the same shape: 1,000/20,000 + 2,250/60,000 -> 4.06%.
describe('Email Summary Labor % / FOB % use the fetched Σ/Σ basis (non-empty ds, default view and an older as-of)', () => {
  const A = '3708', B = '5183';
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const days = [];
  for (let d = new Date(2025, 5, 1); d <= new Date(2026, 11, 14); d.setDate(d.getDate() + 1)) days.push(iso(d));
  const SALES = { [A]: 1000, [B]: 3000 }, PCT = { [A]: 0.30, [B]: 0.10 };
  const actRows = days.flatMap(date => [A, B].map(loc => ({ loc, date, sales: SALES[loc], gc: 100 })));
  const laborRows = days.filter(d => d >= '2026-07-01').flatMap(date => [A, B].map(loc => ({ loc, date, laborDollar: SALES[loc] * PCT[loc] })));
  const fobLegs = (num) => ({ compWasteAmt: num, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 });
  const fobRows = [
    { loc: A, date: '2026-11-30', ...fobLegs(1500), prodSalesAmt: 30000 }, { loc: B, date: '2026-11-30', ...fobLegs(3375), prodSalesAmt: 90000 },
    { loc: A, date: '2026-10-20', ...fobLegs(1000), prodSalesAmt: 20000 }, { loc: B, date: '2026-10-20', ...fobLegs(2250), prodSalesAmt: 60000 },
  ];
  const STORES = [{ loc: A }, { loc: B }];

  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0, 0));
    st.act = actRows; st.labor = []; st.fob = [];
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const settle = async (n = 8) => { await act(async () => { for (let i = 0; i < n; i++) await Promise.resolve(); }); };
  async function open(ds) {
    await act(async () => { root.render(React.createElement(TrendReportPanel, { ds, stores: STORES, closedLocs: [], onClose: () => {} })); for (let i = 0; i < 4; i++) await Promise.resolve(); });
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Email Summary'));
    await act(async () => { pill.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
  }
  const cells = (label) => {
    const tr = [...container.querySelectorAll('tbody tr')].find(t => t.querySelector('td')?.textContent === label);
    return tr ? [...tr.querySelectorAll('td')].map(td => td.textContent) : null;
  };
  const typeDate = async (v) => {
    const el = container.querySelector('[data-asof-input]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
  };
  // ds as App.js really holds it: the emailed/settled per-day pct for every day, but NO labor $ and NO sales rows for these months.
  const dsPctOnly = () => ({ glimpseRows: days.filter(d => d >= '2026-07-01').flatMap(date => [A, B].map(loc => ({ loc, date, laborPct: PCT[loc] }))), qsrActSummaryRows: [] });

  it('default view: Nov Labor % is the dollar-weighted 15.00% (sales from the fetched overlay), not the 20.00% flat mean ds alone would give', async () => {
    await open(dsPctOnly());
    expect(cells('Nov 2026')[3]).toBe('15.00%');
    expect(cells('Oct 2026')[3]).toBe('15.00%');
  });

  it('default view: Labor % from fetched labor $ rows (Σ$/Σsales) when ds carries neither labor $ nor a pct', async () => {
    st.labor = laborRows;
    await open({ qsrActSummaryRows: [] });
    expect(cells('Nov 2026')[3]).toBe('15.00%');
    expect(cells('Sep 2026')[3]).toBe('15.00%');
  });

  it('default view: FOB % is the Σ/Σ 4.06% from the fetched snapshots (needs the fetched sales base), not a dash or the 4.38% flat mean', async () => {
    st.fob = fobRows;
    await open({ qsrActSummaryRows: [] });
    expect(cells('Nov 2026')[4]).toBe('4.06%');
  });

  it('older as-of (Oct 20): the Oct MTD row carries the same Σ/Σ Labor and FOB numbers', async () => {
    st.fob = fobRows; st.labor = laborRows;
    await open({ qsrActSummaryRows: [] });
    await typeDate('2026-10-20');
    expect(cells('Oct (MTD - 20 Days)')[3]).toBe('15.00%');
    expect(cells('Oct (MTD - 20 Days)')[4]).toBe('4.06%');
    expect(cells('Sep 2026')[3]).toBe('15.00%');
  });

  it('as-of Nov 30 (month-end): the Full Month row Labor/FOB equal what Nov showed as a trailing row', async () => {
    st.fob = fobRows; st.labor = laborRows;
    await open({ qsrActSummaryRows: [] });
    const trailing = cells('Nov 2026');
    await typeDate('2026-11-30');
    const full = cells('Nov (Full Month - 30 Days)');
    expect(full[3]).toBe(trailing[3]);
    expect(full[4]).toBe(trailing[4]);
    expect(full[4]).toBe('4.06%');
  });
});
