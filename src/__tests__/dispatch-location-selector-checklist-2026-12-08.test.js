// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: "change the location picker to the one i like please" -- flagged
// by screenshot against Users & Balances' "Role & Stores" modal, which rendered its individual-
// store multi-select as a plain native <select multiple> listbox (LocationSelector's existing
// variant:'dropdown'). New variant:'checklist' replaces the listbox with a per-store row and a
// round selection-circle indicator, keeping the SAME quick-add-group + All/Clear/count toolbar
// the dropdown variant already has.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LocationSelector } from '../components/PanelControls.js';
import { INV_ORG_COORDS, DEF_SETTINGS, setLiveOperators, setLiveAssignments, orgAssignments } from '../constants.js';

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

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2026-12-15 -- compact layout (owner, live, screenshot of the Daily Performance Scorecard:
// "still multiple panels like this for selector. not good at all"). The old render put every
// Patch/Operator/Group/Store on its own line inside a fixed maxHeight:280/overflowY:auto box, so
// the 8-row Patch tier + header alone filled it and Operator/Group/every Store were hidden below
// an invisible scroll. Now: tiers are wrapping chips, stores are an auto-fill grid, and NOTHING is
// inside a clipping container.
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('LocationSelector -- variant:"checklist" compact layout (2026-12-15)', () => {
  const ARDMORE = '3708', CHICKASHA = '5183', CHIPLEY = '6178';
  const REAL = [{ loc: ARDMORE }, { loc: CHICKASHA }, { loc: CHIPLEY }];
  const REAL_NAMES = { [ARDMORE]: 'Ardmore', [CHICKASHA]: 'Chickasha', [CHIPLEY]: 'Chipley' };
  const GROUPS = [{ id: 'g1', name: 'Focus', locs: [ARDMORE, CHIPLEY] }];

  afterEach(() => {
    setLiveOperators(DEF_SETTINGS.operators);
    setLiveAssignments([]);
  });

  const render = (value, onChange = () => {}, extra = {}) => {
    // A real Patch with TWO members, so a patch chip toggling >1 store is actually observable.
    setLiveAssignments([
      ...orgAssignments().filter(a => ![ARDMORE, CHICKASHA].includes(String(a.loc))),
      { loc: ARDMORE, supervisor: 'Test Patch', start: '' },
      { loc: CHICKASHA, supervisor: 'Test Patch', start: '' },
    ]);
    return mount(React.createElement(LocationSelector, {
      stores: REAL, invOrgCoords: INV_ORG_COORDS, storeNames: REAL_NAMES, customGroups: GROUPS,
      mode: 'full', variant: 'checklist', multi: true, value, onChange, ...extra,
    }));
  };
  const click = (el) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

  // Walk from `el` up to (and including) the mounted container; return any ancestor whose INLINE
  // style would clip/scroll its content or cap its height -- the exact mechanism that hid sections.
  const clippingAncestors = (el, container) => {
    const bad = [];
    for (let n = el; n && n !== container.parentElement; n = n.parentElement) {
      const st = n.style || {};
      const ov = [st.overflow, st.overflowX, st.overflowY].filter(Boolean);
      if (ov.some(v => ['hidden', 'auto', 'scroll', 'clip'].includes(v)) && !n.hasAttribute('data-kind')) bad.push(n);
      if (st.maxHeight) bad.push(n);
    }
    return bad;
  };

  it('renders every tier section (Patch, Operator, Group, Store) in the DOM at once', () => {
    const { container } = render({ level: 'multi', ids: [] });
    for (const kind of ['patch', 'operator', 'group', 'store']) {
      expect(container.querySelector(`[data-section="${kind}"]`), `section ${kind}`).not.toBeNull();
    }
    const text = container.textContent.toUpperCase();
    for (const header of ['PATCH', 'OPERATOR', 'GROUP', 'STORE']) expect(text).toContain(header);
    // And the first section filling up must not crowd the rest out: every kind has real rows.
    for (const kind of ['patch', 'operator', 'group', 'store']) {
      expect(container.querySelectorAll(`[role="checkbox"][data-kind="${kind}"]`).length, kind).toBeGreaterThan(0);
    }
  });

  it('no section (or any wrapper above it) sits in a clipping / scrolling / max-height container', () => {
    const { container } = render({ level: 'multi', ids: [] });
    expect(container.querySelector('[data-checklist-body]')).not.toBeNull();
    for (const sel of ['[data-section="patch"]', '[data-section="operator"]', '[data-section="group"]', '[data-section="store"]', '[data-grid="stores"]']) {
      const el = container.querySelector(sel);
      expect(el, sel).not.toBeNull();
      expect(clippingAncestors(el, container).map(n => n.outerHTML.slice(0, 80)), sel).toEqual([]);
    }
  });

  it('lays stores out in an auto-fill multi-column grid, one grid per state, never a single column', () => {
    const { container } = render({ level: 'multi', ids: [] });
    const grids = [...container.querySelectorAll('[data-grid="stores"]')];
    expect(grids.length).toBe(2); // OK + FL among the 3 stores
    for (const g of grids) {
      expect(g.style.display).toBe('grid');
      expect(g.style.gridTemplateColumns).toContain('auto-fill');
    }
    const storeRows = [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')];
    expect(storeRows).toHaveLength(3);
    for (const r of storeRows) expect(r.closest('[data-grid="stores"]')).not.toBeNull();
    // Tier chips are NOT inside a store grid (they wrap as chips, not as grid cells).
    for (const r of container.querySelectorAll('[role="checkbox"]:not([data-kind="store"])')) {
      expect(r.closest('[data-grid="stores"]')).toBeNull();
    }
  });

  it('tier members are wrapping chips (flex-wrap row), not one-per-line rows', () => {
    const { container } = render({ level: 'multi', ids: [] });
    const chip = container.querySelector('[role="checkbox"][data-kind="patch"]');
    expect(chip.parentElement.style.flexWrap).toBe('wrap');
    expect(chip.parentElement.style.display).toBe('flex');
  });

  it('clicking a Patch chip toggles all of its member stores (and a second click clears them)', () => {
    let last = null;
    const { container } = render({ level: 'multi', ids: [] }, (v) => { last = v; });
    const chip = [...container.querySelectorAll('[role="checkbox"][data-kind="patch"]')].find(c => c.textContent.includes('Test Patch'));
    expect(chip.textContent).toContain('(2)');
    click(chip);
    expect(last.ids.sort()).toEqual([ARDMORE, CHICKASHA].sort());
    // Re-render as controlled with both selected: chip now clears them.
    const { container: c2 } = render({ level: 'multi', ids: [ARDMORE, CHICKASHA] }, (v) => { last = v; });
    click([...c2.querySelectorAll('[role="checkbox"][data-kind="patch"]')].find(c => c.textContent.includes('Test Patch')));
    expect(last.ids).toEqual([]);
  });

  it('aria-checked on a chip is true only when EVERY member is selected (partial is false)', () => {
    const find = (cont) => [...cont.querySelectorAll('[role="checkbox"][data-kind="patch"]')].find(c => c.textContent.includes('Test Patch'));
    expect(find(render({ level: 'multi', ids: [ARDMORE] }).container).getAttribute('aria-checked')).toBe('false');
    expect(find(render({ level: 'multi', ids: [ARDMORE, CHICKASHA] }).container).getAttribute('aria-checked')).toBe('true');
    // The two stores' own rows agree, and the unrelated store stays unchecked.
    const { container } = render({ level: 'multi', ids: [ARDMORE, CHICKASHA] });
    const st = (name) => [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')].find(r => r.textContent.includes(name));
    expect(st('Ardmore').getAttribute('aria-checked')).toBe('true');
    expect(st('Chipley').getAttribute('aria-checked')).toBe('false');
  });

  it('Group and Operator chips carry their label + member count and the group wrench', () => {
    const { container } = render({ level: 'multi', ids: [] });
    const g = container.querySelector('[role="checkbox"][data-kind="group"]');
    expect(g.textContent).toContain('Focus (2)');
    expect(container.querySelector('[role="checkbox"][data-kind="operator"]').textContent).toMatch(/\(\d+\)/);
  });

  it('chips and store rows are keyboard-operable (focusable, Enter toggles)', () => {
    let last = null;
    const { container } = render({ level: 'multi', ids: [] }, (v) => { last = v; });
    const row = [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')].find(r => r.textContent.includes('Ardmore'));
    expect(row.getAttribute('tabindex')).toBe('0');
    act(() => { row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(last).toEqual({ level: 'multi', ids: [ARDMORE] });
  });

  it('keeps the toolbar: + Add group quick-pick, All, Clear and the "N selected" text', () => {
    const { container } = render({ level: 'multi', ids: [ARDMORE, CHICKASHA] });
    expect(container.querySelector('select option[value^="patch:"]')).not.toBeNull();
    expect([...container.querySelectorAll('button')].map(b => b.textContent)).toEqual(expect.arrayContaining(['All', 'Clear']));
    expect(container.textContent).toContain('2 selected');
  });

  it('mode:"store" is a single grid with no tier sections and no clipping container', () => {
    const { container } = render({ level: 'multi', ids: [] }, () => {}, { mode: 'store' });
    expect(container.querySelectorAll('[data-grid="stores"]')).toHaveLength(1);
    expect(container.querySelector('[data-section="patch"]')).toBeNull();
    expect(clippingAncestors(container.querySelector('[data-grid="stores"]'), container)).toEqual([]);
  });
});
