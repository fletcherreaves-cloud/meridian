// @vitest-environment happy-dom
// @ts-nocheck
// Owner-requested 2026-11-04 ("Under Smart Targets, let's expand the lookback periods
// available... pre-defined options as well as a custom option") was originally built into
// features/smart-targets.js's computeSmartTargets (a 5th lookbackWeeks param) -- fully
// implemented and tested (dispatch-smart-targets-lookback-2026-11-04.test.js), but that whole
// file turned out to be dead code: its SmartTargetPanel had no reachable nav entry or in-app
// link, only a URL deep-link nobody used. The request never actually reached the owner.
//
// Found during the 2026-12-04 strategic review's "retire the dormant v1 file" cleanup; fixed
// in the same pass rather than just deleted. Delivered fresh against the REAL, reachable panel
// (views/smart-targets.js's SmartTargetsPanel) -- windowDays there was already a generic numeric
// parameter with no validation restricting it to the 3 preset values, so this is a UI-only
// addition (a "Custom…" option + a bounded number input), not a port of the old engine code.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadDailySales: vi.fn(),
  loadGlimpse: vi.fn(),
  loadQsrFob: vi.fn(),
  loadQsrActSummary: vi.fn(),
  loadSmartTargetAdjustments: vi.fn(),
  saveSmartTargetAdjustment: vi.fn(),
  applyOfficialTargets: vi.fn(), loadMonthlyTargets: vi.fn().mockResolvedValue({}), loadProfileNames: vi.fn().mockResolvedValue({}),
}));

import { loadDailySales, loadQsrFob, loadSmartTargetAdjustments } from '../lib/supabase.js';
import { SmartTargetsPanel } from '../views/smart-targets.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const recent = n => new Date(Date.now() - n * 864e5);

function buildSalesRows() {
  const rows = [];
  for (let n = 3; n <= 100; n += 3) rows.push({ loc: '3708', date: recent(n), sales: 3000 });
  return rows;
}

describe('SmartTargetsPanel — custom lookback (owner request 2026-11-04, delivered 2026-12-04)', () => {
  let container, root;
  beforeEach(() => {
    loadDailySales.mockResolvedValue(buildSalesRows());
    loadQsrFob.mockResolvedValue([]);
    loadSmartTargetAdjustments.mockResolvedValue({});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.clearAllMocks(); });

  const NOOP = () => {};
  const lookbackSelect = () => [...container.querySelectorAll('select')].find(s => s.title === 'Lookback: how far back to learn from');

  it('offers Custom… alongside the 3 preset windows', async () => {
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: {}, stores: [{ loc: '3708' }], settings: {}, onClose: NOOP, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const sel = lookbackSelect();
    expect(sel, 'lookback select not found').toBeTruthy();
    const labels = [...sel.options].map(o => o.textContent);
    expect(labels).toEqual(['Lookback 60d', 'Lookback 90d', 'Lookback 180d', 'Custom…']);
  });

  it('selecting Custom… reveals a bounded number input and defaults it to 120', async () => {
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: {}, stores: [{ loc: '3708' }], settings: {}, onClose: NOOP, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    expect(container.querySelector('input[type="number"][title^="Custom lookback"]')).toBeNull();

    const sel = lookbackSelect();
    await act(async () => { sel.value = 'custom'; sel.dispatchEvent(new Event('change', { bubbles: true })); });

    const customInput = container.querySelector('input[type="number"][title^="Custom lookback"]');
    expect(customInput, 'custom lookback input did not appear').toBeTruthy();
    expect(customInput.value).toBe('120');
    expect(lookbackSelect().value).toBe('custom'); // stays on Custom, doesn't snap back to a preset
  });

  it('typing a custom value clamps to the 7-730 day bounds', async () => {
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: {}, stores: [{ loc: '3708' }], settings: {}, onClose: NOOP, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const sel = lookbackSelect();
    await act(async () => { sel.value = 'custom'; sel.dispatchEvent(new Event('change', { bubbles: true })); });

    const typeCustom = async (value) => {
      const input = container.querySelector('input[type="number"][title^="Custom lookback"]');
      // Plain `input.value = x` bypasses React's own value tracker, which patches the native
      // setter specifically to notice a real change -- without routing through that setter,
      // the 'input' event fires but e.target.value reads as unchanged and onChange never runs,
      // leaving the raw unclamped DOM value in place. Matches this repo's own established
      // pattern (see dispatch-perf-review-autofill-window-widen-2026-10-13.test.js).
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      await act(async () => { setter.call(input, String(value)); input.dispatchEvent(new Event('input', { bubbles: true })); });
      return container.querySelector('input[type="number"][title^="Custom lookback"]');
    };

    expect((await typeCustom(3)).value).toBe('7');     // below floor -> clamps up to 7
    expect((await typeCustom(5000)).value).toBe('730'); // above ceiling -> clamps down to 730
    expect((await typeCustom(45)).value).toBe('45');    // in range -> passes through unchanged
  });

  it('switching back to a preset hides the custom input again', async () => {
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: {}, stores: [{ loc: '3708' }], settings: {}, onClose: NOOP, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const sel = lookbackSelect();
    await act(async () => { sel.value = 'custom'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.querySelector('input[type="number"][title^="Custom lookback"]')).toBeTruthy();

    await act(async () => { lookbackSelect().value = '60'; lookbackSelect().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.querySelector('input[type="number"][title^="Custom lookback"]')).toBeNull();
    expect(lookbackSelect().value).toBe('60');
  });
});
