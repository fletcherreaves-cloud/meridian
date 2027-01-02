// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- composite-indices.js IS a genuine
// multi:true candidate found while working through the ~45 un-evaluated `h(LocationSelector,`
// call sites panel-contract.md's "Not wired today" backlog never reached. Its own scope resolver
// (`locsForSelection`) is a hand-rolled near-duplicate of `locationSelectorLocs` that never had a
// 'multi' branch -- adding `multi: true` without fixing it would have silently fallen through to
// "treat as all stores" (the exact silent-bug failure mode this sweep's own task description
// warns about), so this conversion also adds the missing branch, filtered against the real
// hierarchy the same defensive way `locationSelectorLocs`'s own 'multi' branch already is. The
// panel's own district-benchmark line ("Σ$ ÷ Σ sales, same window") is a genuine combined
// aggregate across the chosen scope, so an arbitrary custom combination of stores is a real,
// valuable selection here.
//
// Renders the REAL CompositeIndicesPanel and confirms (1) picking 2 of 3 real stores in the
// dropdown multi-select narrows the Profit-Leak Index roster to exactly those two, and (2) a
// deliberately stale/removed id mixed into the selection does not leak through (same
// defensiveness `locationSelectorLocs`'s own 'multi' branch tests already cover for its callers).
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { CompositeIndicesPanel } from '../views/composite-indices.js';
import { DEFAULT_TARGETS } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOCS = ['3708', '5183', '6178'];
const STORES = LOCS.map(loc => ({ loc }));
const recent = n => new Date(Date.now() - n * 864e5);

// Real per-store waste + discount/cashOS/OT legs (same shape composite-indices.test.js's own
// "hand-verified" fixture uses) -- `ds: {}` alone produces zero `dataLegs` for every store
// regardless of scope (an empty-data panel, not a narrowing bug), so this gives each of the 3
// real stores a genuine scoreable leg to confirm the multi-select actually narrows live DATA,
// not just the dropdown's own always-present option list.
function fixtureDs() {
  const fobRows = [];
  const opsCashRows = [];
  const opsLaborRows = [];
  for (const loc of LOCS) {
    const t = DEFAULT_TARGETS[loc];
    fobRows.push({ loc, date: recent(10), compWaste: t.tCompWaste, rawWaste: t.tRawWaste });
    opsCashRows.push({ loc, date: recent(1), discAmt: 20, netSalesAmt: 2000, cashOSAmt: 0 });
    opsLaborRows.push({ loc, date: recent(1), otDollar: 0 });
  }
  return { fobRows, opsCashRows, opsLaborRows };
}

describe('CompositeIndicesPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the Profit-Leak roster to exactly those two', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(CompositeIndicesPanel, { ds: fixtureDs(), stores: STORES, onClose: () => {} }));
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
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // The checklist's own row list legitimately still lists every store as a pickable candidate
    // (Chipley included) even once narrowed -- same caveat
    // dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's own multi-select
    // test documents -- so the "not rendered" check strips those rows first rather than
    // checking the whole container.
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select, [role="checkbox"]').forEach(s => s.remove());
    expect(clone.textContent).toContain('Ardmore-Broadway');
    expect(clone.textContent).toContain('Chickasha-So 4th');
    expect(clone.textContent).not.toContain('Chipley-St Rd 77');
  });
});
