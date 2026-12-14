// @vitest-environment happy-dom
// @ts-nocheck
// Drag-and-drop layout editor, prerequisite refactor (owner ask, 2026-12-14: "any panel can be
// arranged in any order... a place to enter edit screen layout mode, then allow user to adjust
// how they want and save setting then back to live with updated placements").
//
// Before this dispatch, `secs` already had a real order (moveSec's ↑/↓ reordered and persisted
// it via saveSecs -- mf_kpi_secs/kpi_secs), but the main tile grid was a long FIXED
// document-order sequence of `secs.find(s=>s.id==='x'&&s.on)&&EXPR` arguments to one div() call
// -- nothing ever read that order back out when building the grid. So reordering only ever
// changed the order of rows *inside the Configure KPI Sections panel itself*, never the live
// layout. Per this dispatch's own instruction ("would this verification still pass if the
// wiring were reverted" -- dispatch16's standing rule): a test that only exercises
// reorderGridChildren() in isolation (below) would still pass even if the two grid call-site
// edits that actually use it were reverted -- it would prove the function works, not that
// anything calls it. So this file also renders the REAL AtAGlance component with a reordered
// `secs` array and asserts the rendered DOM order changes accordingly -- the one assertion that
// distinguishes "actually wired into the grid" from "a reorder helper nothing calls."
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance, reorderGridChildren, GRID_ORDER_IDS } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const baseProps = {
  stores: [{ loc: '3708' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: recent(10), e: recent(1) },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP,
};
const withSales = extra => ({ loaded: true, qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }], ...extra });

describe('reorderGridChildren — pure re-sequencing, unit-level', () => {
  it('re-sequences nodes to match secsArr order, by id', () => {
    const secsArr = [{ id: 'b', on: true }, { id: 'a', on: true }, { id: 'c', on: true }];
    const ids = ['a', 'b', 'c'];
    const nodes = ['NODE_A', 'NODE_B', 'NODE_C'];
    expect(reorderGridChildren(secsArr, ids, nodes)).toEqual(['NODE_B', 'NODE_A', 'NODE_C']);
  });

  it('skips a secsArr id this grid has no node for (e.g. a page-furniture id), never crashes', () => {
    const secsArr = [{ id: 'scanner-pulse', on: true }, { id: 'a', on: true }];
    const ids = ['a'];
    const nodes = ['NODE_A'];
    expect(reorderGridChildren(secsArr, ids, nodes)).toEqual(['NODE_A']);
  });

  it('appends an id secsArr does not know about yet, rather than dropping it', () => {
    const secsArr = [{ id: 'a', on: true }];
    const ids = ['a', 'brand-new'];
    const nodes = ['NODE_A', 'NODE_NEW'];
    expect(reorderGridChildren(secsArr, ids, nodes)).toEqual(['NODE_A', 'NODE_NEW']);
  });

  it('GRID_ORDER_IDS lists exactly the real grid ids (no duplicates, no page-furniture ids)', () => {
    expect(new Set(GRID_ORDER_IDS).size).toBe(GRID_ORDER_IDS.length);
    for (const furniture of ['scanner-pulse', 'todays-movers', 'action-checklist', 'loaded-data-strip', 'week-district-projection']) {
      expect(GRID_ORDER_IDS).not.toContain(furniture);
    }
  });
});

describe('reordering secs actually changes the LIVE grid\'s rendered order (not just the config panel list)', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('default order: "Needs You Today" renders before "FOB & Food Cost"', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    // textContent, not innerHTML — innerHTML entity-encodes "&" as "&amp;", which would never
    // match the literal "FOB & Food Cost" label text.
    const html = container.textContent;
    const iAttention = html.indexOf('Needs You Today');
    const iFob = html.indexOf('FOB & Food Cost');
    expect(iAttention).toBeGreaterThan(-1);
    expect(iFob).toBeGreaterThan(-1);
    expect(iAttention).toBeLessThan(iFob);
  });

  // The actual "would this fail if reverted" assertion: with 'fob' moved ahead of 'attention' in
  // the persisted secs order, the LIVE grid must render FOB & Food Cost first. Before this
  // dispatch's two grid call-site edits (wrapping the children in
  // reorderGridChildren(secs,GRID_ORDER_IDS,[...])), this would still have rendered "Needs You
  // Today" first, because the grid ignored secs' order entirely.
  it('reordered secs flips the rendered order: "FOB & Food Cost" now renders before "Needs You Today"', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([
      { id: 'fob', label: 'FOB & Food Cost', icon: '🍟', on: true },
      { id: 'attention', label: 'Needs You Today', icon: '🔴', on: true },
    ]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    const html = container.textContent;
    const iAttention = html.indexOf('Needs You Today');
    const iFob = html.indexOf('FOB & Food Cost');
    expect(iAttention).toBeGreaterThan(-1);
    expect(iFob).toBeGreaterThan(-1);
    expect(iFob).toBeLessThan(iAttention);
  });

  it('a tile still toggled off by secs does not render, even after reordering the rest', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([
      { id: 'fob', label: 'FOB & Food Cost', icon: '🍟', on: true },
      { id: 'attention', label: 'Needs You Today', icon: '🔴', on: false },
    ]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Needs You Today');
    expect(container.textContent).toContain('FOB & Food Cost');
  });
});

describe('Edit Layout mode', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  const openEditLayout = () => {
    const btnEl = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Edit Layout'));
    expect(btnEl, 'Edit Layout button not found').toBeTruthy();
    act(() => { btnEl.click(); });
  };

  it('entering edit mode adds a visible drag handle to each on grid tile, and a Done button to exit', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.querySelectorAll('[data-sec-id]').length).toBe(0); // not in edit mode yet
    openEditLayout();
    expect(container.querySelectorAll('[data-sec-id]').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('⠿ Drag');
    const doneBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Done'));
    expect(doneBtn).toBeTruthy();
  });

  it('"Done — Back to Live" exits edit mode and removes the drag handles', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    openEditLayout();
    expect(container.querySelectorAll('[data-sec-id]').length).toBeGreaterThan(0);
    const doneBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Back to Live'));
    act(() => { doneBtn.click(); });
    expect(container.querySelectorAll('[data-sec-id]').length).toBe(0);
  });

  it('page-furniture ids (e.g. Action Checklist) keep their ↑/↓ arrows disabled in edit mode', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    openEditLayout();
    // Find the chip row containing "Action Checklist" and confirm its arrow buttons are disabled.
    const rows = Array.from(container.querySelectorAll('div')).filter(d => d.textContent.trim().startsWith('↑') === false && d.children.length >= 3);
    const chip = Array.from(container.querySelectorAll('span')).find(s => s.textContent === 'Action Checklist');
    expect(chip, 'Action Checklist chip not found in Edit Layout panel').toBeTruthy();
    const row = chip.closest('div');
    const arrows = Array.from(row.querySelectorAll('button')).filter(b => b.textContent === '↑' || b.textContent === '↓');
    expect(arrows.length).toBe(2);
    for (const a of arrows) expect(a.disabled).toBe(true);
  });
});
