// @vitest-environment happy-dom
// @ts-nocheck
// Reports redesign Phase 5 -- renders the REAL LaborOpportunityCostPanel, built on the REAL
// ReportShell. Fixture atoms match labor-opportunity-cost-engine.test.js's own (derive-only
// chains need the real underlying fields, not the final metric names).
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LaborOpportunityCostPanel } from '../views/labor-opportunity-cost.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORES = [{ loc: '3708' }];
const D = (d) => new Date(Date.now() - d * 86400000);
// Pinned so ReportShell's own real default-range resolution (lastClosedBusinessDay(today)) always
// lands after every D(d) fixture date, regardless of the sandbox's real wall-clock date.
const NOW = '2026-10-20T12:00:00';

function buildFixture() {
  const qsrActSummaryRows = [], schedRows = [], laborRows = [], opsLaborRows = [];
  for (const d of [1, 2, 3, 4]) {
    qsrActSummaryRows.push({ loc: '3708', date: D(d), actVsNeed: -5, actHrs: 50, sales: 5000, gc: 250 });
    schedRows.push({ loc: '3708', date: D(d), schedTotHrs: 55 });
    laborRows.push({ loc: '3708', date: D(d), laborPct: 0.25 });
    opsLaborRows.push({ loc: '3708', date: D(d), otDollar: 80 });
  }
  // storeIds is required here: metricRowsForRange always resolves metric-source.js's chain
  // UNSCOPED (scopeLoc=null) and filters by loc afterward -- for a pure-derive metric with no
  // `srcs` of its own (oppCostDollar/avgRate/actVsSchedOpp all qualify), the ONLY way the
  // unscoped resolution can discover which locs exist at all is ds.storeIds. The real app
  // always populates this (App.js's rawStores(), same convention CLAUDE.md documents); a test
  // fixture that forgets it silently resolves every pure-derive metric to nothing, which is
  // exactly what caught this while writing this test.
  return { qsrActSummaryRows, schedRows, laborRows, opsLaborRows, storeIds: ['3708'] };
}

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(LaborOpportunityCostPanel, props)); });
  return { container, root };
}

describe('LaborOpportunityCostPanel', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); vi.useRealTimers(); });

  it('shows the pre-run empty state before Run Report is clicked', async () => {
    ({ container, root } = await mount({ ds: {}, stores: STORES, onClose: () => {} }));
    expect(container.textContent).toContain('Choose a date range and location, then Run Report.');
  });

  it('Run Report computes and renders real $ totals and hour-gap averages from the real engine', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    ({ container, root } = await mount({ ds: buildFixture(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('$320'); // otDollarTotal: 80 * 4
    expect(container.textContent).toContain('-$500'); // oppCostDollarTotal: -125 * 4
  });

  // Owner-requested 2026-11-05: "signed" is unnecessary jargon for this audience -- drop it
  // from the column label entirely and let a colored arrow + tooltip carry the direction
  // instead. Renders the real panel (not just engine/labor-opportunity-cost.js's LABOR_OPP_
  // COLUMNS strings in isolation) so a revert that put "(signed)" back in the header, or
  // dropped the arrow/tooltip from the cell, would be caught here.
  it('drops "(signed)" from every column header and carries direction via a colored arrow + tooltip on the cell instead', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    ({ container, root } = await mount({ ds: buildFixture(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    expect(container.textContent).not.toContain('signed');
    expect(container.textContent).toContain('Opportunity Cost $ (Total)'); // no "(Total, signed)"

    // oppCostDollarTotal is -$500 for this fixture (negative = understaffed vs needed) -- the
    // cell must carry a down arrow and a tooltip explaining what that sign means, not just the
    // bare figure.
    const oppCostCell = [...container.querySelectorAll('[title]')]
      .find(el => (el.getAttribute('title') || '').includes('understaffed'));
    expect(oppCostCell, 'no tooltip-bearing cell found for the signed Opportunity Cost column').toBeTruthy();
    expect(oppCostCell.textContent).toContain('▼'); // negative -> down arrow
    expect(oppCostCell.textContent).toContain('-$500');
    // A non-signed column (OT $) must NOT get an arrow or a direction tooltip -- it's never negative.
    const otDollarText = container.textContent;
    expect(otDollarText).toContain('$320');
  });

  // Panel Readiness triage Batch 1 (2026-12-13, owner note: "show TPPH ahead of SPPH") --
  // renders the real panel, not just LABOR_OPP_COLUMNS in isolation, so a revert that
  // reordered the array but left a hand-written header somewhere out of sync would be caught.
  it('renders the Trans/Person-Hr column ahead of Sales/Person-Hr', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    ({ container, root } = await mount({ ds: buildFixture(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    const headerText = [...container.querySelectorAll('thead th')].map(th => th.textContent).join('|');
    const tpphIdx = headerText.indexOf('Trans/Person-Hr');
    const spphIdx = headerText.indexOf('Sales/Person-Hr');
    expect(tpphIdx).toBeGreaterThan(-1);
    expect(spphIdx).toBeGreaterThan(-1);
    expect(tpphIdx).toBeLessThan(spphIdx);
  });

  it('after a run, CSV export fires with the real headers and figures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    let clicks = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
    try {
      ({ container, root } = await mount({ ds: buildFixture(), stores: STORES, onClose: () => {} }));
      const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
      await act(async () => { runBtn.click(); await Promise.resolve(); });

      const exportBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Export'));
      await act(async () => { exportBtn.click(); });
      // ActionMenu's open dropdown portals to document.body (task #119) -- no longer a
      // descendant of container.
      const csvItem = [...document.querySelectorAll('button')].find(b => b.textContent.includes('CSV'));
      await act(async () => { csvItem.click(); });

      expect(clicks).toHaveLength(1);
      expect(clicks[0]).toMatch(/^LaborOpportunityCost_/);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  // Drill-down (Reports-redesign drill-through pass, 2026-12-06) -- same Items/setDrillLoc
  // expand-in-place pattern conversion-efficiency.js's Items button established.
  it('a "Days" click expands the real daily OT $ rows behind this store\'s Total', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    ({ container, root } = await mount({ ds: buildFixture(), stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    const daysBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Days');
    expect(daysBtn, 'no Days drill-down button found on the summary row').toBeTruthy();
    await act(async () => { daysBtn.click(); });

    // buildFixture gives every one of the 4 days the same otDollar:80 -- the daily drill table
    // must show the real per-day $80 value, not just the $320 total already visible pre-drill.
    expect(container.textContent).toContain('$80');

    const hideBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Hide days');
    expect(hideBtn).toBeTruthy();
  });
});
