// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- forms-panel.js's FormsCompletionPanel
// IS a genuine multi:true candidate found while working through the ~45 un-evaluated
// `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog never reached:
// `locs` already goes through `locationSelectorLocs(scope, tree)` directly (pure one-line add,
// same shape as pricing-engine.js/top-bottom-performers.js), and computeFormSummary produces a
// genuine district-wide completion rollup across whatever scope is picked -- a real "one combined
// output across a chosen set of stores" case, not a single-store drill-down.
//
// Renders the REAL FormsCompletionPanel, picks 2 of 3 real stores in the dropdown multi-select,
// and confirms the real loader is called with exactly those two locs (the live wiring from the
// multi-select through locationSelectorLocs into the actual data fetch, not just the UI control).
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadQsrFormsCompletionMock = vi.fn();

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadQsrFormsCompletion: (...args) => loadQsrFormsCompletionMock(...args),
}));

import { FormsCompletionPanel } from '../views/forms-panel.js';

const FORM_A = 'aaaaaaaa-0000-4000-8000-000000000001';
function row(loc) {
  return { loc, formId: FORM_A, formTitle: 'Breakfast Pre-Shift', occurrenceKey: '2026-08-19T11:00:00Z', statusState: 'completed', missed: false, hasResponse: true };
}

async function flush(container, maxTicks = 15) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('FormsCompletionPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  beforeEach(() => {
    loadQsrFormsCompletionMock.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select re-fetches with exactly those two locs', async () => {
    loadQsrFormsCompletionMock.mockResolvedValue([row('3708')]);
    const stores = [{ loc: '3708' }, { loc: '5183' }, { loc: '6178' }];

    await act(async () => { root.render(React.createElement(FormsCompletionPanel, { stores, onClose: vi.fn() })); });
    await flush(container);
    // Initial 'all' scope resolves to every store in the passed `stores` prop (locationSelectorLocs'
    // own contract) -- undefined only happens when the resolved array is itself empty, not for 'all'.
    expect(loadQsrFormsCompletionMock).toHaveBeenLastCalledWith(expect.objectContaining({ locs: expect.arrayContaining(['3708', '5183', '6178']) }));

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(container);

    expect(loadQsrFormsCompletionMock).toHaveBeenLastCalledWith(expect.objectContaining({ locs: expect.arrayContaining(['3708', '5183']) }));
    const lastCallLocs = loadQsrFormsCompletionMock.mock.calls.at(-1)[0].locs;
    expect(lastCallLocs.length).toBe(2);
    expect(lastCallLocs).not.toContain('6178');
  });
});
