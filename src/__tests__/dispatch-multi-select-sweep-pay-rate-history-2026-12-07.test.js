// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- pay-rate-history.js IS a genuine
// multi:true candidate found while working through the ~45 un-evaluated `h(LocationSelector,`
// call sites panel-contract.md's "Not wired today" backlog never reached: `scopedLocSet` already
// goes through `locationSelectorLocs(locSel, locTree)` directly (pure one-line add, same shape
// as pricing-engine.js), and the report (every detected pay-rate change across the chosen scope,
// plus its net annualized impact) is exactly the "one combined output across a chosen set of
// stores" the judgment test asks for -- a real cross-store comparison report, already role-gated
// (Owner/Admin/DO only) the same way the single-pick scope already was, so multi:true widens no
// access, only which already-reachable stores can be combined in one run.
//
// Renders the REAL PayRateHistoryPanel, picks 2 of 2 real stores in the native multi-select
// dropdown, and confirms both stores' changes are counted while a third, unselected store's
// change is excluded.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { PayRateHistoryPanel } from '../views/pay-rate-history.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadLifeLenzShiftPay: vi.fn(async () => []),
    loadLifeLenzShiftAssignments: vi.fn(async () => []),
    logAppAccess: vi.fn(async () => ({ error: null })),
  };
});

const STORES = [{ loc: '3708' }, { loc: '5183' }, { loc: '6178' }];

describe('PayRateHistoryPanel -- multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('picking 2 of 3 stores in the dropdown multi-select narrows the change list + count to exactly those', async () => {
    const ds = {
      employeePayRateChanges: [
        { source: 'qsr_tenure', loc: '3708', personKey: 'g1', employeeName: 'J Mgr', jobTitle: 'General Manager', priorRate: 18, newRate: 19, effectiveDate: '2026-09-01' },
        { source: 'qsr_tenure', loc: '5183', personKey: 'g2', employeeName: 'K Mgr', jobTitle: 'General Manager', priorRate: 17, newRate: 18, effectiveDate: '2026-09-01' },
        { source: 'qsr_tenure', loc: '6178', personKey: 'g3', employeeName: 'L Mgr', jobTitle: 'General Manager', priorRate: 16, newRate: 17, effectiveDate: '2026-09-01' },
      ],
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(PayRateHistoryPanel, { ds, stores: STORES, onClose: () => {} }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain('3 changes detected');

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    const storeRows = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Custom (2 stores)');
    expect(container.textContent).toContain('2 changes detected');
    expect(container.textContent).toContain('J Mgr');
    expect(container.textContent).toContain('K Mgr');
    expect(container.textContent).not.toContain('L Mgr');
  });
});
