// @vitest-environment happy-dom
// @ts-nocheck
// Task: location-selector rollout (owner, 2026-12-14, two messages — the second corrects the
// first). Message 1 asked for "all the patches and operator groups and any other grouping" in
// the selector he saw on his phone; message 2 (the controlling spec) clarified: the side-by-side
// "group selector out to the side" (the existing quick-add <select>) stays as-is, but BOTH the
// per-store list AND Patch/Operator/Group each need "the circle selection options beside each
// store or group" -- i.e. the custom-rendered circle-row UI (`variant:'checklist'`), not just a
// native <select>.
//
// Two things to prove:
//   1. buildLocationHierarchy() now exposes a 4th tier, Operator, sourced from the real,
//      live-editable operatorOf()/operatorGroups() (constants.js) -- not a static re-derivation.
//   2. The checklist variant renders a circle row per Patch/Operator/Group member (not just per
//      store), each toggling its whole loc set, alongside the untouched quick-add select.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  INV_ORG_COORDS, DEF_SETTINGS, setLiveOperators, setLiveAssignments, orgAssignments,
} from '../constants.js';
import { buildLocationHierarchy, locationSelectorLocs, LocationSelector } from '../components/PanelControls.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Real stores (same ones dispatch #224's own operator tests use) so this exercises the real
// operatorOf()/operatorGroups() resolution path, not a mocked stand-in.
const ARDMORE = '3708';   // MCDOK — Oklahoma, operator Ryan Thorley (seed)
const CHIPLEY = '6178';   // Emerald Arches — Florida, operator Jacob Thorley (seed)
const STORES = [{ loc: ARDMORE }, { loc: CHIPLEY }];

afterEach(() => {
  // Same reset convention as dispatch-224/dispatch-139's own test files — these are live,
  // module-level singletons shared with every other test in this worker.
  setLiveOperators(DEF_SETTINGS.operators);
  setLiveAssignments([]);
});

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return { container, root };
}

describe('buildLocationHierarchy() — Operator tier', () => {
  it('groups stores by their real, live operatorOf() resolution', () => {
    const tree = buildLocationHierarchy(STORES, INV_ORG_COORDS, {});
    const ryan = tree.operators.find(o => o.id === 'Ryan Thorley');
    const jacob = tree.operators.find(o => o.id === 'Jacob Thorley');
    expect(ryan.locs).toEqual([ARDMORE]);
    expect(jacob.locs).toEqual([CHIPLEY]);
  });

  it('reflects a live operator override immediately (same live-first contract as Patch)', () => {
    setLiveOperators({ 'New Operator': [ARDMORE, CHIPLEY] });
    const tree = buildLocationHierarchy(STORES, INV_ORG_COORDS, {});
    expect(tree.operators.map(o => o.id)).toEqual(['New Operator']);
    expect(tree.operators[0].locs.sort()).toEqual([ARDMORE, CHIPLEY].sort());
  });

  it('does NOT require an INV_ORG_COORDS entry — unlike State/Patch, Operator has its own map', () => {
    const tree = buildLocationHierarchy([{ loc: ARDMORE }, { loc: '999999' }], INV_ORG_COORDS, {});
    // 999999 isn't a real store (no operator, no invOrgCoords entry) -- included in locs, absent
    // from every tier, same "excluded without crashing" contract State/Patch already have.
    expect(tree.locs).toContain('999999');
    expect(tree.operators.flatMap(o => o.locs)).not.toContain('999999');
    expect(tree.operators.find(o => o.id === 'Ryan Thorley').locs).toContain(ARDMORE);
  });
});

describe('locationSelectorLocs() — "operator" level', () => {
  it('resolves to that operator\'s member locs', () => {
    const tree = buildLocationHierarchy(STORES, INV_ORG_COORDS, {});
    expect(locationSelectorLocs({ level: 'operator', id: 'Ryan Thorley' }, tree)).toEqual([ARDMORE]);
  });
  it('an unknown operator id returns empty, not every loc (fail closed, same as state/patch)', () => {
    const tree = buildLocationHierarchy(STORES, INV_ORG_COORDS, {});
    expect(locationSelectorLocs({ level: 'operator', id: 'Nobody' }, tree)).toEqual([]);
  });
});

describe('LocationSelector variant:"checklist" — Patch/Operator/Group circle rows (owner\'s 2nd message)', () => {
  it('renders a circle row per Patch AND per Operator, in addition to per-store rows', () => {
    // Give Ardmore a real live Patch assignment so the Patch tier is non-empty too.
    setLiveAssignments([...orgAssignments().filter(a => String(a.loc) !== ARDMORE), { loc: ARDMORE, supervisor: 'Test Patch', start: '' }]);
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: { [ARDMORE]: 'Ardmore', [CHIPLEY]: 'Chipley' },
      mode: 'full', variant: 'checklist', multi: true, value: { level: 'multi', ids: [] }, onChange: () => {},
    }));
    const patchRows = [...container.querySelectorAll('[role="checkbox"][data-kind="patch"]')];
    const opRows = [...container.querySelectorAll('[role="checkbox"][data-kind="operator"]')];
    expect(patchRows.some(r => r.textContent.includes('Test Patch'))).toBe(true);
    expect(opRows.some(r => /Ryan Thorley|Jacob Thorley/.test(r.textContent))).toBe(true);
    // The quick-add select the owner said to keep is still there, untouched.
    expect(container.querySelector('select option[value^="patch:"]')).not.toBeNull();
    expect(container.querySelector('select option[value^="operator:"]')).not.toBeNull();
  });

  it('clicking an Operator tier row toggles every one of its stores at once', () => {
    setLiveOperators({ 'Solo Operator': [ARDMORE, CHIPLEY] });
    const onChange = (v) => { last = v; };
    let last = null;
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: { [ARDMORE]: 'Ardmore', [CHIPLEY]: 'Chipley' },
      mode: 'full', variant: 'checklist', multi: true, value: { level: 'multi', ids: [] }, onChange,
    }));
    const opRow = container.querySelector('[role="checkbox"][data-kind="operator"]');
    expect(opRow.getAttribute('aria-checked')).toBe('false');
    act(() => { opRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(last.ids.sort()).toEqual([ARDMORE, CHIPLEY].sort());
  });

  it('an Operator row shows checked once every one of its stores is already selected', () => {
    setLiveOperators({ 'Solo Operator': [ARDMORE, CHIPLEY] });
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: { [ARDMORE]: 'Ardmore', [CHIPLEY]: 'Chipley' },
      mode: 'full', variant: 'checklist', multi: true, value: { level: 'multi', ids: [ARDMORE, CHIPLEY] }, onChange: () => {},
    }));
    const opRow = container.querySelector('[role="checkbox"][data-kind="operator"]');
    expect(opRow.getAttribute('aria-checked')).toBe('true');
  });

  it('mode:"store" renders no Patch/Operator/Group tier rows (same gate the quick-add select already used)', () => {
    const { container } = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: { [ARDMORE]: 'Ardmore', [CHIPLEY]: 'Chipley' },
      mode: 'store', variant: 'checklist', multi: true, value: { level: 'multi', ids: [] }, onChange: () => {},
    }));
    expect(container.querySelector('[data-kind="patch"]')).toBeNull();
    expect(container.querySelector('[data-kind="operator"]')).toBeNull();
    expect([...container.querySelectorAll('[role="checkbox"][data-kind="store"]')]).toHaveLength(2);
  });
});
