// @vitest-environment happy-dom
// @ts-nocheck
// Reports redesign Tier 3 -- renders the REAL CashVariancePatternPanel, built on the REAL ReportShell.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { CashVariancePatternPanel } from '../views/cash-variance-pattern.js';
import { lastClosedBusinessDay } from '../utils/date.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORES = [{ loc: '3708' }];
// Anchored to lastClosedBusinessDay(), NOT raw Date.now() (2026-12-07 fix) -- the real panel's
// '28d' preset (PanelControls.js's resolveDatePreset) ends its window at lastClosedBusinessDay(),
// which is ALWAYS yesterday's business date, never literal "today" (utils/date.js's own header:
// "the current business day is still filling, never closed"). A fixture anchored to Date.now()
// instead is permanently offset by one day from the real window -- the day-of-week that falls on
// "today" loses an occurrence every single run (3 instead of 4), and the day-of-week 28 days
// before "today" (which is the SAME day-of-week, 28 being a multiple of 7) is the one short a
// row. This only turned visibly red on days where "today" happens to be the one weekday this
// test asserts on (Monday) -- a real, permanent bug with a 1-in-7 visible-failure cadence, not a
// true flake. Confirmed by reproducing on main with no other changes before writing this fix.
const _anchor = lastClosedBusinessDay(new Date());
const D = (d) => new Date(_anchor.getTime() - d * 86400000);

// 28 consecutive days = exactly 4 occurrences of every day-of-week regardless of which day the
// anchor lands on, so this can never under-fill the real resolved window no matter when it runs.
function buildCtrlRows() {
  const rows = [];
  for (let d = 0; d < 28; d++) {
    const date = D(d);
    rows.push({
      loc: '3708', date,
      cashOSPct: date.getDay() === 1 ? 0.04 : 0.005, // Monday stands out
      cashOSAmt: date.getDay() === 1 ? 80 : 5,
      posOverCnt: 1, posOverAmt: 10, manualRefAmt: 2,
      cashRefCnt: 1, cashlessRefCnt: 1, drawerOpens: 4, tRedACnt: 1, tRedAPct: 0.01,
    });
  }
  return rows;
}

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(CashVariancePatternPanel, props)); });
  return { container, root };
}

describe('CashVariancePatternPanel', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('shows the pre-run empty state before Run Report is clicked', async () => {
    ({ container, root } = await mount({ ds: {}, stores: STORES, onClose: () => {} }));
    expect(container.textContent).toContain('Choose a date range and location, then Run Report.');
  });

  it('Run Report computes and renders real store x day-of-week rows from the real engine', async () => {
    const ds = { ctrlRows: buildCtrlRows() };
    ({ container, root } = await mount({ ds, stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Monday');
    expect(container.textContent).toContain('Sunday');
  });

  it('never renders a register or employee COLUMN — privacy-safe by construction (the ' +
     'explanatory copy legitimately says "never by register or employee" in prose, so this ' +
     'checks the table\'s own headers/cells, not the whole page text)', async () => {
    const ds = { ctrlRows: buildCtrlRows() };
    ({ container, root } = await mount({ ds, stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    const table = container.querySelector('table');
    expect(table).toBeTruthy();
    expect(table.textContent).not.toMatch(/register|employee|cashier/i);
  });

  it('after a run, CSV export fires with the real headers and the real figures', async () => {
    const ds = { ctrlRows: buildCtrlRows() };
    let clicks = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
    try {
      ({ container, root } = await mount({ ds, stores: STORES, onClose: () => {} }));
      const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
      await act(async () => { runBtn.click(); await Promise.resolve(); });

      const exportBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Export'));
      await act(async () => { exportBtn.click(); });
      // ActionMenu's open dropdown portals to document.body (task #119) -- no longer a
      // descendant of container.
      const csvItem = [...document.querySelectorAll('button')].find(b => b.textContent.includes('CSV'));
      await act(async () => { csvItem.click(); });

      expect(clicks).toHaveLength(1);
      expect(clicks[0]).toMatch(/^CashVariancePattern_/);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  // Drill-down (Reports-redesign drill-through pass, 2026-12-06) -- same Items/setDrillLoc
  // expand-in-place pattern conversion-efficiency.js's Items button established, here keyed by
  // the row's own (loc, day-of-week) compound key rather than loc alone.
  it('a "Days" click on the Monday row expands the real individual Monday dates behind its average', async () => {
    const ds = { ctrlRows: buildCtrlRows() };
    ({ container, root } = await mount({ ds, stores: STORES, onClose: () => {} }));
    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    // Find the Monday row (4 Mondays in the 28-day fixture) and click ITS own Days button --
    // not Sunday's or any other day-of-week's.
    const mondayRow = [...container.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes('Monday'));
    expect(mondayRow, 'no Monday row found').toBeTruthy();
    const daysBtn = [...mondayRow.querySelectorAll('button')].find(b => b.textContent === 'Days');
    expect(daysBtn).toBeTruthy();
    await act(async () => { daysBtn.click(); });

    expect(container.textContent).toContain('behind this average');
    // Every Monday in this fixture has the SAME cashOSAmt (80), same as the summary row's own
    // average -- "$80" alone can't distinguish "the drill rendered real rows" from "the drill
    // silently rendered nothing" (both show $80 somewhere on the page). Assert on the drill
    // TABLE's own row count instead: a second <table> with exactly 4 body rows (one per real
    // Monday date in the 28-day fixture), not the "No individual days found" empty state.
    expect(container.textContent).not.toContain('No individual days found');
    const tables = [...container.querySelectorAll('table')];
    expect(tables.length).toBe(2); // summary table + drill table
    const drillBodyRows = tables[1].querySelectorAll('tbody tr');
    expect(drillBodyRows.length).toBe(4);
    for (const row of drillBodyRows) expect(row.textContent).toContain('$80');
    // Privacy-safe by construction still holds in the drill table(s), not just the summary
    // table -- scoped to <table> elements since the panel's own explanatory prose legitimately
    // contains "register or employee" (see the test above).
    for (const table of tables) {
      expect(table.textContent).not.toMatch(/register|employee|cashier/i);
    }

    const hideBtn = [...mondayRow.querySelectorAll('button')].find(b => b.textContent === 'Hide days');
    expect(hideBtn).toBeTruthy();
  });
});
