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
// Renders the REAL SquadleChecklistPanel, picks 2 of 3 real stores in the dropdown multi-select,
// and confirms the per-store rollup table narrows to exactly those two.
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

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the per-store rollup to exactly those two', () => {
    const ds = { squadleChecklistRows: [rawRow('3708'), rawRow('5183'), rawRow('6178')] };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(React.createElement(SquadleChecklistPanel, { ds, onClose: () => {} })); });

    expect(container.textContent).toContain('3708 — Ardmore-Broadway');
    expect(container.textContent).toContain('5183 — Chickasha-So 4th');
    expect(container.textContent).toContain('6178 — Chipley-St Rd 77');

    const select = container.querySelector('select[multiple]');
    expect(select, 'dropdown multi-select not found').toBeTruthy();
    const opt3708 = [...select.options].find(o => o.value === '3708');
    const opt5183 = [...select.options].find(o => o.value === '5183');
    expect(opt3708 && opt5183, 'expected store options not found in the multi-select').toBeTruthy();
    opt3708.selected = true;
    opt5183.selected = true;
    act(() => { select.dispatchEvent(new Event('change', { bubbles: true })); });

    // The multi-select's own <option> list legitimately still lists every store as a pickable
    // candidate even once narrowed, so strip the <select> subtrees before the "not rendered"
    // check (same caveat dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's
    // own multi-select test documents).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select').forEach(s => s.remove());
    expect(clone.textContent).toContain('3708 — Ardmore-Broadway');
    expect(clone.textContent).toContain('5183 — Chickasha-So 4th');
    expect(clone.textContent).not.toContain('6178 — Chipley-St Rd 77');
  });
});
