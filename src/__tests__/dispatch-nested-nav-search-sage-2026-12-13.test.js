// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-13: "Need to add nested panels to search function please. Make sure
// Sage has this info as well."
//
// panel-registry.js's nav search (navIndex, shell.js) has always excluded every kind:'internal'/
// 'hub-tab' panel by construction -- correct for a bare dead redirect, but it also hid every REAL
// nested destination (Food Cost's End of Month mode, Inventory Control's Supervisor Rollup tab,
// etc). This file covers the two things that changed:
//   1. panel-registry.js's new `host` field + nestedSearchPanels()/navigationDirectory() -- which
//      ids got a `host` (and which two were deliberately left out, measured, not guessed) and
//      that the generated label/groupLabel/perm-gate shape is right.
//   2. The nav search dropdown actually surfaces a nested result and clicking it calls
//      onOpenModal with the real id (App.js's existing onOpenModal chain already knows how to
//      land on the right tab -- this just has to reach it).
//   3. SAGE's buildSystemPrompt carries the same nested map (reusing navigationDirectory(), not a
//      second hand-written list), gated by role the same way the rest of the prompt already is.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { PANELS, PANEL_BY_ID, nestedSearchPanels, navigationDirectory } from '../app/panel-registry.js';
import { buildSystemPrompt as buildServerPrompt } from '../../supabase/functions/sage-chat/system-prompt.js';
// 2026-12-15: SAGE's prompt is built on the server now (supabase/functions/sage-chat/system-prompt.js); this
// shim keeps the original (ds, signals, defs, ctx, role) call shape these assertions were written against.
const buildSystemPrompt = (_ds, _sig, _defs, _ctx, role) => buildServerPrompt({
  mode: 'chat', today: '2026-12-15', scope: { role, restricted: false, allowed: null, name: '' },
});

global.performance = global.performance || { now: () => 0 };

const { AppSidebar } = await import('../app/shell.js');
const h = React.createElement;
const seeAll = () => true;

function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function mountSidebar(props = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onOpenModal = vi.fn();
  act(() => {
    root.render(h(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'Test' }, onOpenModal, onLoadFiles: () => {},
      onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', perm: () => true,
      betaMode: false, panelVis: {}, initialCollapsed: false, ...props,
    }));
  });
  return { container, root, onOpenModal };
}

describe('panel-registry: nestedSearchPanels (host field)', () => {
  const internalAndHubTab = PANELS.filter(p => p.kind === 'internal' || p.kind === 'hub-tab');

  it('every kind:internal/hub-tab entry either carries a host, or is one of the three documented exclusions (targets, scheduling, and the new-sign-up splash account-setup -- a landing page, not a findable destination)', () => {
    const noHost = internalAndHubTab.filter(p => !p.host).map(p => p.id);
    expect(noHost.sort()).toEqual(['account-setup', 'scheduling', 'targets']);
  });

  it('every host points at a real, findable panel (kind:nav or kind:test-kitchen -- e.g. forecast-reports -- never another internal/hub-tab id)', () => {
    const bad = internalAndHubTab.filter(p => p.host)
      .filter(p => !PANEL_BY_ID[p.host] || !['nav', 'test-kitchen'].includes(PANEL_BY_ID[p.host].kind));
    expect(bad.map(p => `${p.id}->${p.host}`)).toEqual([]);
  });

  it('labels real nested destinations as "<host label> › <own label>"', () => {
    const results = nestedSearchPanels(seeAll);
    const fobEom = results.find(r => r.id === 'fob-eom');
    expect(fobEom.label).toBe('Food Cost › End of Month');
    const eomSummary = results.find(r => r.id === 'eom-summary');
    expect(eomSummary.label).toBe('Inventory Control › EOM Supervisor');
    const countCycle = results.find(r => r.id === 'count-cycle');
    expect(countCycle.label).toBe('Inventory Control › Count Cycle');
    const timePunches = results.find(r => r.id === 'time-punches');
    expect(timePunches.label).toBe('Crew Schedule › Time Punches');
  });

  it('excludes the deliberately-dead "targets" (MonthlyTargetManager, a confirmed localStorage-only dead end) and the duplicate-of-top-level "scheduling"', () => {
    const results = nestedSearchPanels(seeAll);
    expect(results.find(r => r.id === 'targets')).toBeUndefined();
    expect(results.find(r => r.id === 'scheduling')).toBeUndefined();
  });

  it('gates each nested result on its OWN perm, not just its host\'s', () => {
    // targets-editor requires reviews.customize, a narrower gate than its host perf-reviews
    // (reviews.view). A predicate that only knows reviews.view must exclude it.
    const seeOnlyReviewsView = (p) => !p.perm || p.perm === 'reviews.view';
    const results = nestedSearchPanels(seeOnlyReviewsView);
    expect(results.find(r => r.id === 'targets-editor')).toBeUndefined();
  });
});

describe('nav search: nested destinations', () => {
  it('typing a nested tab name finds it and clicking calls onOpenModal with the real id (Food Cost > End of Month)', () => {
    const { container, onOpenModal } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'End of Month'); });
    const match = [...container.querySelectorAll('div')].find(d => d.textContent === 'Food Cost › End of Month');
    expect(match, 'nested "Food Cost › End of Month" result should appear').toBeTruthy();
    act(() => { match.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // App.js's real onOpenModal('fob-eom') branch: goRoute('fob-eom') -> the fob-eom redirect
    // effect lands on fob-analysis's EOM mode. This test only has to prove the SEARCH layer hands
    // off the right id -- App.js's own redirect effect is covered by panel-registry.test.js.
    expect(onOpenModal).toHaveBeenCalledWith('fob-eom');
  });

  it('typing "Count Cycle" finds the nested Inventory Control destination, not a dead end', () => {
    const { container, onOpenModal } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'Count Cycle'); });
    const match = [...container.querySelectorAll('div')].find(d => d.textContent === 'Inventory Control › Count Cycle');
    expect(match).toBeTruthy();
    act(() => { match.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onOpenModal).toHaveBeenCalledWith('count-cycle');
  });

  it('a permission the user lacks excludes a nested result too (same gate as top-level nav)', () => {
    const { container } = mountSidebar({ perm: () => false });
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'Count Cycle'); });
    expect(container.textContent).toContain('No matches.');
  });

  it('the dead-end "Targets" (MonthlyTargetManager) never appears in search, by any query that would match it', () => {
    const { container } = mountSidebar();
    const input = container.querySelector('input[placeholder="🔍 Search…"]');
    act(() => { setNativeValue(input, 'Targets'); });
    // Other real, included "Targets"-matching results (Unified Targets, Targets Editor, Targets
    // vs Actual, Smart Targets...) are expected to show -- this only asserts the specific dead
    // MonthlyTargetManager destination never does.
    const labels = [...container.querySelectorAll('div')].map(d => d.textContent);
    expect(labels).not.toContain('Targets');
  });
});

describe('SAGE buildSystemPrompt: APP NAVIGATION directory', () => {
  const ds = { loaded: false };

  it('includes the nested Food Cost destination for a role with store-level access', () => {
    const prompt = buildSystemPrompt(ds, [], [], null, 'owner');
    expect(prompt).toContain('APP NAVIGATION');
    expect(prompt).toContain('Food Cost (→ End of Month)');
  });

  it('includes Inventory Control\'s nested tabs for a role with district access', () => {
    const prompt = buildSystemPrompt(ds, [], [], null, 'owner');
    expect(prompt).toContain('Inventory Control (→');
    expect(prompt).toContain('Count Cycle');
    expect(prompt).toContain('EOM Supervisor');
  });

  it('narrows nested items by role, same as the rest of the prompt (GM lacks analytics.district, so Count Cycle/EOM Supervisor drop off Inventory Control\'s own nested list)', () => {
    const prompt = buildSystemPrompt(ds, [], [], null, 'gm');
    expect(prompt).toContain('Inventory Control');
    // GM still sees the panel itself (perm analytics.store), but not the district-gated nested
    // tabs living under it.
    const invLine = prompt.split('\n').find(l => l.includes('Inventory Control'));
    expect(invLine).toBeTruthy();
    expect(invLine).not.toContain('Count Cycle');
    expect(invLine).not.toContain('EOM Supervisor');
  });

  it('never mentions the dead "targets" MonthlyTargetManager destination', () => {
    const prompt = buildSystemPrompt(ds, [], [], null, 'owner');
    // "Targets" alone is too common a substring (Smart Targets, Unified Targets, Targets Editor,
    // Targets vs Actual are all legitimate) -- assert the specific host arrow pairing instead.
    expect(prompt).not.toContain('Planning (→ Targets)');
  });

  it('lists Test Kitchen panels separately, not folded into their eventual section', () => {
    const prompt = buildSystemPrompt(ds, [], [], null, 'owner');
    expect(prompt).toContain('Test Kitchen');
  });
});

describe('panel-registry: navigationDirectory', () => {
  it('every section it returns has at least one panel (no empty section noise)', () => {
    const { sections } = navigationDirectory(seeAll);
    expect(sections.every(s => s.panels.length > 0)).toBe(true);
  });

  it('a nested child label never leaks the host prefix (that prefix is only for the flat search list)', () => {
    const { sections } = navigationDirectory(seeAll);
    const inv = sections.flatMap(s => s.panels).find(p => p.label === 'Inventory Control');
    expect(inv).toBeTruthy();
    expect(inv.children).toContain('Count Cycle');
    expect(inv.children).toContain('EOM Supervisor');
    expect(inv.children.some(c => c.includes('›'))).toBe(false);
  });
});
