// @vitest-environment happy-dom
// @ts-nocheck
// Task: location-selector consistency re-audit (owner, live, 2026-12-14/15 — "location selector
// work needs the same rigo[r]. still wrong here, and still lots not converted"). Reproduced
// against the real running app first (Opportunity $ panel, headless Playwright): the checklist
// variant's "All"/"Clear" toolbar pill computed to `background: rgba(255,90,31,.1)` / `border:
// rgba(245,158,11,.4)` — the old 10%-tint-on-border look StatusPill/AlertBanner's own comments
// (PersonBadge.js) describe as what the Daybreak pass replaced everywhere else — while the
// TOPBAR scope filter immediately above it on the same screen (shell.js's OK/FL/All
// `CapsuleToggle`, converted 2026-12-10) already renders a solid fill. Two different design eras
// stacked in one screenshot.
//
// Fix: `_pillStyleSolid` in PanelControls.js, swapped in for every `_pillStyle(` call site INSIDE
// LocationSelector (the checklist toolbar, the dropdown-variant multi toolbar, the multi-mode
// tier pills, and every single-pick mode's pills) — `_pillStyle` itself is untouched and still
// backs DateRangeControl's `variant:'pills'`, a different control the owner did not flag this
// round. This file proves the swap actually reaches the DOM (not just that the new function
// exists), the same "a test that only imports the engine can't tell fixed from fixed-but-unwired"
// standard CLAUDE.md's Dev Rules set for any style/engine split.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { INV_ORG_COORDS } from '../constants.js';
import { LocationSelector } from '../components/PanelControls.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ARDMORE = '3708';
const CHIPLEY = '6178';
const STORES = [{ loc: ARDMORE }, { loc: CHIPLEY }];
const NAMES = { [ARDMORE]: 'Ardmore', [CHIPLEY]: 'Chipley' };

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return container;
}

function findButtonByText(container, text) {
  return [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
}

describe('LocationSelector pill rows — Daybreak solid-fill (not the old pastel tint)', () => {
  it('checklist toolbar\'s active "All" pill is a solid accent fill, not an rgba(...,.1) tint', () => {
    const container = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: NAMES,
      mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'all', id: null }, onChange: () => {},
    }));
    const allBtn = findButtonByText(container, 'All');
    expect(allBtn).toBeTruthy();
    // Old look: rgba(255,90,31,.1)-ish background, rgba(245,158,11,.4) border. New look: a solid
    // accent fill with no border — assert the new shape, and that the old tint pattern is gone.
    // Read the raw `style` attribute (not the `.style.border` getter, which happy-dom's shorthand
    // parser reconstructs lossily for `border:none`/var()-color borders) so this checks exactly
    // what React actually serialized, not a re-derived approximation of it.
    const rawStyle = allBtn.getAttribute('style');
    expect(rawStyle).not.toMatch(/rgba\(/);
    expect(rawStyle).toMatch(/var\(--accent/);
    expect(rawStyle).toMatch(/border:\s*none/);
    expect(rawStyle).toMatch(/color:\s*#000/);
  });

  it('checklist toolbar\'s INACTIVE "Clear" pill stays a plain bordered/transparent pill', () => {
    const container = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: NAMES,
      mode: 'full', variant: 'checklist', multi: true,
      value: { level: 'all', id: null }, onChange: () => {},
    }));
    const clearBtn = findButtonByText(container, 'Clear');
    const rawStyle = clearBtn.getAttribute('style');
    expect(rawStyle).toMatch(/background:\s*transparent/);
    expect(rawStyle).toMatch(/var\(--bdr\)/);
  });

  it('single-pick "full" mode\'s tier pills (State/Patch/Operator) use the same solid-fill style when active', () => {
    const container = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: NAMES,
      mode: 'full', variant: 'pills', multi: false,
      value: { level: 'state', id: 'OK' }, onChange: () => {},
    }));
    const okBtn = findButtonByText(container, 'OK');
    expect(okBtn).toBeTruthy();
    expect(okBtn.style.background).toMatch(/var\(--accent/);
    expect(okBtn.style.background).not.toMatch(/rgba\(/);
    expect(okBtn.style.color).toBe('#000');
  });

  it('multi-mode tier pill (non-checklist pills branch) is solid-fill once fully selected', () => {
    const container = mount(React.createElement(LocationSelector, {
      stores: STORES, invOrgCoords: INV_ORG_COORDS, storeNames: NAMES,
      mode: 'full', variant: 'pills', multi: true,
      value: { level: 'multi', ids: [ARDMORE, CHIPLEY] }, onChange: () => {},
    }));
    // State pill label is the id itself (e.g. 'OK'/'FL') per buildLocationHierarchy.
    const stateBtns = [...container.querySelectorAll('button')].filter((b) => /^(OK|FL)$/.test(b.textContent.trim()));
    expect(stateBtns.length).toBeGreaterThan(0);
    for (const b of stateBtns) {
      expect(b.style.background).toMatch(/var\(--accent/);
      expect(b.style.background).not.toMatch(/rgba\(/);
    }
  });
});
