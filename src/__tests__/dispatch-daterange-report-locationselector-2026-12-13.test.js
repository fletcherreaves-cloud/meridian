// @vitest-environment happy-dom
// @ts-nocheck
// Location-picker consistency ticket (2026-12-13) — DateRangeReport's "LOCATIONS" row
// (src/views/analytics.js) was a hand-rolled "All Stores" button + one flat
// `stores.map(s => btn(...))` row of every individual store, with no state/patch grouping —
// a duplicate of LocationSelector's own job (CLAUDE.md Dev Rules: "check whether a helper
// exists before writing one"), not the shared component. Converted to the real
// `LocationSelector` (mode:'full', variant:'pills', multi:true), translating at the boundary
// into this component's own pre-existing `selLocs` state shape (an array of loc strings, or the
// sentinel ['all']) that buildReport/exportCSV already read — same pattern this repo's
// panel-contract.md §3 documents for above-store-onepager.js's scopeToSelectorValue/
// selectorValueToScope.
//
// 2026-12-14 UPDATE (location-selector rollout) — this exact call site (mode:'full',
// variant:'pills', multi:true) converted again, to variant:'checklist' (circle rows), per the
// owner's "make sure they both have the circle selection options" ask. Updated this test's
// assertions from pill-button text to the checklist's circle-row shape; the underlying wiring
// (selLocs/CSV filename) this test actually proves is unchanged.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { openLocationPicker } from './helpers/open-location-picker.js';
import { DateRangeReport } from '../views/analytics.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Two real stores, different real states (INV_ORG_COORDS: 3708 = Ardmore, OK; 6178 = Chipley, FL)
// — same pair src/__tests__/dispatch-location-selector-custom-groups-2026-11-01.test.js-style
// tests already use, so the real LocationSelector hierarchy (states OK/FL, no patches/groups
// since customGroups isn't passed here) actually has something to render.
const STORES = [
  { loc: '3708', name: 'Ardmore-Broadway', opsScore: 80, ctrlScore: 80, p: {}, t: {} },
  { loc: '6178', name: 'Chipley', opsScore: 80, ctrlScore: 80, p: {}, t: {} },
];

function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(DateRangeReport, props)); });
  return { container, root };
}
function unmount({ container, root }) {
  act(() => { root.unmount(); });
  container.remove();
}

describe('DateRangeReport LOCATIONS row uses the real LocationSelector, not a hand-rolled button list', () => {
  it('renders LocationSelector\'s own All/state/store pills instead of the old "All Stores" button + flat store list', async () => {
    const ds = { loaded: true, storeIds: ['3708', '6178'] };
    const m = mount({ stores: STORES, ds, settings: {}, userEvents: {}, onClose: () => {} });
    const pop = await openLocationPicker(m.container);
    const buttons = [...pop.querySelectorAll('button')].map(b => b.textContent);
    // The checklist variant's own fixed toolbar labels, not the old hand-rolled "All Stores" text.
    expect(buttons).toContain('All');
    expect(buttons).not.toContain('All Stores');
    // Real state tier (a group header, not a pill button, in the checklist variant), which the
    // old flat `stores.map` row never had at all.
    expect(pop.textContent).toContain('Oklahoma');
    expect(pop.textContent).toContain('Florida');
    // Individual store circle rows still present (storeLabel renders "loc — name").
    const storeRows = [...pop.querySelectorAll('[role="checkbox"][data-kind="store"]')];
    expect(storeRows.some(r => r.textContent.includes('3708'))).toBe(true);
    expect(storeRows.some(r => r.textContent.includes('6178'))).toBe(true);
    unmount(m);
  });

  it('clicking a single store pill reaches this component\'s own selLocs state (multi:true wiring), proven via the CSV export filename it already builds from selLocs', async () => {
    // No laborRows in this fixture (deliberately — this test is about selLocs reaching the
    // export's scope string, not about buildReport's own metric sourcing, which the
    // drill-through dispatch's buildFixture() already covers with real laborRows), so the
    // generated report table itself stays empty; exportCSV still runs off selLocs regardless of
    // whether any rows were found; cf. dispatch-72-a4-daterange-export.test.js's own "AllStores"
    // case using the same empty-report-still-exports shape.
    const ds = { loaded: true, storeIds: ['3708', '6178'] };
    const m = mount({ stores: STORES, ds, settings: {}, userEvents: {}, onClose: () => {} });
    const origClick = HTMLAnchorElement.prototype.click;
    const clicks = [];
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };

    const storeRow = [...(await openLocationPicker(m.container)).querySelectorAll('[role="checkbox"][data-kind="store"]')]
      .find(r => r.textContent.includes('6178'));
    expect(storeRow, 'store circle row for 6178 not found').toBeTruthy();
    await act(async () => { storeRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const genBtn = [...m.container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
    await act(async () => {
      genBtn.click();
      await new Promise(r => setTimeout(r, 0));
      await new Promise(r => setTimeout(r, 0));
    });
    const csvBtn = [...m.container.querySelectorAll('button')].find(b => b.textContent.includes('CSV'));
    await act(async () => { csvBtn.click(); });

    // selLocs.length===1 branch of exportCSV's own `_scope` naming -> sNameC('6178').
    expect(clicks[0]).toContain('Chipley');
    HTMLAnchorElement.prototype.click = origClick;
    unmount(m);
  });

  it('"All Locations" keeps the pre-existing default (selLocs stays the \'all\' sentinel, CSV names AllStores)', async () => {
    const ds = { loaded: true, storeIds: [] };
    const m = mount({ stores: [], ds, settings: {}, userEvents: [], onClose: () => {} });
    const origClick = HTMLAnchorElement.prototype.click;
    const clicks = [];
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };

    const genBtn = [...m.container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
    await act(async () => { genBtn.click(); await Promise.resolve(); });
    const csvBtn = [...m.container.querySelectorAll('button')].find(b => b.textContent.includes('CSV'));
    await act(async () => { csvBtn.click(); });

    expect(clicks[0]).toContain('AllStores');
    HTMLAnchorElement.prototype.click = origClick;
    unmount(m);
  });
});
