// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- graded-visits.js IS a genuine
// multi:true candidate found while working through the ~45 un-evaluated `h(LocationSelector,`
// call sites panel-contract.md's "Not wired today" backlog never reached: `selLoc` keeps its own
// 'all'|'fl'|'ok'|'__patch__X'|loc string shape (same as labor-analysis.js/skills-matrix.js/
// dt-speedofservice.js), so this adds the identical parallel `multiLocs` state ahead of it. The
// panel's own `stats` (avg score, pass rate across the chosen scope) is a genuine combined
// aggregate, plus real CSV/print export -- a real cross-store report, not a single-store
// drill-down.
//
// Renders the REAL GradedVisitsPanel (mocking loadGradedVisits, same as this repo's other
// supabase-backed panel tests), picks 2 of 3 real stores in the dropdown multi-select, and
// confirms the visit list + count narrow to exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadGradedVisitsMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadGradedVisits: (...args) => loadGradedVisitsMock(...args),
  saveGradedVisits: vi.fn(),
  loadVisitDAR: vi.fn(),
}));

import { GradedVisitsPanel } from '../views/graded-visits.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function visit(store, score) {
  return { id: store + '-v1', store, score, reportType: 'CFV', dateISO: '2026-09-01', visitTime: null };
}

async function flush(container, maxTicks = 15) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('GradedVisitsPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select narrows the visit count/roster to exactly those two', async () => {
    loadGradedVisitsMock.mockResolvedValue([visit('3708', 95), visit('5183', 85), visit('6178', 75)]);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(GradedVisitsPanel, { ds: {}, onClose: () => {} })); });
    await flush(container);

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
    await flush(container);

    // The multi-select's own <option> list legitimately still lists every store as a pickable
    // candidate even once narrowed, so strip the <select> subtrees before the "not rendered"
    // check (same caveat dispatch-sweep-panel-contract-visit-readiness-multi-2026-12-01.test.js's
    // own multi-select test documents).
    const clone = container.cloneNode(true);
    clone.querySelectorAll('select, [role="checkbox"]').forEach(s => s.remove());
    expect(clone.textContent).toContain('Ardmore-Broadway');
    expect(clone.textContent).toContain('Chickasha-So 4th');
    expect(clone.textContent).not.toContain('Chipley-St Rd 77');
  });
});
