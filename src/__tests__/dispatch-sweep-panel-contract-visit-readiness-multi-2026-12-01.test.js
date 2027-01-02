// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (2026-12-01) -- the panel-contract.md backlog named
// "visit-readiness.js/checklist-fill.js's own reporting surfaces" as the next multi:true
// candidates. Measured both before touching anything (per this repo's "measure, don't reason"
// rule): visit-readiness.js IS a genuine candidate -- same locScope -> scope-string -> locs
// translation shape as weekly-count-status-report.js/count-timing-report.js/
// missed-count-report.js, already converted under this exact dimension on 2026-11-10.
// checklist-fill.js is NOT a candidate -- it's a single-store action (fill one checklist for one
// store), not a cross-store report, so it was left alone (see panel-contract.md's update).
//
// Renders the REAL VisitReadinessPanel (same "render the real component" standard every other
// dispatch test in this repo uses) against three real stores already in DEFAULT_TARGETS/
// STORE_NAMES (3708/5183/6178, same trio weekly-count-status-report.test.js's own multi test
// uses), picks two of three in the native multi-select, and confirms the roster narrows to
// exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DEFAULT_TARGETS } from '../constants.js';

const recent = n => new Date(Date.now() - n * 864e5);

// Same fixture shape as visit-readiness.test.js's own goodRows() -- a store comfortably
// beating its targets, so every store renders with real, non-empty data.
function goodRows(loc) {
  const t = DEFAULT_TARGETS[loc];
  const days = [recent(1), recent(3), recent(6)];
  return {
    glimpse: days.map(d => ({ loc, date: d, oepe: t.tOepe * 0.85, kvst: t.tKvst * 0.8, laborPct: t.tCrewLabor * 0.92 })),
    ops: days.map(d => ({ loc, date: d, park: t.tPark * 0.7, r2p: t.tR2p * 0.85 })),
    labor: days.map(d => ({ loc, date: d, tpph: t.tTpph * 1.15, laborPct: t.tCrewLabor * 0.92 })),
    sched: days.map(d => ({ loc, date: d, schVsIdealDiff: 1 })),
    smg: [{ loc, year: 2026, month: 6, accuracyB2B: 98, overallProblem: 4, osatB2B: 94 }],
    ctrl: days.map(d => ({ loc, date: d, tRedAPct: t.tRedAPct * 0.6 })),
    fob: [{ loc, date: recent(10), compWaste: t.tCompWaste * 0.7, rawWaste: t.tRawWaste * 0.7, statVar: t.tStatLoss * 0.7 }],
  };
}
function mkDs(...locs) {
  const ds = { glimpseRows: [], opsRows: [], laborRows: [], schedRows: [], smgFullscale: [], ctrlRows: [], fobRows: [] };
  for (const loc of locs) {
    const s = goodRows(loc);
    ds.glimpseRows.push(...s.glimpse); ds.opsRows.push(...s.ops); ds.laborRows.push(...s.labor);
    ds.schedRows.push(...s.sched); ds.smgFullscale.push(...s.smg); ds.ctrlRows.push(...s.ctrl); ds.fobRows.push(...s.fob);
  }
  return ds;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { VisitReadinessPanel } = await import('../views/visit-readiness.js');

describe('VisitReadinessPanel -- multi:true (sweep:panel-contract, 2026-12-01)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  it('picking 2 of 3 stores narrows the roster to exactly those, labeled "Custom (2 stores)"', async () => {
    const ds = mkDs('3708', '5183', '6178');

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(VisitReadinessPanel, { ds, onClose: () => {} }));
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    });

    // Before narrowing: all three stores' names are on screen.
    expect(container.textContent).toContain('Ardmore-Broadway');     // 3708
    expect(container.textContent).toContain('Chickasha-So 4th');     // 5183
    expect(container.textContent).toContain('Chipley-St Rd 77');     // 6178

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('Ardmore-Broadway'));
    const row5183 = storeRows.find(r => r.textContent.includes('Chickasha-So 4th'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(container.textContent).toContain('Custom (2 stores) · 2 with data');
    // Scope the "not rendered" check to the roster table itself (after its own header), not
    // the whole container -- the multi-select's own <option> list legitimately still lists
    // every store as a pickable candidate, Chipley included, so a container-wide check would
    // wrongly fail on that unrelated text.
    const roster = container.textContent.split('Days since visit')[1] || '';
    expect(roster).toContain('Ardmore-Broadway');
    expect(roster).toContain('Chickasha-So 4th');
    expect(roster).not.toContain('Chipley-St Rd 77');
  });
});
