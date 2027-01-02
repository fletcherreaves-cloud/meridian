// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Custom Report Builder owner note: "convert its
// current flat dropdown layout to cascading/multi-select dropdowns (same UX pattern other
// report builders in this app use)." ReportShell's LocationSelector was the one single-pick
// flat dropdown holdout (variant:'dropdown' with no multi:true) against dozens of other panels
// already on variant:'dropdown', multi:true (grouped-by-state multi-select + "+ Add group"
// quick-pick). Added an opt-in `locationMulti` prop, defaulting false so every OTHER
// ReportShell consumer (Loss Prevention Summary, Targets vs Actual, etc. — already covered by
// report-shell.test.js with no locationMulti passed) keeps today's single-pick behavior
// unchanged; Custom Report Builder turns it on (see custom-report-builder.js).
import { openLocationPicker, locationChoices } from './helpers/open-location-picker.js';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ReportShell, reportScopeLabel } from '../components/ReportShell.js';
import { buildLocationHierarchy } from '../components/PanelControls.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORES = [{ loc: '3708' }, { loc: '5183' }];
const INV_ORG_COORDS = { '3708': { state: 'OK', sup: 'Patch A' }, '5183': { state: 'FL', sup: 'Patch B' } };
const STORE_NAMES = { '3708': 'Ardmore', '5183': 'Freeport' };

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(ReportShell, props)); });
  return { container, root };
}

describe('reportScopeLabel -- multi level', () => {
  const tree = buildLocationHierarchy(STORES, INV_ORG_COORDS, STORE_NAMES);
  it('labels a multi-selection as "Custom (N stores)" instead of falling through to AllStores', () => {
    expect(reportScopeLabel({ level: 'multi', ids: ['3708'] }, tree)).toBe('Custom (1 store)');
    expect(reportScopeLabel({ level: 'multi', ids: ['3708', '5183'] }, tree)).toBe('Custom (2 stores)');
    expect(reportScopeLabel({ level: 'multi', ids: [] }, tree)).toBe('Custom (0 stores)');
  });
});

describe('ReportShell -- locationMulti opt-in', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('defaults to the single-pick Location button when locationMulti is not passed (unchanged for every other ReportShell consumer)', async () => {
    ({ container, root } = await mount({
      title: 'Report', stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
      onRun: vi.fn(), getExportData: () => ({ title: 't', headers: [], rows: [] }), children: null,
    }));
    const pop = await openLocationPicker(container);
    expect(locationChoices(pop).some(t => t.includes('Ardmore'))).toBe(true);
    expect(pop.querySelector('[role="checkbox"]')).toBeNull(); // one pick, not a checklist
  });

  // 2026-12-14 (location-selector rollout, owner's 2nd message: "make sure they both have the
  // circle selection options") -- ReportShell's locationMulti:true path now renders the SAME
  // circle-row ('checklist' variant) UI the rest of the app's multi-select pickers use, not the
  // plain native <select multiple> listbox this test used to assert. The "+ Add group" quick-pick
  // dropdown is unchanged (owner explicitly said to keep it) and is still a real <select>.
  it('renders circle rows (not a native <select multiple>) + the quick-add group dropdown when locationMulti is true, and Run passes every checked store', async () => {
    const onRun = vi.fn(async () => {});
    ({ container, root } = await mount({
      title: 'Custom Report Builder', stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
      locationMulti: true, onRun, getExportData: () => ({ title: 't', headers: [], rows: [] }), children: null,
    }));
    expect(container.querySelector('select[multiple]')).toBeNull();
    const picker = await openLocationPicker(container);
    const quickAdd = [...picker.querySelectorAll('select')].find(s => [...s.options].some(o => o.textContent.includes('Add group')));
    expect(quickAdd, 'expected the "+ Add group" quick-pick dropdown').toBeTruthy();

    const rows = [...picker.querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const ardmoreRow = rows.find(r => r.textContent.includes('Ardmore'));
    expect(ardmoreRow, 'expected a circle row for Ardmore').toBeTruthy();
    await act(async () => { ardmoreRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const runBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report');
    await act(async () => { runBtn.click(); await Promise.resolve(); });

    expect(onRun.mock.calls[0][0].locs).toEqual(['3708']);
    expect(onRun.mock.calls[0][0].scope).toBe('Custom (1 store)');
  });
});
