// @vitest-environment happy-dom
// @ts-nocheck
// TvA audit fix #4 (2026-12-17): the Yearly tab ran over the ~60-day ds, understating YTD Sales $ and skewing YTD service rates.
// The report now fetches its own Jan-1-onward slice. Synthetic numbers only.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const wideSales = [];
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadQsrActSummary: vi.fn(async (days) => wideSales.map(r => ({ ...r }))),
  loadGlimpse: vi.fn(async () => []),
  loadOpsLaborSummary: vi.fn(async () => []),
  loadOpsServiceStats: vi.fn(async () => []),
}));
vi.mock('../utils/print-html.js', () => ({ printHtml: vi.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import * as Sup from '../lib/supabase.js';
import { TargetsVsActualReportPanel, loadYearlyWideSlice, yearlyWideDaysBack } from '../views/targets-vs-actual-report.js';

const LOC = '3708';
const daily = (iso) => ({ loc: LOC, date: new Date(iso + 'T00:00:00'), sales: 1000, allNetSales: 1000, gc: 100 });

describe('yearlyWideDaysBack / loadYearlyWideSlice', () => {
  it('reaches back to Jan 1 of the target year', () => {
    const now = new Date(2026, 11, 17);
    const d = yearlyWideDaysBack(2026, now);
    const cut = new Date(now); cut.setDate(cut.getDate() - d);
    expect(cut <= new Date(2026, 0, 1)).toBe(true);
    expect(d).toBeLessThan(360 + 10);
  });
  it('keeps only non-empty fetches, so an empty/offline load never blanks what the app holds', async () => {
    const slice = await loadYearlyWideSlice(2026, { a: async () => [1], b: async () => [], c: async () => null }, new Date(2026, 11, 17));
    expect(Object.keys(slice)).toEqual(['a']);
  });
});

describe('Yearly tab computes over its own full-year slice', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('YTD Sales $ covers the whole year, not just the loaded ~60 days', async () => {
    // Full year Jan 1 - Jun 30 2026 (181 days x $1,000); the app's own ds only holds Jun 1-30.
    wideSales.length = 0;
    for (let t = new Date(2026, 0, 1); t <= new Date(2026, 5, 30); t.setDate(t.getDate() + 1)) {
      wideSales.push(daily(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`));
    }
    const shortDs = { qsrActSummaryRows: wideSales.filter(r => r.date >= new Date(2026, 5, 1)), allYearlyTargets: {}, allMonthlyTargets: {} };
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(React.createElement(TargetsVsActualReportPanel, { ds: shortDs, stores: [{ loc: LOC }], onClose: () => {} })); });
    const select = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'mtd'));
    const setSel = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    await act(async () => { setSel.call(select, 'custom'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    const [si, ei] = [...container.querySelectorAll('input[type="date"]')];
    const setIn = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setIn.call(si, '2026-06-01'); si.dispatchEvent(new Event('input', { bubbles: true })); setIn.call(ei, '2026-06-30'); ei.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent === 'Apply').click(); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report').click(); await Promise.resolve(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent.includes('Yearly Targets')).click(); });

    expect(Sup.loadQsrActSummary).toHaveBeenCalled();
    expect(container.textContent).toMatch(/\$181,000/);   // 181 days x $1,000, the full Jan 1 - Jun 30 span
    expect(container.textContent).not.toMatch(/Loading the full year/);
  });
});
