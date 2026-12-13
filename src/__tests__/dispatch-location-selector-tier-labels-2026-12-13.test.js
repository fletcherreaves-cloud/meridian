// @vitest-environment happy-dom
// @ts-nocheck
// Ticket 1 (owner screenshot, "fixlocation selection") — above-store-onepager.js's LocationSelector
// read as one flat, unlabeled wall of pills: All Locations, then states, then 7 Area-Supervisor
// patch names, then ~28 store pills, all in a single flex-wrap row with no visual tier separation.
// Root cause confirmed in src/components/PanelControls.js's LocationSelector: the default
// mode:'full' + variant:'pills' (single-pick, no multi) branch mapped ALL/states/patches/groups
// into one div, then every store into a second flat row, with no label or divider between tiers.
// `memory/finding-location-selector-sweep-2026-12-05.md` already measured this as the ONLY live
// call site hitting that exact branch (above-store-onepager.js) — this test renders the real
// component (not a hand-rolled helper) with a full states+patches+groups+stores shape and asserts
// the fix: each tier now gets its own row with a small uppercase label, so "State"/"Patch"/
// "Group"/"Store" read as separate, labeled sections instead of one undifferentiated run.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LocationSelector } from '../components/PanelControls.js';

const STORES = [{ loc: '1001' }, { loc: '1002' }, { loc: '2001' }, { loc: '2002' }];
const INV_WITH_PATCHES = {
  '1001': { state: 'OK', sup: 'Patch A' },
  '1002': { state: 'OK', sup: 'Patch A' },
  '2001': { state: 'FL', sup: 'Patch B' },
  '2002': { state: 'FL', sup: 'Patch B' },
};
const NAMES = { '1001': 'Ardmore', '1002': 'Durant', '2001': 'Freeport', '2002': 'Bonifay' };
const GROUPS = [{ id: 'g1', name: 'Weekend Crew', locs: ['1001', '2001'] }];

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return { container, root };
}
function unmount({ container, root }) {
  act(() => { root.unmount(); });
  container.remove();
}

// A tier label renders as a <span> with this EXACT text (not a substring match — a patch pill's
// own label, e.g. "Patch A", must not satisfy a check for the "Patch" tier label).
const tierLabels = (container) =>
  [...container.querySelectorAll('span')].map((s) => s.textContent).filter((t) => ['State', 'Patch', 'Group', 'Store'].includes(t));

describe('LocationSelector default (mode:full, variant:pills, single-pick) — tier labels', () => {
  it('renders a State/Patch/Group/Store label for each populated tier, each in its own row', () => {
    const m = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_WITH_PATCHES, storeNames: NAMES, customGroups: GROUPS,
      value: { level: 'all', id: null }, onChange: () => {},
    }));
    const labels = tierLabels(m.container);
    expect(labels.sort()).toEqual(['Group', 'Patch', 'State', 'Store']);

    // Tier separation, not just labels present: each label's own row (its immediate parent) is a
    // DISTINCT element from every other label's row — the old bug was one shared row/parent for
    // everything.
    const rows = new Set([...m.container.querySelectorAll('span')]
      .filter((s) => ['State', 'Patch', 'Group', 'Store'].includes(s.textContent))
      .map((s) => s.parentElement));
    expect(rows.size).toBe(4);

    unmount(m);
  });

  it('every pill still renders as a real button (All Locations, states, patches, group, stores) — the fix only adds labels, it does not change the control', () => {
    const m = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_WITH_PATCHES, storeNames: NAMES, customGroups: GROUPS,
      value: { level: 'all', id: null }, onChange: () => {},
    }));
    const buttons = [...m.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toContain('All Locations');
    expect(buttons).toContain('OK');
    expect(buttons).toContain('FL');
    expect(buttons).toContain('Patch A');
    expect(buttons).toContain('Patch B');
    expect(buttons).toContain('🔧 Weekend Crew');
    expect(buttons.some((t) => t.includes('1001'))).toBe(true);
    unmount(m);
  });

  it('clicking a patch pill still fires onChange({level:"patch", id}) — labels are decoration, not a new interaction layer', () => {
    let lastValue = null;
    const m = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_WITH_PATCHES, storeNames: NAMES, customGroups: GROUPS,
      value: { level: 'all', id: null }, onChange: (v) => { lastValue = v; },
    }));
    const patchBtn = [...m.container.querySelectorAll('button')].find((b) => b.textContent === 'Patch A');
    act(() => { patchBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(lastValue).toEqual({ level: 'patch', id: 'Patch A' });
    unmount(m);
  });

  it('a caller with only states+stores (no patches, no custom groups) gets no Patch/Group label row at all — not an empty labeled row', () => {
    const INV_STATES_ONLY = { '1001': { state: 'OK' }, '2001': { state: 'FL' } };
    const m = mount(React.createElement(LocationSelector, {
      stores: [{ loc: '1001' }, { loc: '2001' }], invOrgCoords: INV_STATES_ONLY, storeNames: NAMES,
      value: { level: 'all', id: null }, onChange: () => {},
    }));
    const labels = tierLabels(m.container);
    expect(labels.sort()).toEqual(['State', 'Store']);
    unmount(m);
  });
});

describe('LocationSelector multi:true (default variant:pills) — same tier labels on the sibling branch', () => {
  it('renders State/Patch/Group/Store labels and the toggle pills still work', () => {
    let lastValue = null;
    const m = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_WITH_PATCHES, storeNames: NAMES, customGroups: GROUPS, multi: true,
      value: { level: 'multi', ids: [] }, onChange: (v) => { lastValue = v; },
    }));
    const labels = tierLabels(m.container);
    expect(labels.sort()).toEqual(['Group', 'Patch', 'State', 'Store']);

    const buttons = [...m.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toContain('All Locations');
    expect(buttons).toContain('None');
    expect(buttons).toContain('Patch A');

    const stateBtn = [...m.container.querySelectorAll('button')].find((b) => b.textContent === 'OK');
    act(() => { stateBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(lastValue).toEqual({ level: 'multi', ids: ['1001', '1002'] });
    unmount(m);
  });
});
