// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797516000001 -- "View as" is a whole-app, read-only switch, open to area supervisor and up.
// Every test goes through a real consumer: engine/view-as.js's resolveViewAs (the one function App.js applies the preview
// through), the real AppTopbar/ProfileMenu picker, the real AppSidebar fed by the same seesPanel composition App.js uses
// (canSeePanel + overrideContextFor), and the real shared Supabase client wrapper with a spy underneath it.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import ReactDOMServer from 'react-dom/server';
import { DEFAULT_ROLES, canSeePanel, buildTimeOffOnlyOverrideRows, hasPermission, reconcileKnownStaleValues } from '../engine/permissions.js';
import { PANELS, PANEL_BY_ID, isRestrictedToTimeOffOnly } from '../app/panel-registry.js';
import {
  canOpenViewAs, canPreviewRole, previewableRoles, resolveViewAs, previewablePeople, scopeOptionsFor,
  scopeDsToLocs, overrideContextFor, locsForProfile,
} from '../engine/view-as.js';
import {
  wrapSupabaseClient, setPreviewMode, setPreviewNotifier, PREVIEW_BLOCKED_MESSAGE, blockedByPreview,
} from '../lib/preview-guard.js';
import { setSagePreviewScope, buildSageRequestBody } from '../lib/sage-client.js';
import { narrowScopeToPreview, deriveScope } from '../../supabase/functions/sage-chat/scope.js';
import { parseChatRequest } from '../../supabase/functions/sage-chat/request-guard.js';
import { toolsForMode, refuseToolInMode } from '../../supabase/functions/sage-chat/tool-policy.js';
import { resolveRequest } from '../../supabase/functions/sage-chat/request-pipeline.js';
import fs from 'node:fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };
const { AppTopbar, AppSidebar, ViewAsBanner } = await import('../app/shell.js');
const { MinimalTimeOffShell } = await import('../app/shell-minimal.js');
const h = React.createElement;

const roles = DEFAULT_ROLES.map(r => ({ ...r }));
const ALL = ['3708', '5183', '6001', '6002', '7001'];
const gmStoreRole = (id) => roles.find(r => r.id === id);

afterEach(() => { setPreviewMode(false); setPreviewNotifier(null); setSagePreviewScope(null); vi.restoreAllMocks(); });

// ── 5. Role levels agree: code default, the known-stale fix list, and role_level() ─────────────────────────────────
describe('item 6/5 -- one correct role ordering', () => {
  it('manager is level 7 in DEFAULT_ROLES, the stale-value fix list lands 6 and 3 on 7, and role_level() says 7', () => {
    expect(gmStoreRole('manager').level).toBe(7);
    for (const stale of [3, 6]) {
      const fixed = reconcileKnownStaleValues([{ id: 'manager', level: stale }]);
      expect(fixed[0].level).toBe(7);
    }
    const sql = fs.readFileSync('supabase/schema-panel-bundles-roles-2026-12-15.sql', 'utf8');
    expect(sql).toMatch(/when 'manager'\s+then 7/);
  });
  it('the ladder is strictly ordered admin/owner < vp < do < om < area_supervisor < gm < manager', () => {
    const lv = (id) => gmStoreRole(id).level;
    expect(lv('admin')).toBe(1); expect(lv('owner')).toBe(1);
    expect([lv('vp'), lv('do'), lv('om'), lv('area_supervisor'), lv('gm')]).toEqual([2, 3, 4, 5, 6]);
    expect(lv('manager')).toBeGreaterThan(lv('gm'));
  });
});

describe('who may open it, and whom they may pick (item 7)', () => {
  it('area supervisor and up may open it; gm and below may not', () => {
    for (const r of ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor']) expect(canOpenViewAs(r, roles)).toBe(true);
    for (const r of ['gm', 'sm_am_dm', 'manager', 'office_staff', 'nonsense']) expect(canOpenViewAs(r, roles)).toBe(false);
  });
  it('an area supervisor may preview only roles strictly below -- never equal or higher', () => {
    expect(canPreviewRole('area_supervisor', 'gm', roles)).toBe(true);
    expect(canPreviewRole('area_supervisor', 'sm_am_dm', roles)).toBe(true);
    for (const r of ['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']) expect(canPreviewRole('area_supervisor', r, roles)).toBe(false);
    expect(previewableRoles('area_supervisor', roles).map(r => r.id)).not.toContain('om');
    expect(previewableRoles('area_supervisor', roles).map(r => r.id)).not.toContain('area_supervisor');
  });
  it('an om may preview an area supervisor but not a do or another om; admin cannot "preview" admin or owner', () => {
    expect(canPreviewRole('om', 'area_supervisor', roles)).toBe(true);
    expect(canPreviewRole('om', 'om', roles)).toBe(false);
    expect(canPreviewRole('om', 'do', roles)).toBe(false);
    expect(canPreviewRole('admin', 'owner', roles)).toBe(false);
    expect(canPreviewRole('admin', 'gm', roles)).toBe(true);
  });
});

describe('item 1/7 -- resolveViewAs: scope is required, never wider than the viewer, and a crafted state cannot escalate', () => {
  const admin = { realRole: 'admin', roles, accessibleLocs: null };
  it('admin previewing a GM of one store sees exactly that store', () => {
    const v = resolveViewAs({ ...admin, state: { roleId: 'gm', scope: '3708' } });
    expect(v.active).toBe(true);
    expect([...v.locs]).toEqual(['3708']);
    expect(v.scope).toBe('3708');
  });
  it('a store role with NO store picked is never "all stores": nothing is shown until one is picked', () => {
    const v = resolveViewAs({ ...admin, state: { roleId: 'gm', scope: null } });
    expect(v.active).toBe(true);
    expect(v.needsScope).toBe(true);
    expect(v.locs.size).toBe(0);
  });
  it('an area supervisor (stores 3708+5183) previewing a GM is held to their own stores, even if a crafted scope names another store', () => {
    const as = { realRole: 'area_supervisor', roles, accessibleLocs: ['3708', '5183'] };
    const ok = resolveViewAs({ ...as, state: { roleId: 'gm', scope: '5183' } });
    expect([...ok.locs]).toEqual(['5183']);
    const crafted = resolveViewAs({ ...as, state: { roleId: 'gm', scope: '7001' } });
    expect(crafted.active).toBe(true);
    expect(crafted.locs.size).toBe(0);                       // outside their stores -> nothing
    const craftedArray = resolveViewAs({ ...as, state: { roleId: 'gm', scope: ['3708', '7001', '6001'] } });
    expect([...craftedArray.locs]).toEqual(['3708']);       // intersection only
  });
  it('an area supervisor asking for an equal or higher role is refused outright (inactive), whatever state is crafted', () => {
    const as = { realRole: 'area_supervisor', roles, accessibleLocs: ['3708'] };
    for (const roleId of ['area_supervisor', 'om', 'do', 'vp', 'admin', 'owner', 'no-such-role']) {
      const v = resolveViewAs({ ...as, state: { roleId, scope: '3708' } });
      expect(v.active).toBe(false);
    }
  });
  it('a GM (no switch) cannot activate a preview by crafting state', () => {
    const v = resolveViewAs({ realRole: 'gm', roles, accessibleLocs: ['3708'], state: { roleId: 'sm_am_dm', scope: '3708' } });
    expect(v.active).toBe(false);
  });
  it('a restricted viewer with no stores sees none (fails closed), and a previewed person outside their stores is refused', () => {
    const noStores = resolveViewAs({ realRole: 'area_supervisor', roles, accessibleLocs: null, state: { roleId: 'gm', scope: '3708' } });
    expect(noStores.locs.size).toBe(0);
    const person = { id: 'p1', role: 'gm', accessible_locs: ['7001'] };
    const v = resolveViewAs({ realRole: 'area_supervisor', roles, accessibleLocs: ['3708'], state: { roleId: 'gm', person } });
    expect(v.active).toBe(false);
  });
  it('previewing a real person uses that person\'s own stores (default), role must match the person', () => {
    const person = { id: 'p1', role: 'gm', accessible_locs: ['5183'], name: 'Test GM' };
    const v = resolveViewAs({ ...admin, state: { roleId: 'gm', person } });
    expect(v.active).toBe(true);
    expect([...v.locs]).toEqual(['5183']);
    expect(v.person.id).toBe('p1');
    expect(resolveViewAs({ ...admin, state: { roleId: 'om', person } }).active).toBe(false);
  });
  it('the people picker lists only people strictly below the viewer inside the viewer\'s stores', () => {
    const profiles = [
      { id: 'a', name: 'GM in my store', role: 'gm', accessible_locs: ['3708'] },
      { id: 'b', name: 'GM elsewhere', role: 'gm', accessible_locs: ['7001'] },
      { id: 'c', name: 'An OM', role: 'om', accessible_locs: ['3708'] },
      { id: 'd', name: 'Disabled GM', role: 'gm', accessible_locs: ['3708'], disabled_at: '2026-01-01' },
    ];
    const list = previewablePeople({ realRole: 'area_supervisor', accessibleLocs: ['3708'], roles, profiles, selfId: 'me' });
    expect(list.map(p => p.id)).toEqual(['a']);
  });
  it('picker options for an area supervisor are only their own stores', () => {
    const opts = scopeOptionsFor({ altitude: 'store', realRole: 'area_supervisor', accessibleLocs: ['3708', '6001'], roles, allLocs: ALL, labelOf: l => 'S' + l });
    expect(opts.map(o => o.id)).toEqual(['3708', '6001']);
  });
});

describe('item 3 -- ds is narrowed to the previewed stores', () => {
  it('filters loc-keyed rows, loc-keyed maps and composite keys; leaves the original untouched', () => {
    const ds = {
      laborRows: [{ loc: '3708', v: 1 }, { loc: '5183', v: 2 }, { loc: '0003708', v: 3 }],
      laborByLoc: { 3708: [1], 5183: [2] },
      opsIdx: { '3708_2026-06-01': [1], '5183_2026-06-01': [2] },
      storeIds: ['3708', '5183'],
      settingsLike: { theme: 'x' },
      events: [{ title: 'district-wide' }],
    };
    const out = scopeDsToLocs(ds, new Set(['3708']));
    expect(out.laborRows.map(r => r.v)).toEqual([1, 3]);
    expect(Object.keys(out.laborByLoc)).toEqual(['3708']);
    expect(Object.keys(out.opsIdx)).toEqual(['3708_2026-06-01']);
    expect(out.storeIds).toEqual(['3708']);
    expect(out.events).toEqual(ds.events);
    expect(ds.laborRows.length).toBe(3);
    expect(scopeDsToLocs(ds, null)).toBe(ds);
    expect(scopeDsToLocs(ds, new Set()).laborRows).toEqual([]);
  });
});

// ── The shell, rendered ──────────────────────────────────────────────────────────────────────────────────────────
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); container = root = undefined; });
function mountTopbar(props) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  const base = {
    view: 'command', selStore: null, stores: [], ds: {}, settings: {}, dateRange: null, onDateChange: () => {}, locScope: 'all',
    onScopeChange: () => {}, onOpenModal: () => {}, onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {},
    loadMsg: '', setView: () => {}, sessionBanner: null, onClearSession: () => {}, onOpenAdmin: null, perm: () => true,
    betaMode: false, onToggleBeta: () => {},
  };
  act(() => root.render(h(AppTopbar, { ...base, ...props })));
}
const openMenu = () => {
  const avatar = [...container.querySelectorAll('button')].find(b => b.getAttribute('aria-haspopup') || /^[A-Z?]$/.test((b.textContent || '').trim()));
  if (avatar) act(() => { avatar.click(); });
};
const menuText = () => document.body.textContent;

describe('the picker and the Viewing as bar (real AppTopbar)', () => {
  it('an area supervisor gets the View as picker, lists only roles below them, and has no way to choose a higher one', () => {
    const choices = previewableRoles('area_supervisor', roles);
    mountTopbar({ userRole: 'area_supervisor', realUserRole: 'area_supervisor', canViewAsRole: canOpenViewAs('area_supervisor', roles),
      viewAsRole: null, onChangeViewAsRole: vi.fn(), viewAsRoleOptions: choices, viewAsPeople: [], onChangeViewAsPerson: vi.fn() });
    openMenu();
    const selects = [...document.body.querySelectorAll('select[aria-label="View as a role"]')];
    expect(selects.length).toBe(1);
    const values = [...selects[0].querySelectorAll('option')].map(o => o.value).filter(Boolean);
    expect(values).toContain('gm');
    for (const r of ['om', 'do', 'vp', 'admin', 'owner', 'area_supervisor']) expect(values).not.toContain(r);
  });
  it('a GM (canViewAsRole false) gets no picker at all', () => {
    mountTopbar({ userRole: 'gm', realUserRole: 'gm', canViewAsRole: canOpenViewAs('gm', roles), viewAsRole: null, onChangeViewAsRole: null, viewAsRoleOptions: [] });
    openMenu();
    expect(document.body.querySelector('select[aria-label="View as a role"]')).toBeNull();
    expect(container.textContent).not.toContain('VIEWING AS');
  });
  it('the person picker is offered first and a store role picker has no empty "every store" choice', () => {
    const onPerson = vi.fn();
    mountTopbar({ userRole: 'admin', realUserRole: 'admin', canViewAsRole: true, viewAsRole: 'gm', viewAsScope: '3708',
      onChangeViewAsRole: vi.fn(), viewAsRoleOptions: previewableRoles('admin', roles),
      viewAsScopeOptions: [{ id: '3708', label: 'Store A' }, { id: '5183', label: 'Store B' }], viewAsScopeLabel: 'Store', onChangeViewAsScope: vi.fn(),
      viewAsPeople: [{ id: 'p1', name: 'Test GM', role: 'gm' }], onChangeViewAsPerson: onPerson });
    openMenu();
    expect(document.body.querySelector('select[aria-label="View as a person"]')).not.toBeNull();
    const scope = document.body.querySelector('select[aria-label="View as scope"]');
    expect([...scope.querySelectorAll('option')].map(o => o.value)).toEqual(['3708', '5183']);
    expect(menuText()).toMatch(/Nothing you do while previewing is saved/);
  });
  it('the Viewing as bar names the person and says it is read-only', () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    act(() => root.render(h(ViewAsBanner, { viewAsRole: 'om', viewAsRoleOptions: roles, viewAsScope: ['3708'], viewAsScopeNames: ['Store A'], viewAsPerson: { name: 'Test OM' }, onExit: () => {} })));
    expect(container.textContent).toContain('Test OM');
    expect(container.textContent).toContain('Store A');
    expect(container.textContent).toMatch(/read-only preview/);
    expect(container.textContent).toContain('Exit');
  });
});

// The same seesPanel composition App.js builds: canSeePanel fed by overrideContextFor(resolveViewAs(...)).
function seesForPreview(state, { realUserId = 'real', loaded = [], personRows = [], realRole = 'admin', accessibleLocs = null } = {}) {
  const v = resolveViewAs({ realRole, roles, accessibleLocs, state });
  const eff = v.active ? v.roleId : realRole;
  const ctx = overrideContextFor(v, realUserId, loaded, personRows);
  return { v, sees: (panel) => canSeePanel(panel, { roleId: eff, userId: ctx.userId, roles, overrides: ctx.overrides, globalList: [] }) };
}
function navTexts(sees) {
  const props = {
    view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {}, settings: { districtName: 'Test', navStyle: 'classic' },
    onOpenModal: () => {}, onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
    perm: () => true, betaMode: false, panelVis: {}, initialCollapsed: false, seesPanel: sees,
  };
  return ReactDOMServer.renderToStaticMarkup(h(AppSidebar, props)).replace(/<[^>]+>/g, '|').split('|').map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean);
}

describe('item 1/2 -- the whole shell follows the previewed role and person', () => {
  it('admin previewing a GM of one store: the sidebar is the GM sidebar, not the admin one', () => {
    const { v, sees } = seesForPreview({ roleId: 'gm', scope: '3708' });
    expect(v.active).toBe(true);
    const gmNav = navTexts(sees);
    const adminNav = navTexts(() => true);
    expect(adminNav.length).toBeGreaterThan(gmNav.length);
    // a panel only above-store roles hold is in the admin sidebar and not the previewed GM's
    const gmOnlyMissing = PANELS.filter(p => p.kind === 'nav' && !canSeePanel(p, { roleId: 'gm', roles }) && p.label);
    expect(gmOnlyMissing.length).toBeGreaterThan(0);
    const sample = gmOnlyMissing.find(p => adminNav.includes(p.label));
    if (sample) expect(gmNav).not.toContain(sample.label);
  });
  it('previewing an OM account limited to Time Off shows only Time Off (their per-person overrides apply on top of the role bundle)', () => {
    const personRows = buildTimeOffOnlyOverrideRows('om-person');
    const person = { id: 'om-person', role: 'om', accessible_locs: ['3708'] };
    // role only: the OM's full menu
    const roleOnly = seesForPreview({ roleId: 'om', scope: '3708' });
    expect(isRestrictedToTimeOffOnly(roleOnly.sees)).toBe(false);
    // the person: Time Off only
    const asPerson = seesForPreview({ roleId: 'om', person }, { personRows });
    expect(asPerson.v.active).toBe(true);
    expect(isRestrictedToTimeOffOnly(asPerson.sees)).toBe(true);
    const visible = PANELS.filter(p => asPerson.sees(p)).map(p => p.id);
    expect(visible).toEqual(['time-off']);
    // and the previewer's own per-user rows never leak into a role preview
    const mine = [{ scope_type: 'user', scope_id: 'real', panel_id: 'sage', mode: 'deny' }];
    const leak = seesForPreview({ roleId: 'om', scope: '3708' }, { loaded: mine, realRole: 'admin' });
    expect(leak.sees(PANEL_BY_ID['sage'])).toBe(canSeePanel(PANEL_BY_ID['sage'], { roleId: 'om', roles, overrides: [], globalList: [] }));
  });
  it('the Time-Off-only preview still renders the Viewing as bar with Exit above the minimal shell', () => {
    const html = ReactDOMServer.renderToStaticMarkup(h(React.Fragment, null,
      h(ViewAsBanner, { viewAsRole: 'om', viewAsRoleOptions: roles, viewAsScope: ['3708'], viewAsScopeNames: ['Store A'], viewAsPerson: { name: 'Test OM' }, onExit: () => {} }),
      h(MinimalTimeOffShell, { perm: () => false, seesPanel: () => false, onOpenModal: () => {} }, h('div', null, 'time off body'))));
    expect(html).toContain('Exit');
    expect(html).toContain('time off body');
  });
});

// ── Item 5: read-only guard through the real shared-client wrapper ───────────────────────────────────────────────
function spyClient() {
  const calls = [];
  const builder = (table) => {
    const b = {
      select: (...a) => { calls.push(['select', table]); return b; },
      insert: (...a) => { calls.push(['insert', table]); return b; },
      update: (...a) => { calls.push(['update', table]); return b; },
      upsert: (...a) => { calls.push(['upsert', table]); return b; },
      delete: (...a) => { calls.push(['delete', table]); return b; },
      eq: () => b, maybeSingle: () => Promise.resolve({ data: { id: 1 }, error: null }),
      then: (res) => Promise.resolve({ data: [], error: null }).then(res),
    };
    return b;
  };
  const client = {
    from: builder,
    rpc: (name) => { calls.push(['rpc', name]); return Promise.resolve({ data: 1, error: null }); },
    storage: { from: (bk) => ({ upload: () => { calls.push(['upload', bk]); return Promise.resolve({ data: {}, error: null }); }, download: () => { calls.push(['download', bk]); return Promise.resolve({ data: 'x', error: null }); } }) },
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  };
  return { client, calls };
}

describe('item 5 -- read-only while previewing (one guard at the shared client)', () => {
  it('not previewing: edits, upserts, deletes, rpc writes and uploads all reach the database', async () => {
    const { client, calls } = spyClient(); const sb = wrapSupabaseClient(client);
    await sb.from('time_off_requests').update({ status: 'approved' });
    await sb.from('lifelenz_schedule').upsert([{ a: 1 }]);
    await sb.from('x').delete();
    await sb.rpc('merge_profiles', {});
    await sb.storage.from('qsr-reports').upload('a.csv', 'x');
    expect(calls.map(c => c[0])).toEqual(['update', 'upsert', 'delete', 'rpc', 'upload']);
  });
  it('previewing: an edit, an approval and an upload are each refused with the clear message, and NOTHING reaches the client', async () => {
    const { client, calls } = spyClient(); const sb = wrapSupabaseClient(client);
    const toast = vi.fn(); setPreviewNotifier(toast);
    setPreviewMode(true);
    const edit = await sb.from('user_settings').upsert({ k: 1 }).select().maybeSingle();         // an edit
    const approve = await sb.from('time_off_requests').update({ status: 'approved' }).eq('id', 1); // an approval
    const upload = await sb.storage.from('qsr-reports').upload('a.csv', 'x');                      // an upload
    const del = await sb.from('x').delete().eq('id', 1);
    const rpc = await sb.rpc('merge_profiles', {});
    for (const r of [edit, approve, upload, del, rpc]) {
      expect(r.error.message).toBe(PREVIEW_BLOCKED_MESSAGE);
      expect(r.error.message).toBe('Preview mode: nothing was saved');
      expect(r.data).toBeNull();
    }
    expect(calls.filter(c => ['insert', 'update', 'upsert', 'delete', 'upload', 'rpc'].includes(c[0]))).toEqual([]);
    expect(toast).toHaveBeenCalledWith(PREVIEW_BLOCKED_MESSAGE, expect.anything());
  });
  it('previewing: reads, read-only rpcs and downloads still work', async () => {
    const { client, calls } = spyClient(); const sb = wrapSupabaseClient(client);
    setPreviewMode(true);
    await sb.from('lifelenz_schedule').select('*');
    await sb.rpc('has_timeoff_pin');
    await sb.storage.from('qsr-reports').download('a.csv');
    expect(calls.map(c => c[0])).toEqual(['select', 'rpc', 'download']);
  });
  it('leaving the preview restores writes', async () => {
    const { client, calls } = spyClient(); const sb = wrapSupabaseClient(client);
    setPreviewMode(true); await sb.from('x').update({}); setPreviewMode(false); await sb.from('x').update({});
    expect(calls.filter(c => c[0] === 'update').length).toBe(1);
  });
  it('explicit guard for paths that bypass the client (edge-function fetches, the upload entry)', () => {
    expect(blockedByPreview('upload')).toBe(false);
    setPreviewMode(true);
    expect(blockedByPreview('upload')).toBe(true);
  });
  it('the real shared client export is the wrapped one (a revert of the wiring fails this)', () => {
    const src = fs.readFileSync('src/lib/supabase.js', 'utf8');
    expect(src).toMatch(/export const supabase = \(URL && KEY\) \? wrapSupabaseClient\(createClient\(URL, KEY\)\) : null/);
    const app = fs.readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/setPreviewMode\(viewAsActive\)/);
    expect(app).toMatch(/if\(!isBackground && blockedByPreview\('upload'\)\)/);
  });
});

// ── Item 4: SAGE scope ──────────────────────────────────────────────────────────────────────────────────────────
describe('item 4 -- SAGE answers only inside the previewed stores, never wider', () => {
  it('the client carries the preview stores on every SAGE request while previewing, and nothing otherwise', () => {
    expect(buildSageRequestBody([{ role: 'user', content: 'hi' }], 'sys').previewLocs).toBeUndefined();
    setSagePreviewScope(['3708']);
    expect(buildSageRequestBody([{ role: 'user', content: 'hi' }], 'sys').previewLocs).toEqual(['3708']);
    setSagePreviewScope(null);
    expect(buildSageRequestBody([{ role: 'user', content: 'hi' }], 'sys').previewLocs).toBeUndefined();
  });
  const admin = deriveScope({ role: 'admin', accessible_locs: null, tenant_id: 't', name: 'A' }, 'u1');
  const sup = deriveScope({ role: 'area_supervisor', accessible_locs: ['3708', '5183'], tenant_id: 't', name: 'S' }, 'u2');
  it('an unrestricted admin previewing one store is narrowed to exactly that store', () => {
    const n = narrowScopeToPreview(admin, ['3708']);
    expect([...n.allowed]).toEqual(['3708']); expect(n.restricted).toBe(true); expect(n.previewing).toBe(true);
  });
  it('a supervisor can never be widened by what the client sends: the result is the intersection with their REAL stores', () => {
    const n = narrowScopeToPreview(sup, ['3708', '7001', '9999']);
    expect([...n.allowed]).toEqual(['3708']);
    expect(narrowScopeToPreview(sup, ['7001']).allowed.size).toBe(0);
    expect(narrowScopeToPreview(sup, []).allowed.size).toBe(0);
  });
  it('no preview field leaves the scope untouched; a malformed one fails closed to zero stores', () => {
    expect(narrowScopeToPreview(sup, null)).toBe(sup);
    expect(parseChatRequest({ messages: [{ role: 'user', content: 'x' }], previewLocs: 'all' }).previewLocs).toEqual([]);
    expect(parseChatRequest({ messages: [{ role: 'user', content: 'x' }] }).previewLocs).toBeNull();
    expect(parseChatRequest({ messages: [{ role: 'user', content: 'x' }], previewLocs: ['3708', 'abc', '0005183'] }).previewLocs).toEqual(['3708', '5183']);
  });
  it('through the real request pipeline: a hostile previewLocs cannot widen a supervisor, and a preview is read-only', async () => {
    const deps = {
      getUser: async () => ({ id: 'u2' }),
      loadProfile: async () => ({ role: 'area_supervisor', accessible_locs: ['3708', '5183'], tenant_id: 't', name: 'S' }),
      liveFieldDefs: async () => null, tools: [{ name: 'log_event', input_schema: { properties: {} } }, { name: 'query_daily_activity', input_schema: { properties: {} } }],
    };
    const mk = (body) => resolveRequest({ headers: new Headers({ Authorization: 'Bearer t' }), url: 'https://x/functions/v1/sage-chat', readBody: async () => body }, deps);
    const r = await mk({ messages: [{ role: 'user', content: 'sales?' }], previewLocs: ['3708', '7001'] });
    expect(r.ok).toBe(true);
    expect([...r.scope.allowed]).toEqual(['3708']);
    expect(r.tools.map(t => t.name)).toEqual(['query_daily_activity']);   // log_event not offered while previewing
    expect(refuseToolInMode('log_event', r.toolMode)).toMatch(/previewing/);
    const none = await mk({ messages: [{ role: 'user', content: 'sales?' }] });
    expect([...none.scope.allowed].sort()).toEqual(['3708', '5183']);
    expect(none.tools.length).toBe(2);
  });
  it('tool policy: preview mode is read-only like a scheduled run', () => {
    const tools = [{ name: 'log_event', input_schema: { properties: {} } }, { name: 'x', input_schema: { properties: {} } }];
    expect(toolsForMode(tools, 'preview').map(t => t.name)).toEqual(['x']);
    expect(toolsForMode(tools, 'chat').length).toBe(2);
  });
});

describe('item 3 -- the five screens that showed every store read the previewed set', () => {
  const src = fs.readFileSync('src/app/App.js', 'utf8');
  it('Product Mix, Why Engine, Forms Reviews, Quick Capture and the store drill-down take the scoped store list', () => {
    expect(src).toMatch(/h\(ProductMixPanel,\{stores:scopedStores,/);
    expect(src).toMatch(/h\(WhyEnginePanel,\{stores:scopedStores,/);
    expect(src).toMatch(/h\(FormsReviewsPanel,\{stores:scopedStores,/);
    expect(src).toMatch(/h\(QuickCapturePanel,\{stores:scopedStores,/);
    expect(src).toMatch(/h\(StoreDash,\{store:drillStoreView,/);
  });
});
