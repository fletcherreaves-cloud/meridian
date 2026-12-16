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
vi.mock('../utils/print-html.js', () => ({ printHtml: (h) => { printed.html.push(h); } }));
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadQsrActSummary: vi.fn().mockImplementation(() => Promise.resolve(ACT_ROWS)),
  loadOpsLaborSummary: vi.fn().mockResolvedValue([]),
  loadQsrFob: vi.fn().mockResolvedValue([]),
  loadOpsCashSheet: vi.fn().mockResolvedValue([]),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { TrendReportPanel } = await import('../views/trend-report.js');
const { loadQsrActSummary } = await import('../lib/supabase.js');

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
    loadQsrActSummary.mockClear();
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
  const dateInputs = () => [...container.querySelectorAll('[data-asof-control] input[type="date"]')];
  const effective = () => container.querySelector('[data-asof-effective]').textContent;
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
  // Shared DateRangeControl "Custom..." flow: open it, enter start + end, Apply. Only the END is the as-of date.
  async function applyCustom(s, e) {
    if (!dateInputs().length) { await act(async () => { ctlBtn('Custom…').click(); }); }
    await setVal(dateInputs()[0], s);
    await setVal(dateInputs()[1], e);
    await act(async () => { ctlBtn('Apply').click(); });
    await settle();
  }
  const typeDate = (e) => applyCustom(e.slice(0, 8) + '01', e);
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
    // the shared control: MTD (active, default), Last month-end, Custom...  -- no bespoke date input in the header
    expect([...container.querySelectorAll('[data-asof-control] button')].map(b => b.textContent.trim())).toEqual(['MTD', 'Last month-end', 'Custom…']);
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
    for (const bad of ['2026-12-15', '2027-03-01', '2024-01-01', '2025-11-30']) {
      await typeDate(bad);
      expect(effective()).toBe('2026-12-14');
      expect(container.querySelector('[data-asof-note]').textContent).toContain('closed day from 2025-12-01 to 2026-12-14');
      expect(labelsOfFirstTable()).toEqual(['Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec (MTD - 14 Days)']);
    }
    expect(summaryFetches()).toEqual([476]);
  });

  it('Custom range: only its END is the as-of date (the start is required by the shared control but unused); a later valid pick clears the note', async () => {
    await openSummary();
    await applyCustom('2026-01-03', '2026-10-20');   // start nowhere near the month
    expect(effective()).toBe('2026-10-20');
    expect(labelsOfFirstTable()).toEqual(['Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct (MTD - 20 Days)']);
    await applyCustom('2026-11-01', '2026-12-15');   // in-progress end -> rejected, note shown
    expect(container.querySelector('[data-asof-note]')).toBeTruthy();
    expect(effective()).toBe('2026-10-20');
    await applyCustom('2026-11-01', '2026-11-30');
    expect(container.querySelector('[data-asof-note]')).toBeNull();
    expect(labelsOfFirstTable()).toEqual(['Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov (Full Month - 30 Days)']);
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
    const btn = (t) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(t));

    await act(async () => { btn('CSV').click(); });
    const csv = captured.parts.join('');
    expect(csv.split('\n').slice(0, 2)).toEqual(['Performance Trends — Email Summary', 'As of 2026-11-30']);
    expect(csv).toContain('Nov (Full Month - 30 Days)');
    expect(captured.name).toBe('performance-trends-email-summary-as-of-2026-11-30.csv');

    await act(async () => { btn('Print').click(); });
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
    const btn = (t) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(t));
    await act(async () => { btn('CSV').click(); });
    expect(captured.parts.join('')).toContain('As of 2026-12-14');
    expect(captured.name).toBe('performance-trends-email-summary-as-of-2026-12-14.csv');
  });
});
