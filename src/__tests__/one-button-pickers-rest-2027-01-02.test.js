// @vitest-environment happy-dom
// @ts-nocheck
// The one Location button on every report screen: same choices, same values handed back, one tap each.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { LocationSelector } from '../components/PanelControls.js';
import { INV_ORG_COORDS, STORE_NAMES } from '../constants.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stores = ['3708', '6178', '24471'].map(loc => ({ loc }));
const groups = [{ id: 'g1', name: 'My group', locs: ['3708', '6178'] }];
let root, host;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; });
const mount = (props) => {
  const got = [];
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  const App = () => {
    const [v, setV] = React.useState(props.value || { level: 'all', id: null });
    return React.createElement(LocationSelector, { stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups: groups, collapsed: true, ...props, value: v, onChange: n => { got.push(n); setV(n); } });
  };
  act(() => root.render(React.createElement(App)));
  return got;
};
const trigger = () => host.querySelector('[data-location-trigger]');
const pop = () => document.querySelector('[data-location-popover]');
const open = () => act(() => trigger().click());
const tap = (text) => act(() => [...pop().querySelectorAll('button')].find(b => b.textContent.includes(text)).click());

describe('drill-down picker as one button', () => {
  it('shows one button, and nothing else until it is pressed', () => {
    mount({ mode: 'progressive' });
    expect(host.querySelectorAll('button')).toHaveLength(1);
    expect(trigger().textContent).toContain('All stores');
    expect(pop()).toBeNull();
  });
  it('a state, a patch or a store is one tap, closes itself, and hands back the same value as before', () => {
    const got = mount({ mode: 'progressive' });
    open(); tap('FL'); expect(pop()).toBeNull();
    open(); tap('6178'); expect(trigger().textContent).toContain('Chipley');
    open(); tap('All Locations');
    expect(got).toEqual([{ level: 'state', id: 'FL' }, { level: 'store', id: '6178' }, { level: 'all', id: null }]);
  });
  it('offers only the levels those screens understand: no operators, no saved groups', () => {
    mount({ mode: 'progressive' }); open();
    expect(pop().textContent).toContain('Patch');
    expect(pop().textContent).not.toContain('Operator');
    expect(pop().textContent).not.toContain('My group');
  });
});

describe('dropdown pickers as one button', () => {
  it('the full one keeps saved groups', () => {
    const got = mount({ mode: 'full', variant: 'dropdown' });
    expect(host.querySelector('select')).toBeNull();
    open(); tap('My group');
    expect(got).toEqual([{ level: 'group', id: 'g1' }]);
  });
  it('the store-only one keeps All Locations and lists stores, no states', () => {
    const got = mount({ mode: 'store', variant: 'dropdown', value: { level: 'store', id: '3708' } });
    open(); expect(pop().textContent).not.toContain('Patch'); tap('All Locations');
    expect(got).toEqual([{ level: 'all', id: null }]);
  });
  it('a screen that needs one store asks for one and has no All Locations', () => {
    const got = mount({ mode: 'store', variant: 'dropdown', pickOne: true });
    expect(trigger().textContent).toContain('Choose a store');
    open(); expect(pop().textContent).not.toContain('All Locations'); tap('24471');
    expect(got).toEqual([{ level: 'store', id: '24471' }]);
    expect(trigger().textContent).toContain('Ardmore-Cooper');
  });
});

it('no report screen spreads the picker out again', () => {
  // Left on purpose: Time Off, and forms where the store list is itself the answer.
  const LEFT = ['time-off.js', 'admin.js', 'bulk-import.js', 'report-subscriptions.js'];
  const bad = [];
  for (const dir of ['views', 'features']) for (const f of readdirSync(process.cwd() + '/src/' + dir)) {
    if (!f.endsWith('.js') || LEFT.includes(f)) continue;
    const s = readFileSync(process.cwd() + `/src/${dir}/${f}`, 'utf8');
    for (const m of s.matchAll(/h\(LocationSelector,\s*\{/g)) {
      let i = m.index + m[0].length, d = 1;
      while (d && i < s.length) { d += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0; i++; }
      if (!/collapsed/.test(s.slice(m.index, i))) bad.push(f);
    }
  }
  expect(bad).toEqual([]);
});
