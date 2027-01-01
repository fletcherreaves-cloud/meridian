// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- squadle-checklist-panel.js IS a
// genuine multi:true candidate found while working through the ~45 un-evaluated
// `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog never reached:
// `selLoc` keeps its own 'all'|'fl'|'ok'|'__patch__X'|loc string shape (same as labor-analysis.js/
// skills-matrix.js/graded-visits.js), so this adds the identical parallel `multiLocs` state ahead
// of it. `computeSquadleSummary`'s district-wide completion-rate rollup is a genuine combined
// aggregate across the chosen scope, so an arbitrary custom combination of stores is a real,
// valuable selection here.
//
// Renders the REAL SquadleChecklistPanel, picks 2 of 3 real stores, and confirms the per-store
// rollup table narrows to exactly those two.
//
// 2026-12-14 UPDATE (location-selector rollout) -- this panel's LocationSelector converted from
// variant:'dropdown' (a native <select multiple>) to variant:'checklist' (circle rows), so the
// picking mechanism below changed from driving a <select>'s .selected/change event to clicking
// each store's own circle row. The assertion this test exists for (narrows the rollup to exactly
// the picked stores) is unchanged.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SquadleChecklistPanel } from '../views/squadle-checklist-panel.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function action() {
  return { type: 'toggle', label: 'Test action', using: 'manual', value: 'Yes' };
}
function task() {
  return { kind: 'regular', name: 'Test task', actions: { 0: action() } };
}
function shift() {
  return { name: 'Start-Up', startTime: '05:00', endTime: '07:00', tasks: { 0: task() } };
}
function rawRow(loc) {
  // Within the panel's default 7-day window (now, not a fixed past date -- a fixed date would
  // age out of the window and read as "no data in scope," a false negative unrelated to location
  // scoping at all).
  return { loc, date: new Date(Date.now() - 864e5), shard: 'sqdl-prod-cd-001', data: { shifts: { 0: shift() } } };
}

describe('SquadleChecklistPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the per-store rollup to exactly those two', async () => {
    const ds = { squadleChecklistRows: [rawRow('3708'), rawRow('5183'), rawRow('6178')] };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(React.createElement(SquadleChecklistPanel, { ds, onClose: () => {} })); });

    expect(container.textContent).toContain('3708 — Ardmore-Broadway');
    expect(container.textContent).toContain('5183 — Chickasha-So 4th');
    expect(container.textContent).toContain('6178 — Chipley-St Rd 77');

    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708 — Ardmore-Broadway'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183 — Chickasha-So 4th'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    act(() => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    act(() => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // The checklist's own row list legitimately still lists every store as a pickable candidate
    // even once narrowed, so strip those rows before the "not rendered" check (same caveat the
    // old native-<select> version of this test documented for its <option> list).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select, [role="checkbox"]').forEach(s => s.remove());
    expect(clone.textContent).toContain('3708 — Ardmore-Broadway');
    expect(clone.textContent).toContain('5183 — Chickasha-So 4th');
    expect(clone.textContent).not.toContain('6178 — Chipley-St Rd 77');
  });
});
