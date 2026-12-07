// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- forms-reviews-panel.js's
// FormsReviewsPanel IS a genuine multi:true candidate found while working through the ~45
// un-evaluated `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog
// never reached: `locs` already goes through `locationSelectorLocs(scope, tree)` directly (pure
// one-line add, same shape as forms-panel.js's own sibling conversion in this sweep), feeding the
// data fetch itself -- a genuine cross-store reviews rollup, exportable (LazyExportDropdown), not
// a single-store drill-down.
//
// Renders the REAL FormsReviewsPanel, picks 2 of 3 real stores in the dropdown multi-select, and
// confirms the real loader is called with exactly those two locs.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadQsrFormsReviewsMock = vi.fn();

vi.mock('../lib/supabase.js', () => ({
  loadQsrFormsReviews: (...args) => loadQsrFormsReviewsMock(...args),
}));

import { FormsReviewsPanel } from '../views/forms-reviews-panel.js';

const SHIFT_MGR_ID = '24409bc6-a228-473b-b070-ed4160f3c93a';
function row(loc) {
  return {
    loc, formId: SHIFT_MGR_ID, formTitle: 'MCDOK Shift Manager Review',
    startedAt: '2026-10-08T19:00:00.000Z', totalQuestions: 58, answeredQuestions: 55,
    completionRatio: 55 / 58, reviewerUserId: null, reviewedWith: [], isConfidential: true,
    sharedWith: [], isDeleted: false,
    scorePointsPossible: 100, scorePointsReceived: 60, scorePct: 60,
    content: [], contentAvailable: true,
  };
}

async function flush(container, maxTicks = 15) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

describe('FormsReviewsPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  beforeEach(() => {
    loadQsrFormsReviewsMock.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 real stores in the dropdown multi-select re-fetches with exactly those two locs', async () => {
    loadQsrFormsReviewsMock.mockResolvedValue([row('0003708')]);
    const stores = [{ loc: '3708' }, { loc: '5183' }, { loc: '6178' }];

    await act(async () => { root.render(React.createElement(FormsReviewsPanel, { stores, onClose: vi.fn() })); });
    await flush(container);
    // Initial 'all' scope resolves to every store in the passed `stores` prop (locationSelectorLocs'
    // own contract) -- undefined only happens when the resolved array is itself empty, not for 'all'.
    expect(loadQsrFormsReviewsMock).toHaveBeenLastCalledWith(expect.objectContaining({ locs: expect.arrayContaining(['3708', '5183', '6178']) }));

    const select = container.querySelector('select[multiple]');
    expect(select, 'dropdown multi-select not found').toBeTruthy();
    const opt3708 = [...select.options].find(o => o.value === '3708');
    const opt5183 = [...select.options].find(o => o.value === '5183');
    expect(opt3708 && opt5183, 'expected store options not found in the multi-select').toBeTruthy();
    opt3708.selected = true;
    opt5183.selected = true;
    await act(async () => { select.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(container);

    expect(loadQsrFormsReviewsMock).toHaveBeenLastCalledWith(expect.objectContaining({ locs: expect.arrayContaining(['3708', '5183']) }));
    const lastCallLocs = loadQsrFormsReviewsMock.mock.calls.at(-1)[0].locs;
    expect(lastCallLocs.length).toBe(2);
    expect(lastCallLocs).not.toContain('6178');
  });
});
