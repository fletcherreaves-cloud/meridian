// @vitest-environment happy-dom
// @ts-nocheck
// Owner request, 2026-11-17: renders the REAL DtOepeReportPanel, built on the REAL ReportShell +
// the REAL engine/dt-oepe-report.js computation (same pattern as fob-reference-table-panel.test.js).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DtOepeReportPanel } from '../views/dt-oepe-report.js';
import { lastClosedBusinessDay } from '../utils/date.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORES = [{ loc: '3708' }];

// Dated off lastClosedBusinessDay() -- the SAME anchor dt-oepe-report.js's own view wires as
// `asOf` by default (range?.e ?? new Date(), where range.e defaults to ReportShell's '28d'
// preset, itself resolved via PanelControls.js's resolveDatePreset -> lastClosedBusinessDay()).
// Every one of the report's 6 windows (MTD/LM/Last30/Last45/Last90/YTD) ends AT asOf, so a row
// dated exactly asOf is tautologically inside all of them, regardless of what day of the month
// (or year) the suite happens to run on.
//
// The previous version dated this row "the 1st of the current calendar month," reasoning that
// day is "always inside the MTD window regardless of [lastClosedBusinessDay's] lag" -- true on
// every day EXCEPT the 1st of the month itself, where lastClosedBusinessDay() resolves to the
// LAST DAY OF THE PREVIOUS month (by design -- "last CLOSED business day" means yesterday's,
// never today's still-open one), making `_mStart(asOf)` the previous month's start too. A
// fixture row dated "the 1st of the real current month" then fell in a different calendar month
// than asOf entirely, matching none of the 6 windows -- this broke for real on 2026-12-01.
function buildDs() {
  const mtdDay = lastClosedBusinessDay();
  return { qsrActSummaryRows: [
    { loc: '3708', date: mtdDay, _dtTotal: 20000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 100 }, // 200s
  ] };
}

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(DtOepeReportPanel, props)); });
  return { container, root };
}

describe('DtOepeReportPanel', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('shows the pre-run empty state before Run Report is clicked', async () => {
    ({ container, root } = await mount({ ds: {}, stores: STORES, onClose: () => {} }));
    expect(container.textContent).toContain('Choose a location, then Run Report.');
  });

  it('Run Report computes and renders a real MTD OEPE value for the store', async () => {
    ({ container, root } = await mount({ ds: buildDs(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    expect(container.querySelector('table')).toBeTruthy();
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('200s'); // 20,000,000us / 100 cars / 1000 = 200s
  });

  // Drill-down (Reports-redesign drill-through pass, 2026-12-06) -- same Items/setDrillLoc
  // expand-in-place pattern conversion-efficiency.js's Items button established.
  it('a "Days" click expands the real daily OEPE row for the Last 30 Days window', async () => {
    ({ container, root } = await mount({ ds: buildDs(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    const daysBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Days');
    expect(daysBtn, 'no Days drill-down button found on the summary row').toBeTruthy();
    await act(async () => { daysBtn.click(); });

    expect(container.textContent).toContain('Last 30 Days');
    expect(container.querySelectorAll('table').length).toBe(2); // summary table + drill table
    expect(container.textContent).toContain('200s'); // the real per-day value, same leaf fixture row

    const hideBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Hide days');
    expect(hideBtn).toBeTruthy();
  });
});
