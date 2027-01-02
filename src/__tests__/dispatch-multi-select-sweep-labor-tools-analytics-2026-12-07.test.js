// @vitest-environment happy-dom
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- labor-tools.js's LaborAnalyticsPanel
// IS a genuine multi:true candidate found while working through the ~45 un-evaluated
// `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog never reached:
// `selLoc` keeps its own 'all'|'ok'|'fl'|loc string shape (same as labor-analysis.js/
// skills-matrix.js), so this adds the identical parallel `multiLocs` state ahead of it. Its own
// Rankings tab and per-store table already compare every store's own stats side by side, so an
// arbitrary custom combination of stores is a real comparison use, not a single-store drill-down
// -- the DARDaypartPanel sibling in this same file (mode:'store', documented single-store by
// design) was explicitly left alone, confirming this isn't a blind file-wide flip.
//
// Renders the REAL LaborAnalyticsPanel, picks 2 of 3 real stores in the dropdown multi-select,
// and confirms the per-store table narrows to exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

import { LaborAnalyticsPanel } from '../views/labor-tools.js';
import { _resetLazyFillForTests } from '../engine/metric-source.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOCS = ['3708', '5183', '6178'];
const days = [1, 3, 6].map(n => new Date(Date.now() - n * 864e5));

function autoOnlyDs() {
  const ds = { qsrActSummaryRows: [], opsLaborRows: [] };
  for (const loc of LOCS) {
    for (const d of days) {
      ds.qsrActSummaryRows.push({ loc, date: d, sales: 12000, tpph: 5.4, actHrs: 210, actVsNeed: -8 });
      ds.opsLaborRows.push({ loc, date: d, laborDollar: 2700, otHrs: 3.2, otDollar: 145 });
    }
  }
  return ds;
}

const STORES = LOCS.map(loc => ({ loc }));

describe('LaborAnalyticsPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  beforeEach(() => {
    _resetLazyFillForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the per-store table to exactly those two', async () => {
    const ds = autoOnlyDs();
    act(() => {
      root.render(React.createElement(LaborAnalyticsPanel, { stores: STORES, ds, settings: {}, onClose: () => {}, embedded: true }));
    });

    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Chickasha-So 4th');
    expect(container.textContent).toContain('Chipley-St Rd 77');

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    act(() => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    act(() => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // The checklist's own row list legitimately still lists every store as a pickable candidate
    // even once narrowed, so strip those rows before the "not rendered" check (same caveat
    // dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's own multi-select
    // test documents).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select, [role="checkbox"]').forEach(s => s.remove());
    expect(clone.textContent).toContain('Ardmore-Broadway');
    expect(clone.textContent).toContain('Chickasha-So 4th');
    expect(clone.textContent).not.toContain('Chipley-St Rd 77');
  });
});
