// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- labor-allocation.js's "By Store" tab
// IS a genuine multi:true candidate found while working through the ~45 un-evaluated
// `h(LocationSelector,` call sites panel-contract.md's "Not wired today" backlog never reached:
// `storeLocFilterLocs` already goes through `locationSelectorLocs(storeLocSel, storeLocTree)`
// directly (pure one-line add, same shape as pricing-engine.js) -- the own code comment even
// says this selector mirrors "the identical shape labor-tools.js's LaborAnalyticsPanel already
// uses." Narrowing the multi-store VLH-vs-actual table to an arbitrary cross-patch combination
// of stores is a genuine comparison use, not a single-store drill-down.
//
// Renders the REAL LaborAllocationPanel, picks 2 of 3 real stores in the dropdown multi-select,
// and confirms the By Store table narrows to exactly those two.
import { openLocationPicker } from './helpers/open-location-picker.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadDailyActivityRange: vi.fn(),
  loadStoreLaborConfig: vi.fn(),
  loadVlhStoreConfigs: vi.fn(),
  loadVlhGuideHours: vi.fn(),
  loadDaypartTpphTargets: vi.fn(),
  saveDaypartTpphTarget: vi.fn(),
}));

import { loadDailyActivityRange, loadStoreLaborConfig, loadVlhStoreConfigs, loadVlhGuideHours, loadDaypartTpphTargets } from '../lib/supabase.js';
import { LaborAllocationPanel } from '../views/labor-allocation.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const HOUR_SLOTS = ['05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28'];
const LOCS = ['0003708', '0005183', '0006178'];

function buildRows() {
  const rows = [];
  const days = ['2026-08-10', '2026-08-11'];
  for (const dt of days) {
    for (const slot of HOUR_SLOTS) {
      const h = parseInt(slot, 10);
      const isLateNight = h === 5 || h >= 24;
      for (const loc of LOCS) {
        rows.push({
          loc, dt, hour_slot: slot,
          dt_trans_cnt: isLateNight ? 4 : 12,
          actual_punched_hours: isLateNight ? 3 : 8,
          total_needed_hours: isLateNight ? 2.5 : 7,
          total_scheduled_hours: isLateNight ? 3 : 7.5,
          actual_punched_dollars: isLateNight ? 45 : 120,
          dt_untilserve: isLateNight ? 4 * 180000 : 12 * 150000,
        });
      }
    }
  }
  return rows;
}

describe('LaborAllocationPanel -- By Store multi:true (multi-select sweep, 2026-12-07)', () => {
  let container, root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    loadVlhStoreConfigs.mockResolvedValue({});
    loadVlhGuideHours.mockResolvedValue([]);
    loadDaypartTpphTargets.mockResolvedValue({});
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.clearAllMocks();
  });

  it('picking 2 of 3 real stores in the By Store dropdown multi-select narrows the table to exactly those two', async () => {
    loadDailyActivityRange.mockResolvedValue(buildRows());
    loadStoreLaborConfig.mockResolvedValue({});
    const stores = [{ loc: '3708' }, { loc: '5183' }, { loc: '6178' }];

    await act(async () => {
      root.render(React.createElement(LaborAllocationPanel, { ds: {}, stores, settings: {}, onClose: () => {}, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const storeTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'By Store');
    expect(storeTabBtn).toBeTruthy();
    await act(async () => { storeTabBtn.click(); });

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
