// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: "change the location picker to the one i like please" -- flagged
// by screenshot against Users & Balances' "Role & Stores" modal, which rendered its individual-
// store multi-select as a plain native <select multiple> listbox (LocationSelector's existing
// variant:'dropdown'). New variant:'checklist' replaces the listbox with a per-store row and a
// round selection-circle indicator, keeping the SAME quick-add-group + All/Clear/count toolbar
// the dropdown variant already has.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LocationSelector } from '../components/PanelControls.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORES = [{ loc: '3708' }, { loc: '6178' }, { loc: '5183' }];
const INV = { '3708': { state: 'OK' }, '6178': { state: 'FL' }, '5183': { state: 'OK' } };
const NAMES = { '3708': 'Ardmore', '6178': 'Chipley', '5183': 'Chickasha' };

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return { container, root };
}

describe('LocationSelector -- variant:"checklist"', () => {
  it('renders no native <select multiple> listbox -- that is the exact thing being replaced', () => {
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: [] }, onChange: () => {},
    }));
    expect(container.querySelector('select[multiple]')).toBeNull();
  });

  it('renders one row with a selection circle per store, grouped by state', () => {
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: ['3708'] }, onChange: () => {},
    }));
    expect(container.textContent).toContain('Ardmore');
    expect(container.textContent).toContain('Chipley');
    // Scoped to data-kind="store" (task: location-selector rollout, 2026-12-14) -- these are
    // real store locs (Ardmore/Chipley/Chickasha), so once Patch/Operator tier rows exist
    // (added this same task) they ALSO render [role="checkbox"] rows for whichever real
    // patch/operator actually owns these stores live. A bare [role="checkbox"] count is no
    // longer "just the stores" -- see that test file's own new "tier rows" describe block below
    // for coverage of those.
    const rows = [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')];
    expect(rows).toHaveLength(3);
    const ardmoreRow = rows.find(r => r.textContent.includes('Ardmore'));
    expect(ardmoreRow.getAttribute('aria-checked')).toBe('true');
    const chipleyRow = rows.find(r => r.textContent.includes('Chipley'));
    expect(chipleyRow.getAttribute('aria-checked')).toBe('false');
  });

  it('clicking an unselected row toggles it on via onChange', () => {
    const onChange = (v) => { last = v; };
    let last = null;
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: [] }, onChange,
    }));
    const row = [...container.querySelectorAll('[role="checkbox"]')].find(r => r.textContent.includes('Ardmore'));
    act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(last).toEqual({ level: 'multi', ids: ['3708'] });
  });

  it('clicking a selected row toggles it back off', () => {
    const onChange = (v) => { last = v; };
    let last = null;
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: ['3708', '5183'] }, onChange,
    }));
    const row = [...container.querySelectorAll('[role="checkbox"]')].find(r => r.textContent.includes('Ardmore'));
    act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(last).toEqual({ level: 'multi', ids: ['5183'] });
  });

  it('"All" and "Clear" still work, same as the dropdown variant', () => {
    const onChange = (v) => { last = v; };
    let last = null;
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: ['3708'] }, onChange,
    }));
    const allBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'All');
    act(() => { allBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(last).toEqual({ level: 'all', id: null });
    const clearBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Clear');
    act(() => { clearBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(last).toEqual({ level: 'multi', ids: [] });
  });

  it('mode:"store" renders a flat list with no state-group headers', () => {
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV, storeNames: NAMES, mode: 'store', variant: 'checklist', multi: true,
      value: { level: 'multi', ids: [] }, onChange: () => {},
    }));
    expect(container.querySelector('select')).toBeNull(); // no quick-add group select for mode:'store'
    expect([...container.querySelectorAll('[role="checkbox"]')]).toHaveLength(3);
  });
});
