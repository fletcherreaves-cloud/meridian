// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- labor-analysis.js's Report tab IS a
// genuine multi:true candidate found while working through the ~45 un-evaluated
// `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog never reached:
// `scope` keeps its own 'all'|'fl'|'ok'|'__patch__X'|loc string shape (same as skills-matrix.js/
// dt-speedofservice.js/graded-visits.js), so this adds the identical parallel `multiLocs` state
// ahead of it. The Report table already produces real district subtotals across the chosen
// scope (dollar-weighted, never a mean of %s), so a custom cross-state combination is a genuine
// comparison use, not a single-store drill-down.
//
// Renders the REAL LaborAnalysisPanel, picks 2 of 3 real stores in the dropdown multi-select, and
// confirms the Report table narrows to exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadLifeLenzSchedule: () => Promise.resolve([]),
    loadLifeLenzLaborWeek: () => Promise.resolve({ weekStart: null, rows: {} }),
    loadStoreLaborConfig: () => Promise.resolve({}),
  };
});

const { LaborAnalysisPanel } = await import('../views/labor-analysis.js');
const h = React.createElement;

// Fallback path (ds.laborAnalysis), used when the labor-week DB is empty -- the same band1 shape
// S3708 in labor-analysis.test.js uses, for 3 real stores.
function band1(loc) {
  return {
    loc, salesFcst: 74379, laborPctActual: 0.2519, gcFcst: 7443,
    hoursFcst: 1109.0, hoursSched: 1500.5,
    schedFixedPct: 0.026, tpph: 4.96, rate: 13.14, laborTargetOrg: 0.215,
  };
}
const DS = {
  laborAnalysis: {
    weekStart: '2026-08-10',
    stores: [
      { loc: '3708', band1: band1('3708'), config: {} },
      { loc: '5183', band1: band1('5183'), config: {} },
      { loc: '6178', band1: band1('6178'), config: {} },
    ],
  },
};

describe('LaborAnalysisPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the Report table to exactly those two', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(h(LaborAnalysisPanel, { ds: DS, settings: {}, onClose: () => {}, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });

    expect(container.textContent).toContain('3708');
    expect(container.textContent).toContain('5183');
    expect(container.textContent).toContain('6178');

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // The checklist's own row list legitimately still lists every store as a pickable candidate
    // even once narrowed, so strip those rows before the "not rendered" check (same caveat
    // dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's own multi-select
    // test documents).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select, [role="checkbox"]').forEach(s => s.remove());
    expect(clone.textContent).toContain('3708');
    expect(clone.textContent).toContain('5183');
    expect(clone.textContent).not.toContain('6178');
  });
});
