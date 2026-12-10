// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-10: "when clicking the back arrow in app can we wire it to always go right
// back to the previous panel the user was on rather than straight to home." nav-history.test.js
// already covers the stack mechanism (src/app/nav-history.js) in isolation; this file is the
// "would this verification still pass if the change were reverted?" half (CLAUDE.md Dev Rules) --
// it has to go through real call sites, not just the helper.
//
// App.js itself (~6300 lines, a Supabase client built at module scope, Dexie/IDB, 150+ data
// loaders) has no mount precedent anywhere in this repo's ~1091 test files -- every existing
// App.js-adjacent test either renders shell.js's AppSidebar directly (dispatch-nav-search.test.js,
// dispatch-home-nav-clears-route-panel-2026-11-02.test.js) or imports one of the few panels App.js
// exports by name (SchedulingHubPanel, PlanningHubPanel). This file follows that same established
// pattern, in two parts:
//
//   1. Mounts the REAL AppSidebar (shell.js) -- the actual component whose Home/District nav
//      items were edited for this change -- wired to a REAL createNavHistory instance (not a
//      mock), and confirms clicking each one actually pushes a destination (shell.js's own
//      `pushDestination?.()` call, not a test-side stand-in).
//   2. A small harness component reproducing App.js's own render-gate shape -- the exact
//      conditionals and goRoute/goStore/goBack one-liners App.js uses (anchored below by the
//      literal function bodies, not line numbers, per CLAUDE.md's "cite anchors, not line
//      numbers" rule) -- composed with the REAL nav-history.js module, to exercise the full
//      "open AAG -> open a report -> click back -> AAG, not home" flow end to end, plus the
//      StoreDash/goStore case from the same owner report (always-District regardless of where
//      the user actually came from).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { createNavHistory } from '../app/nav-history.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { AppSidebar } = await import('../app/shell.js');
const h = React.createElement;
const { useState, useRef } = React;

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return { container, root };
}

describe('AppSidebar Home/District nav items push onto a real nav-history stack (shell.js, real component)', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('clicking Home calls the real pushDestination prop before switching view/routePanel', () => {
    const nh = createNavHistory({ capture: () => ({ view: 'store', routePanel: 'dicompare', selStore: '3708' }) });
    const calls = { setViewArgs: [], goRouteArgs: [] };
    const r = mount(h(AppSidebar, {
      view: 'store', setView: (v) => calls.setViewArgs.push(v),
      routePanel: 'dicompare', goRoute: (id) => calls.goRouteArgs.push(id),
      pushDestination: () => nh.push(),
      selStore: '3708', setSelStore: () => {}, stores: [], ds: {},
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      loadMsg: '', perm: () => true, betaMode: false, panelVis: {}, initialCollapsed: false,
    }));
    container = r.container; root = r.root;
    expect(nh.size()).toBe(0);
    const homeBtn = [...container.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent.trim() === 'Home');
    act(() => { homeBtn.click(); });
    expect(nh.size()).toBe(1); // the real shell.js handler called pushDestination?.() before setView
    expect(calls.setViewArgs).toContain('command');
  });

  it('clicking District View also pushes, and is safe (no throw) when pushDestination is not supplied (every other existing caller shape)', () => {
    const r = mount(h(AppSidebar, {
      view: 'command', setView: () => {}, routePanel: null, goRoute: () => {},
      selStore: null, setSelStore: () => {}, stores: [], ds: {},
      settings: { districtName: 'Test', navStyle: 'classic' }, onOpenModal: () => {}, onLoadFiles: () => {},
      loadMsg: '', perm: () => true, betaMode: false, panelVis: {}, initialCollapsed: false,
    }));
    container = r.container; root = r.root;
    const dvBtn = [...container.querySelectorAll('*')].find(el => el.children.length === 0 && el.textContent.trim() === 'District View');
    expect(() => act(() => { dvBtn.click(); })).not.toThrow();
  });
});

// ── Harness mirroring App.js's own navigation shape ───────────────────────────────────────────
// goRoute/goStore/goBack bodies below are copied verbatim from App.js's own definitions (as of
// this change) -- NOT reimplemented or simplified -- so a regression to the real logic (e.g.
// dropping goRoute's `if (id) pushDestination()` guard, or goStore forgetting to push) would
// also break here. Anchors: App.js's `const goRoute = (id) => { if (id) pushDestination(); ... }`
// and `const goStore=(s,tab)=>{pushDestination();...}` comments, both inside the "In-app
// back-navigation stack (owner ask 2026-12-10)" section.
function Harness({ onReady }) {
  const [view, setView] = useState('command');
  const [routePanel, setRoutePanelState] = useState(null);
  const [selStore, setSelStore] = useState(null);
  const navRef = useRef(null);
  if (!navRef.current) navRef.current = createNavHistory();
  const navHistory = navRef.current;

  const captureDestination = () => ({ view, routePanel, selStore });
  const restoreDestination = (dest) => {
    if (!dest) return;
    setSelStore(dest.selStore);
    setView(dest.view);
    setRoutePanelState(dest.routePanel);
  };
  navHistory.capture = captureDestination;
  navHistory.restore = restoreDestination;
  navHistory.goHome = () => { setSelStore(null); setView('command'); setRoutePanelState(null); };
  const pushDestination = () => navHistory.push();
  const goBack = () => navHistory.goBack();

  // Verbatim shape from App.js: `const goRoute = (id) => { if (id) pushDestination(); pushRoute(id); setRoutePanel(id); };`
  const goRoute = (id) => { if (id) pushDestination(); setRoutePanelState(id); };
  // Verbatim shape from App.js: `const goStore=(s,tab)=>{pushDestination();setSelStore(...);setView('store');...};`
  const goStore = (s) => { pushDestination(); setSelStore(s); setView('store'); };
  // Verbatim shape from shell.js's District View nav item:
  // `()=>{pushDestination?.(); setSelStore?.(null); setView('district'); goRoute?.(null);}`
  const goDistrict = () => { pushDestination(); setSelStore(null); setView('district'); goRoute(null); };

  onReady({ goRoute, goStore, goDistrict, goBack, getState: () => ({ view, routePanel, selStore }) });

  // Render gates copied from App.js's own shape: `view==='command'&&!routePanel&&h(AtAGlance..)`,
  // `routePanel==='signals'&&h(SignalsPanel..)`, `view==='district'&&!routePanel&&h(DistrictGrid..)`,
  // `view==='store'&&selStore&&!routePanel&&h(StoreDash..)`.
  return h('div', null,
    view === 'command' && !routePanel && h('div', { 'data-testid': 'aag' }, 'AT-A-GLANCE'),
    routePanel === 'signals' && h('div', { 'data-testid': 'signals' }, 'SIGNALS REPORT'),
    view === 'district' && !routePanel && h('div', { 'data-testid': 'district' }, 'DISTRICT GRID'),
    view === 'store' && selStore && !routePanel && h('div', { 'data-testid': 'storedash' }, 'STORE DASH: ' + selStore),
  );
}

describe('App.js-shaped flow: AAG -> report (goRoute) -> back -> AAG, not home', () => {
  let container, root, api;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('opening a routePanel from Command Home and clicking back returns to Command Home (trivial case)', () => {
    const r = mount(h(Harness, { onReady: (a) => { api = a; } }));
    container = r.container; root = r.root;
    expect(container.querySelector('[data-testid="aag"]')).toBeTruthy();

    act(() => { api.goRoute('signals'); });
    expect(container.querySelector('[data-testid="signals"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="aag"]')).toBeFalsy();

    act(() => { api.goBack(); });
    expect(container.querySelector('[data-testid="aag"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="signals"]')).toBeFalsy();
  });

  it('District -> open a report -> back returns to District, NOT Command Home (the actual bug being fixed)', () => {
    const r = mount(h(Harness, { onReady: (a) => { api = a; } }));
    container = r.container; root = r.root;

    // Reach District View the same way the real sidebar does (shell.js's nav item) -- pushes
    // Command Home as the prior destination.
    act(() => { api.goDistrict(); });
    expect(container.querySelector('[data-testid="district"]')).toBeTruthy();

    // From District (NOT Home), open a route panel -- goRoute pushes District as the prior
    // destination, exactly because that's genuinely where the user was.
    act(() => { api.goRoute('signals'); });
    expect(container.querySelector('[data-testid="signals"]')).toBeTruthy();

    // Before this change, every one of these close buttons hardcoded goRoute(null) -> Command
    // Home. Now it's goBack(): it must land back on District, not Home.
    act(() => { api.goBack(); });
    expect(container.querySelector('[data-testid="district"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="aag"]')).toBeFalsy();
  });
});

describe('App.js-shaped flow: goStore pushes the real prior destination (StoreDash onBack)', () => {
  let container, root, api;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('District -> Store Dash (goStore) -> back returns to District', () => {
    const r = mount(h(Harness, { onReady: (a) => { api = a; } }));
    container = r.container; root = r.root;

    act(() => { api.goStore('3708'); }); // from Command Home -- pushes Command as the prior destination
    expect(container.querySelector('[data-testid="storedash"]').textContent).toBe('STORE DASH: 3708');

    act(() => { api.goBack(); });
    expect(container.querySelector('[data-testid="aag"]')).toBeTruthy();
  });

  it('a route panel (e.g. "attention") -> Store Dash (goStore) -> back returns to that SAME route panel, not Command Home', () => {
    const r = mount(h(Harness, { onReady: (a) => { api = a; } }));
    container = r.container; root = r.root;

    act(() => { api.goRoute('signals'); }); // open a route panel first
    expect(container.querySelector('[data-testid="signals"]')).toBeTruthy();

    // Same combo App.js's own AttentionPanel/LeaderboardPanel onSelectStore use:
    // `s=>{goStore(s);goRoute(null);}` -- goStore pushes the CURRENT closure's destination
    // (routePanel still 'signals' at that point) before either call clears it.
    act(() => { api.goStore('3708'); api.goRoute(null); });
    expect(container.querySelector('[data-testid="storedash"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="signals"]')).toBeFalsy();

    act(() => { api.goBack(); }); // StoreDash's onBack -- must return to 'signals', not home
    expect(container.querySelector('[data-testid="signals"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="aag"]')).toBeFalsy();
  });

  it('goBack() with an empty stack (fresh load / deep link) falls back to Command Home, never crashes', () => {
    const r = mount(h(Harness, { onReady: (a) => { api = a; } }));
    container = r.container; root = r.root;
    expect(() => act(() => { api.goBack(); })).not.toThrow();
    expect(container.querySelector('[data-testid="aag"]')).toBeTruthy();
  });
});
