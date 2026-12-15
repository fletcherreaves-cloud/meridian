// @vitest-environment happy-dom
// @ts-nocheck
// Claude role and panel plan (2026-12-15), cards 2-5 -- panels are OFF by default, switched on by
// named bundles. Every assertion that matters runs through a REAL consumer: canSeePanel (the one
// seam App.js's seesPanel/AuthGate/the route guard all call), AppSidebar (the real sidebar + nav
// search index render), AdminPanel/RolesTab (the real Roles & Permissions screen) and
// management.js's Settings tab. A revert of any of those wirings fails a test below.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import {
  DEFAULT_ROLES, canSeePanel, hasPermission, isPanelKilledForRole, usesBundles, buildBundleMigration,
  mergeMissingRoleDescriptions,
} from '../engine/permissions.js';
import {
  PANEL_BUNDLES, BUNDLE_BY_ID, ROLE_DEFAULT_BUNDLES, BUNDLE_UNMATCHED, KILL_SWITCH_IDS, KILL_SWITCH_PANELS,
  panelsInNoBundle, bundleIdsMissingFromRegistry, bundlePanelIds,
} from '../engine/panel-bundles.js';
import { PANELS, PANEL_BY_ID, SECTIONS } from '../app/panel-registry.js';

global.performance = global.performance || { now: () => 0 };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, logAppAccess: () => Promise.resolve({ error: null }) };
});
const { AppSidebar } = await import('../app/shell.js');
const { AdminPanel } = await import('../views/admin.js');

const roles = DEFAULT_ROLES;
const sees = (roleId, id, extra = {}) => canSeePanel(PANEL_BY_ID[id], { roleId, roles, ...extra });
const visibleIds = (roleId, extra = {}) => PANELS.filter(p => canSeePanel(p, { roleId, roles, ...extra })).map(p => p.id).sort();

// Test-login roles from the plan: Maria Chen GM, Priya Nandy OM, David Osei / ZuKarr Eaves Area Supervisor.
const GM = 'gm', OM = 'om', AS = 'area_supervisor';

describe('bundle data vs the real registry', () => {
  it('every bundle member is a real registry id (the one retired id is recorded, not guessed)', () => {
    expect(bundleIdsMissingFromRegistry(PANELS)).toEqual([]);
    expect(BUNDLE_UNMATCHED.map(u => u.id)).toEqual(['proj-brief']);
    expect(PANEL_BY_ID['proj-brief']).toBeUndefined();
  });
  it('every card-4 kill-switch id is a real registry id', () => {
    expect(KILL_SWITCH_IDS.filter(id => !PANEL_BY_ID[id])).toEqual([]);
    expect(KILL_SWITCH_IDS.length).toBe(KILL_SWITCH_PANELS.flatMap(g => g.ids).length);
  });
  it('the 19 card-3 bundles exist; the only extra ids are the two documented subsets', () => {
    expect(PANEL_BUNDLES.filter(b => !b.subsetOf).map(b => b.id)).toEqual(Array.from({ length: 19 }, (_, i) => 'B' + (i + 1)));
    expect(PANEL_BUNDLES.filter(b => b.subsetOf).map(b => b.id)).toEqual(['B11a', 'B17a']);
  });
  it('registry panels in NO bundle exist and are admin/owner only (pinned list: fails if a panel is silently added to a bundle)', () => {
    const orphans = panelsInNoBundle(PANELS);
    expect(orphans.length).toBeGreaterThan(0);
    for (const id of orphans) { expect(sees(GM, id)).toBe(false); expect(sees('owner', id)).toBe(true); }
    expect(orphans).toContain('user-settings');
    expect(orphans).toContain('legal');
    expect(orphans).not.toContain('time-off');
  });
});

describe('DONE WHEN 2.1 — a new panel is invisible to GM until it is in a bundle', () => {
  it('fresh registry-shaped panel: off for every non-admin role, on for admin/owner; on for GM only after a bundle holds it', () => {
    const fresh = { id: 'zz-brand-new', label: 'Brand new', perm: null, kind: 'nav', section: 'analytics' };
    const freshPerm = { ...fresh, id: 'zz-brand-new-2', perm: 'analytics.store' };
    for (const r of ['gm', 'om', 'area_supervisor', 'do', 'vp', 'manager', 'office_staff', 'sm_am_dm']) {
      expect(canSeePanel(fresh, { roleId: r, roles })).toBe(false);
      expect(canSeePanel(freshPerm, { roleId: r, roles })).toBe(false); // holding the perm key is not enough
    }
    expect(canSeePanel(fresh, { roleId: 'admin', roles })).toBe(true);
    expect(canSeePanel(fresh, { roleId: 'owner', roles })).toBe(true);
    // put it in B4 (GM has B4): now GM sees it, OM too, manager still not
    BUNDLE_BY_ID.B4.panels.push('zz-brand-new');
    try {
      expect(canSeePanel(fresh, { roleId: GM, roles })).toBe(true);
      expect(canSeePanel(fresh, { roleId: 'manager', roles })).toBe(false);
    } finally { BUNDLE_BY_ID.B4.panels.pop(); }
    expect(canSeePanel(fresh, { roleId: GM, roles })).toBe(false);
  });
  it('fails closed: an unknown role id sees nothing', () => {
    expect(visibleIds('not-a-role')).toEqual([]);
  });
});

describe('DONE WHEN 2.2 / card 3 — role defaults are exactly the card bundles', () => {
  const idsOf = (bundles) => [...bundlePanelIds(bundles)].filter(id => PANEL_BY_ID[id]).sort();
  const expected = {
    office_staff: ['B3', 'B4', 'B16'],
    maintenance: ['B3', 'B10', 'B16'],
    it_tech: ['B3', 'B16', 'B18', 'B17a'],
    people_training: ['B3', 'B4', 'B16'],
    store_support: ['B2', 'B3', 'B16'],
    manager: ['B16'],
    gm: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B8', 'B10', 'B11a', 'B16'],
    sm_am_dm: ['B1', 'B2', 'B3', 'B4', 'B5', 'B16'],
    area_supervisor: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B16'],
    om: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B16'],
    do: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16'],
    vp: ['B1', 'B2', 'B3', 'B5', 'B6', 'B7', 'B8', 'B11', 'B12', 'B15', 'B16'],
  };
  for (const [role, b] of Object.entries(expected)) {
    it(`${role}: sees exactly its bundles' registry panels, nothing else`, () => {
      expect(ROLE_DEFAULT_BUNDLES[role]).toEqual(b);
      expect(visibleIds(role)).toEqual(idsOf(b));
    });
  }
  it('Office Staff shows only B3 + B4 + B16 (literal list)', () => {
    expect(visibleIds('office_staff')).toEqual([
      'about', 'crew-schedule', 'kb', 'labor-allocation', 'role-explainer', 'sched-hub', 'sched-retention',
      'sched-retention-rollup', 'sched-summary', 'scheduling', 'store-kb', 'time-off',
    ]);
  });
  it('starred (gated) bundles are NOT on yet: GM has no speed/FOB/Squadle/AI panels, OM no FOB/checklists/AI, no role has B14', () => {
    for (const id of ['dt-sos', 'fob-analysis', 'squadle-checklist', 'gm-brief', 'sage', 'signals']) expect(sees(GM, id)).toBe(false);
    for (const id of ['fob-analysis', 'squadle-checklist', 'signals', 'sage']) expect(sees(OM, id)).toBe(false);
    expect(sees('vp', 'fob-analysis')).toBe(false);
  });
  it('card 3 phrases: GM "events only" gets events (+ its own Impact/Calendar) but not Planning/News; Pay (B15) is VP+DO only', () => {
    expect(sees(GM, 'events')).toBe(true);
    expect(sees(GM, 'planning')).toBe(false);
    expect(sees(GM, 'news')).toBe(false);
    expect(sees('do', 'pay-rate-history')).toBe(true);
    expect(sees('vp', 'pay-rate-history')).toBe(true);
    for (const r of [OM, AS, GM, 'manager']) expect(sees(r, 'pay-rate-history')).toBe(false);
  });
  it('B1-B19 admin tools / security never reach a store or district role by default; IT/Tech gets security + stream-health only', () => {
    for (const r of [GM, OM, AS, 'do', 'vp', 'manager']) for (const id of ['data-manager', 'stream-health', 'settings', 'panel-manager', 'security', 'access-log']) expect(sees(r, id)).toBe(false);
    expect(sees('it_tech', 'security')).toBe(true);
    expect(sees('it_tech', 'stream-health')).toBe(true);
    expect(sees('it_tech', 'data-manager')).toBe(false);
  });
  it('admin and owner see EVERY registry panel', () => {
    expect(visibleIds('admin').length).toBe(PANELS.length);
    expect(visibleIds('owner').length).toBe(PANELS.length);
  });
  it('card 3 close-out numbers (panels visible per role)', () => {
    const counts = Object.fromEntries(['gm', 'om', 'area_supervisor', 'do', 'vp', 'manager', 'office_staff'].map(r => [r, visibleIds(r).length]));
    expect(counts).toMatchSnapshot();
  });
});

describe('DONE WHEN 2.3 / card 4 — kill switch (globally_disabled_panels)', () => {
  it('a panel id on the list is hidden from DO (and every role) and still shown to admin/owner; removing it brings it back', () => {
    expect(sees('do', 'time-off')).toBe(true);
    const list = ['time-off'];
    expect(sees('do', 'time-off', { globalList: list })).toBe(false);
    expect(sees('admin', 'time-off', { globalList: list })).toBe(true);
    expect(sees('owner', 'time-off', { globalList: list })).toBe(true);
    expect(sees('do', 'time-off', { globalList: [] })).toBe(true);
    expect(isPanelKilledForRole('time-off', 'do', roles, list)).toBe(true);
    expect(isPanelKilledForRole('time-off', 'admin', roles, list)).toBe(false);
  });
  it('the saved card-4 list leaves none of those panels visible to DO and all of them visible to admin', () => {
    for (const id of KILL_SWITCH_IDS) {
      expect(sees('do', id, { globalList: KILL_SWITCH_IDS }), `do sees ${id}`).toBe(false);
      expect(sees('admin', id, { globalList: KILL_SWITCH_IDS }), `admin sees ${id}`).toBe(true);
    }
  });
  it('removing one id from the saved list brings that panel back for DO (card 4 DONE WHEN 3) -- shown on a panel DO\'s bundles hold', () => {
    // NOTE: none of the 28 card-4 ids is in any card-3 bundle today (see report), so for THEM removal
    // alone returns the panel to admin/owner only until Fletcher puts it in a bundle. The mechanism
    // itself is proven here on panels DO's bundles do hold, using the saved list plus one of them.
    const saved = [...KILL_SWITCH_IDS, 'proj', 'dt-sos'];
    expect(sees('do', 'proj', { globalList: saved })).toBe(false);
    expect(sees('do', 'dt-sos', { globalList: saved })).toBe(false);
    expect(sees('do', 'proj', { globalList: saved.filter(x => x !== 'proj') })).toBe(true);
    expect(sees('do', 'dt-sos', { globalList: saved.filter(x => x !== 'proj') })).toBe(false); // others stay off
  });
  it('a kill switch beats a per-person ALLOW override (whatever the bundles say)', () => {
    const allow = [{ scope_type: 'user', scope_id: 'u-priya', panel_id: 'time-off', mode: 'allow' }];
    expect(sees(OM, 'time-off', { overrides: allow, userId: 'u-priya', globalList: ['time-off'] })).toBe(false);
  });
});

describe('DONE WHEN 2.4 — per-person overrides still work on top of roles (allow AND deny)', () => {
  const priya = 'u-priya';
  it('ALLOW shows Priya (OM) one extra panel outside her bundles; other OMs do not get it', () => {
    expect(sees(OM, 'pay-rate-history')).toBe(false);
    const allow = [{ scope_type: 'user', scope_id: priya, panel_id: 'pay-rate-history', mode: 'allow' }];
    expect(sees(OM, 'pay-rate-history', { overrides: allow, userId: priya })).toBe(true);
    expect(sees(OM, 'pay-rate-history', { overrides: allow, userId: 'someone-else' })).toBe(false);
  });
  it('DENY hides a bundle panel from one person; admin/owner stay un-restrictable', () => {
    const deny = [{ scope_type: 'user', scope_id: priya, panel_id: 'proj', mode: 'deny' }];
    expect(sees(OM, 'proj')).toBe(true);
    expect(sees(OM, 'proj', { overrides: deny, userId: priya })).toBe(false);
    expect(sees('owner', 'proj', { overrides: deny.map(o => ({ ...o, scope_id: 'u-o' })), userId: 'u-o' })).toBe(true);
  });
});

describe('legacy parity — a role with no enabledBundles behaves exactly as before the change', () => {
  const legacy = roles.map(({ enabledBundles, ...r }) => r);
  it('usesBundles false; canSeePanel === old perm && !disabledPanels formula for every panel and role', () => {
    for (const r of legacy) {
      expect(usesBundles(r)).toBe(false);
      if (r.level <= 1) continue;
      for (const p of PANELS) {
        const old = (!p.perm || hasPermission(r.id, p.perm, legacy)) && !(r.disabledPanels || []).includes(p.id);
        expect(canSeePanel(p, { roleId: r.id, roles: legacy }), `${r.id}/${p.id}`).toBe(old);
      }
    }
  });
});

describe('card 2(h) — SAGE has one decider: the bundle', () => {
  it('GM: panel off AND permission off (they agree); a role holding B14 gets both', () => {
    expect(sees(GM, 'sage')).toBe(false);
    expect(hasPermission(GM, 'analytics.sageBeta', roles)).toBe(false);
    const withAi = roles.map(r => r.id === 'gm' ? { ...r, enabledBundles: [...r.enabledBundles, 'B14'] } : r);
    expect(canSeePanel(PANEL_BY_ID.sage, { roleId: 'gm', roles: withAi })).toBe(true);
    expect(hasPermission('gm', 'analytics.sageBeta', withAi)).toBe(true);
  });
});

describe('card 5 — role setup', () => {
  it('(1) role_level(): every one of the 14 roles has a number in schema.sql AND the migration file, matching DEFAULT_ROLES', () => {
    for (const file of ['supabase/schema.sql', 'supabase/schema-panel-bundles-roles-2026-12-15.sql']) {
      const sql = fs.readFileSync(file, 'utf8');
      const fn = sql.slice(sql.indexOf('function public.role_level'), sql.indexOf('$$;', sql.indexOf('function public.role_level')));
      const lv = Object.fromEntries([...fn.matchAll(/when '([a-z_]+)'\s+then (\d+)/g)].map(m => [m[1], +m[2]]));
      expect(Object.keys(lv).length, file).toBe(14);
      for (const r of DEFAULT_ROLES) expect(lv[r.id], `${file} ${r.id}`).toBe(r.level);
      for (const id of ['office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support']) expect(lv[id]).toBe(7);
    }
  });
  it('(2) the migration yields 14 roles from the 10 currently saved, keeps disabledPanels untouched, sets bundles from the card', () => {
    const ten = DEFAULT_ROLES.filter(r => ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff'].includes(r.id))
      .map(({ enabledBundles, description, descriptionDraft, ...r }) => ({ ...r, disabledPanels: r.id === 'gm' ? ['loc-intel', 'zz-custom'] : ['x-' + r.id], permissions: { ...r.permissions } }));
    ten.find(r => r.id === 'om').permissions['payroll.view'] = true; // the live defect (card 5(3))
    ten.push({ id: 'custom_1', label: 'Custom', level: 8, color: '#000', permissions: {}, disabledPanels: ['a'] });
    const frozen = JSON.parse(JSON.stringify(ten));
    const out = buildBundleMigration(ten);
    expect(ten).toEqual(frozen); // pure
    expect(out.filter(r => r.id !== 'custom_1').length).toBe(14);
    for (const r of out.filter(r => r.id !== 'custom_1')) {
      expect(r.enabledBundles, r.id).toEqual(ROLE_DEFAULT_BUNDLES[r.id]);
      const before = ten.find(t => t.id === r.id);
      if (before) expect(r.disabledPanels).toEqual(before.disabledPanels); // never deleted
    }
    expect(out.find(r => r.id === 'custom_1').enabledBundles).toBeUndefined(); // custom stays legacy
    expect(buildBundleMigration(out)).toEqual(out); // idempotent
  });
  it('(3) OM has no payroll.view after the migration, and no Payroll panel in the sidebar set', () => {
    const live = DEFAULT_ROLES.map(r => r.id === 'om' ? { ...r, permissions: { ...r.permissions, 'payroll.view': true } } : r);
    const migrated = buildBundleMigration(live);
    expect(migrated.find(r => r.id === 'om').permissions['payroll.view']).toBe(false);
    expect(canSeePanel(PANEL_BY_ID['pay-rate-history'], { roleId: 'om', roles: migrated })).toBe(false);
    // even BEFORE the data migration (legacy role carrying payroll.view:true is the live defect):
    // the code default for OM is already false.
    expect(DEFAULT_ROLES.find(r => r.id === 'om').permissions['payroll.view']).toBe(false);
  });
  it('(5) every role has a one-line description flagged as Claude\'s reading; saved ones are never overwritten', () => {
    for (const r of DEFAULT_ROLES) { expect(r.description, r.id).toBeTruthy(); expect(r.description.includes('\n')).toBe(false); }
    expect(DEFAULT_ROLES.find(r => r.id === 'vp').description).toBe('All stores, results only.');
    expect(DEFAULT_ROLES.find(r => r.id === 'area_supervisor').description).toBe('3 to 4 stores.');
    const kept = mergeMissingRoleDescriptions([{ id: 'gm', label: 'GM', level: 6, description: 'Owner wrote this' }]);
    expect(kept[0].description).toBe('Owner wrote this');
  });
});

describe('AppSidebar + nav search (real consumer) per test-login role', () => {
  const h = React.createElement;
  function sidebarTexts(roleId, globalList = []) {
    const props = {
      view: 'command', setView() {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'T', navStyle: 'classic' }, onOpenModal() {}, onLoadFiles() {},
      onSaveSession() {}, onRestoreSession() {}, loadMsg: '', betaMode: false, panelVis: {}, initialCollapsed: false,
      perm: (k) => hasPermission(roleId, k, roles),
      seesPanel: (p) => canSeePanel(p, { roleId, roles, globalList }),
    };
    const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, props));
    return new Set(html.replace(/<[^>]+>/g, '|').split('|').map(s => s.trim().replace(/&amp;/g, '&')).filter(Boolean));
  }
  const sectionLabels = new Set(SECTIONS.map(s => s.label));
  // a panel label equal to a section header ("Planning") can't be told apart in flattened text -- skip those
  const registryLabelsShown = (texts) => PANELS.filter(p => !sectionLabels.has(p.label) && texts.has(p.label)).map(p => p.id);
  for (const r of [GM, OM, AS, 'manager', 'office_staff']) {
    it(`${r}: the sidebar lists only panels its bundles hold (and the nav-kind ones it holds all appear)`, () => {
      const shown = registryLabelsShown(sidebarTexts(r));
      const allowed = new Set(visibleIds(r));
      for (const id of shown) expect(allowed.has(id), `${r} sidebar shows ${id} which no bundle holds`).toBe(true);
      const navKinds = PANELS.filter(p => (p.kind === 'nav' || p.kind === 'test-kitchen') && allowed.has(p.id));
      // labels can collide across panels, so assert presence by label
      const texts = sidebarTexts(r);
      for (const p of navKinds.filter(p => !sectionLabels.has(p.label))) expect(texts.has(p.label), `${r} should list ${p.id}`).toBe(true);
    });
  }
  it('manager (new sign-up) sees B16 in the sidebar and nothing from Admin tools/analytics', () => {
    const t = sidebarTexts('manager');
    for (const label of ['Knowledge Base', 'About', 'What You Can Do']) expect(t.has(label)).toBe(true);
    for (const label of ['Data Manager', 'Stream Health', 'Daily Brief', 'Projections', 'Security']) expect(t.has(label)).toBe(false);
  });
  it('kill switch through the real sidebar: DO loses Daily Brief when listed, admin keeps it', () => {
    expect(PANEL_BY_ID['morning-brief']).toBeTruthy();
    expect(sidebarTexts('admin', ['morning-brief']).has('Daily Brief')).toBe(true);
    expect(sidebarTexts('do', ['morning-brief']).has('Daily Brief')).toBe(false);
  });
});

describe('Roles & Permissions screen + Settings tab (real consumers)', () => {
  const h = React.createElement;
  let root, container;
  afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); });
  function mount(props) {
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(h(AdminPanel, props)); });
    return container;
  }
  function openRoles(userRole = 'owner', orgRoles = DEFAULT_ROLES) {
    const c = mount({ onClose() {}, orgRoles, setOrgRoles() {}, userRole });
    const tab = [...c.querySelectorAll('button')].find(b => b.textContent === 'Roles & Permissions');
    act(() => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    return c;
  }
  it('(5) each of the 14 roles shows its one-line description, flagged "Claude\'s reading — Fletcher to confirm"', () => {
    const c = openRoles();
    for (const r of DEFAULT_ROLES.filter(x => x.id !== 'manager')) expect(c.textContent, r.id).toContain(r.description);
    expect(c.textContent).toContain('Fletcher to confirm');
  });
  it('(f) a bundle-model role shows the new wording and bundle checklist; a legacy role offers the switch', () => {
    const c = openRoles();
    const gm = [...c.querySelectorAll('span')].find(s => s.textContent === 'GM (General Manager)');
    act(() => { gm.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(c.textContent).toContain('panels are off until a bundle turns them on');
    expect(c.textContent).not.toContain('Off by default means visible');
    expect(c.textContent).toContain('B6 · Sales and targets');
    expect(c.textContent).toContain('Waiting on a gate');
  });
  it('a legacy (un-migrated) role keeps the old toggles and offers "Switch to panel bundles"', () => {
    const legacy = DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
    const c = openRoles('owner', legacy);
    const gm = [...c.querySelectorAll('span')].find(s => s.textContent === 'GM (General Manager)');
    act(() => { gm.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(c.textContent).toContain('Switch to panel bundles');
    expect(c.textContent).toContain('still on the old per-panel list');
  });
  it('(4) Settings tab reads "Staff assignments", not "Roles"', () => {
    const src = fs.readFileSync('src/views/management.js', 'utf8');
    expect(src).toContain("['roles','🧑‍💼 Staff assignments']");
    expect(src).not.toContain("['roles','🧑‍💼 Roles']");
  });
});

describe('wiring ratchets (App.js click path, route guard, Theft Signal)', () => {
  const app = fs.readFileSync('src/app/App.js', 'utf8');
  it('every onOpenModal chain shadows perm with the bundle-aware panelGate, so a bundle-granted panel can actually be OPENED', () => {
    expect((app.match(/const perm = panelGate\(modal\);/g) || []).length).toBe(3);
    expect(app).toContain('const panelGate = (modal) =>');
  });
  it('the route guard exempts only legal (Terms & Privacy); panelEnabled uses the admin-exempt kill rule', () => {
    expect(app).toContain("routePanel !== 'legal' && !seesPanel(PANEL_BY_ID[routePanel])");
    expect(app).toContain('!isPanelKilledForRole(id, effectiveRole, orgRoles, globalDisabledPanels)');
  });
  it('Theft Signal is reworded and limited to area supervisors and up (real rule evaluation, per viewer role)', async () => {
    const { MORNING_RULES, ruleVisibleToViewer } = await import('../features/morning-brief.js');
    const rule = MORNING_RULES.find(r => r.id === 'GC_SALES_DIVERGE');
    expect(rule.name).toBe('Sales and guest count moving apart');
    expect(MORNING_RULES.some(r => /theft/i.test(r.name))).toBe(false);
    // the rule really fires on a diverging store...
    expect(rule.evaluate({ salesVsExp: -10, gcVsExp: 3 })).toBeTruthy();
    // ...and is shown only to area_supervisor and up
    for (const r of ['gm', 'sm_am_dm', 'manager', 'office_staff', 'not-a-role']) expect(ruleVisibleToViewer(rule, r), r).toBe(false);
    for (const r of ['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']) expect(ruleVisibleToViewer(rule, r), r).toBe(true);
    expect(ruleVisibleToViewer(rule, undefined)).toBe(true); // no viewer given (headless callers)
    // ...end to end through computeMorningBrief: a GM viewer's store carries no such flag
    const { computeMorningBrief } = await import('../features/morning-brief.js');
    const gmBrief = computeMorningBrief({}, '2026-12-14', {}, undefined, ['0003708'], 'gm');
    for (const st of gmBrief.stores) expect(st.flags.some(f => f.id === 'GC_SALES_DIVERGE')).toBe(false);
  });
});
