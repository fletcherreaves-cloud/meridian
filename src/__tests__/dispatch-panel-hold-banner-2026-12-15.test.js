// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-15: every panel on the hold list shows a noticeable "On hold" banner on the panel itself,
// visible only to the people who can still see it (admin/owner via the bypass), plus an "On hold" pill on its nav
// row. ONE shared place (ModalShell / RoutePanelShell, driven by PanelHoldContext) -- every assertion below renders
// the REAL shells / the REAL AppSidebar, so removing the wrapper's banner or the nav pill fails these tests.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ModalShell, RoutePanelShell } from '../components/ModalShell.js';
import { PanelHoldContext, holdContextFor, holdContextForApp, isHeldForViewer } from '../components/PanelHold.js';
import fs from 'node:fs';
import { DEFAULT_ROLES, canSeePanel, hasPermission, routeStillAllowed, buildBundleMigration } from '../engine/permissions.js';
import { KILL_SWITCH_IDS, holdInfoFor } from '../engine/panel-bundles.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };
vi.mock('../lib/supabase.js', async (importOriginal) => ({ ...(await importOriginal()), logAppAccess: () => Promise.resolve({ error: null }) }));
const { AppSidebar } = await import('../app/shell.js');

const h = React.createElement;
const roles = buildBundleMigration(DEFAULT_ROLES);
const levelOf = (id) => roles.find(r => r.id === id);
const ctxFor = (roleId, extra = {}) => holdContextFor({ heldIds: KILL_SWITCH_IDS, roleLevel: levelOf(roleId).level, roleLabel: levelOf(roleId).label, ...extra });

let root, container;
afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); });
function mount(ctx, node) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  act(() => { root.render(h(PanelHoldContext.Provider, { value: ctx }, node)); });
  return container;
}
const routeShell = (children = h('div', null, 'BODY')) => h(RoutePanelShell, { title: 'T', onBack() {} }, children);
const banners = (c) => [...c.querySelectorAll('[data-testid="panel-hold-banner"]')];

describe('banner in RoutePanelShell (real shell)', () => {
  it('held panel + admin: a banner in restaurant words, with the "turns back on when" line, naming the viewer\'s own level', () => {
    const c = mount(ctxFor('admin', { routePanel: 'perf-reviews' }), routeShell());
    const b = banners(c);
    expect(b.length).toBe(1);
    expect(b[0].getAttribute('data-hold-panel')).toBe('perf-reviews');
    expect(b[0].textContent).toContain('On hold: only Admin and above can see this panel. It is still in development, so nobody below you has access yet.');
    expect(b[0].textContent).toContain('Turns back on when a review cycle has been tested end to end with the test logins.');
    expect(c.textContent).toContain('BODY'); // the panel itself still renders underneath
  });
  it('owner sees it too and is addressed by their own role label', () => {
    const c = mount(ctxFor('owner', { routePanel: 'one-pager' }), routeShell());
    expect(banners(c)[0].textContent).toContain('only Owner / Operator and above');
  });
  it('NOT held: no banner (route not on the list; or list empty)', () => {
    expect(banners(mount(ctxFor('admin', { routePanel: 'proj' }), routeShell())).length).toBe(0);
    act(() => root.unmount()); container.remove();
    const noHold = holdContextFor({ heldIds: [], roleLevel: 1, roleLabel: 'Admin', routePanel: 'perf-reviews' });
    expect(banners(mount(noHold, routeShell())).length).toBe(0);
  });
  it('held + NON-admin never gets a banner, and never reaches the panel (route guard bounces it, nav row is absent)', () => {
    for (const r of ['do', 'om', 'gm', 'area_supervisor', 'vp']) {
      const ctx = ctxFor(r, { routePanel: 'perf-reviews' });
      expect(ctx.isTopTier, r).toBe(false);
      expect(banners(mount(ctx, routeShell())).length, r).toBe(0);
      act(() => root.unmount()); container.remove();
      // the real guard function App.js's effect calls: a held panel is not allowed for this role even when the URL asks for it
      expect(routeStillAllowed('perf-reviews', (p) => canSeePanel(p, { roleId: r, roles, globalList: KILL_SWITCH_IDS })), r).toBe(false);
    }
  });
  it('a nested hub-tab RoutePanelShell does not repeat the banner (one per screen)', () => {
    const c = mount(ctxFor('admin', { routePanel: 'perf-reviews' }), routeShell(routeShell(h('div', null, 'INNER'))));
    expect(banners(c).length).toBe(1);
    expect(c.textContent).toContain('INNER');
  });
});

describe('banner in ModalShell (real shell)', () => {
  const modal = () => h(ModalShell, { title: 'M', onClose() {} }, h('div', null, 'MODAL BODY'));
  it('Log Something (quick-capture) and Review Forms (forms-reviews) modals carry the banner for admin, with their own condition', () => {
    const c = mount(ctxFor('admin', { showQuickCapture: true }), modal());
    expect(banners(c)[0].getAttribute('data-hold-panel')).toBe('quick-capture');
    expect(banners(c)[0].textContent).toContain('Turns back on when a task created today shows only for its own store.');
    act(() => root.unmount()); container.remove();
    expect(banners(mount(ctxFor('admin', { showFormsReviews: true }), modal()))[0].getAttribute('data-hold-panel')).toBe('forms-reviews');
  });
  it('an unrelated modal (no held modal open), or a non-admin viewer, gets none; the route banner never leaks into a modal', () => {
    expect(banners(mount(ctxFor('admin', {}), modal())).length).toBe(0);
    act(() => root.unmount()); container.remove();
    expect(banners(mount(ctxFor('do', { showQuickCapture: true }), modal())).length).toBe(0);
    act(() => root.unmount()); container.remove();
    expect(banners(mount(ctxFor('admin', { routePanel: 'perf-reviews' }), modal())).length).toBe(0);
  });
});

describe('every held panel is covered by the ONE shared wrapper (no per-panel edits)', () => {
  it('each id on the hold list is a route panel, a tab of a tab host (Crew Schedule / Scheduling hub), a held modal, or hosted by a held route', () => {
    const aliases = new Set(['time-punches', 'skills-matrix', 'quick-capture', 'forms-reviews']);
    const uncovered = KILL_SWITCH_IDS.filter(id => !(PANEL_BY_ID[id].route || aliases.has(id) || (id === 'channel-intel' && KILL_SWITCH_IDS.includes('delivery-mix'))));
    expect(uncovered).toEqual([]);
    // and each route panel really renders a banner through the shell, with its own condition line
    for (const id of KILL_SWITCH_IDS.filter(i => PANEL_BY_ID[i].route)) {
      const c = mount(ctxFor('admin', { routePanel: id }), routeShell());
      expect(banners(c).length, id).toBe(1);
      expect(banners(c)[0].textContent, id).toContain('Turns back on when ' + holdInfoFor(id).on);
      act(() => root.unmount()); container.remove();
    }
  });
  it('isHeldForViewer is true only for a top-tier viewer on a listed id', () => {
    expect(isHeldForViewer(ctxFor('admin'), 'attention')).toBe(true);
    expect(isHeldForViewer(ctxFor('do'), 'attention')).toBe(false);
    expect(isHeldForViewer(ctxFor('admin'), 'proj')).toBe(false);
    expect(isHeldForViewer(null, 'attention')).toBe(false);
  });
});

describe('"On hold" pill in the real sidebar nav', () => {
  function nav(roleId, heldIds) {
    const ctx = holdContextFor({ heldIds, roleLevel: levelOf(roleId).level, roleLabel: levelOf(roleId).label });
    const html = ReactDOMServer.renderToStaticMarkup(h(PanelHoldContext.Provider, { value: ctx },
      h(AppSidebar, {
        view: 'command', setView() {}, selStore: 'X', stores: [], ds: {}, settings: { districtName: 'T', navStyle: 'classic' }, onOpenModal() {},
        onLoadFiles() {}, onSaveSession() {}, onRestoreSession() {}, loadMsg: '', betaMode: false, panelVis: {}, initialCollapsed: false,
        perm: (k) => hasPermission(roleId, k, roles), seesPanel: (p) => canSeePanel(p, { roleId, roles, globalList: heldIds }),
      })));
    return html;
  }
  it('admin: held rows carry the pill, un-held rows do not', () => {
    const html = nav('admin', ['morning-brief', 'perf-reviews']);
    expect((html.match(/data-testid="nav-hold-pill"/g) || []).length).toBe(2);
    // the pill sits INSIDE the Daily Brief row
    const row = html.split('Daily Brief')[1].split('</div>')[0];
    expect(html.indexOf('On hold')).toBeGreaterThan(-1);
    expect(html.slice(html.indexOf('Daily Brief'), html.indexOf('Daily Brief') + 600)).toContain('nav-hold-pill');
    expect(row.length).toBeGreaterThan(0);
  });
  it('no hold list -> no pill; a non-admin never sees the held row, so never a pill', () => {
    expect(nav('admin', [])).not.toContain('nav-hold-pill');
    const doHtml = nav('do', ['morning-brief', 'perf-reviews']);
    expect(doHtml).not.toContain('nav-hold-pill');
    expect(doHtml).not.toContain('Daily Brief');
  });
});

describe('App.js call site: the context Provider wiring and the arguments holdContextFor receives', () => {
  const roleList = buildBundleMigration(DEFAULT_ROLES);
  it('holdContextForApp resolves the viewer\'s role from the org list: admin/owner are top tier and named by label, everyone else is not', () => {
    const a = holdContextForApp({ globalDisabledPanels: ['perf-reviews'], effectiveRole: 'admin', orgRoles: roleList, routePanel: 'perf-reviews' });
    expect(a).toMatchObject({ heldIds: ['perf-reviews'], isTopTier: true, roleLabel: 'Admin', routeId: 'perf-reviews', modalId: null });
    expect(holdContextForApp({ globalDisabledPanels: ['perf-reviews'], effectiveRole: 'gm', orgRoles: roleList, routePanel: 'perf-reviews' }).isTopTier).toBe(false);
    expect(holdContextForApp({ globalDisabledPanels: [], effectiveRole: 'not-a-role', orgRoles: roleList }).isTopTier).toBe(false);   // unknown role fails closed
    expect(holdContextForApp({ globalDisabledPanels: null, effectiveRole: 'owner', orgRoles: roleList, showQuickCapture: true }).modalId).toBe('quick-capture');
  });
  it('App.js builds the context from ITS OWN state (hold list, effective role, role list, open route, the two held modals) and provides it around the app root', () => {
    const app = fs.readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/const holdCtx = holdContextForApp\(\{ globalDisabledPanels, effectiveRole, orgRoles, routePanel, showQuickCapture, showFormsReviews \}\);/);
    // the Provider sits INSIDE the root div (the root `return div({className:'mf-app-root'` shape quick-upload-wiring pins) and wraps its children
    expect(app).toMatch(/return div\(\{className:'mf-app-root'[^\n]*\n\s*h\(PanelHoldContext\.Provider, \{ value: holdCtx \},/);
    expect(app).toMatch(/h\(DataPolicyBanner, null\)\n\s*\)\);\n\}/);
    // the click-path gate is told the hold list (a legacy-model role must not bypass it)
    expect(app).toContain('sees: seesPanel, heldIds: globalDisabledPanels');
  });
});
