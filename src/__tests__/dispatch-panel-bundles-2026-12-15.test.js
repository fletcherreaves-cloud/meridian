// @vitest-environment happy-dom
// @ts-nocheck
// Claude role and panel plan (2026-12-15), cards 2-5 -- panels are OFF by default, switched on by
// named bundles. Every assertion that matters runs through a REAL consumer: canSeePanel (the one
// seam App.js's seesPanel/AuthGate/the route guard all call), AppSidebar (the real sidebar + nav
// search index render), AdminPanel/RolesTab (the real Roles & Permissions screen) and
// management.js's Settings tab. A revert of any of those wirings fails a test below.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import ReactDOMServer from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import {
  DEFAULT_ROLES, canSeePanel, hasPermission, isPanelKilledForRole, usesBundles, buildBundleMigration,
  mergeMissingRoleDescriptions, mergeMissingDefaultRoles, panelGateFor, routeStillAllowed, buildTimeOffOnlyOverrideRows,
  reconcileKnownStaleValues, canOverrideLockedActual, canManageRole,
} from '../engine/permissions.js';
import {
  PANEL_BUNDLES, BUNDLE_BY_ID, ROLE_DEFAULT_BUNDLES, BUNDLE_UNMATCHED, KILL_SWITCH_IDS, KILL_SWITCH_PANELS,
  EXPLICITLY_ADMIN_ONLY, OPEN_UNASSIGNED, RETIRED_KILL_IDS, holdGroupsFor, holdInfoFor, panelsInNoBundle, BUNDLE_GATE_SPECS, BUNDLE_GATES, ROLE_PENDING_BUNDLES, bundleIdsMissingFromRegistry, bundlePanelIds,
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

// DEFAULT_ROLES deliberately carry NO enabledBundles (bundle mode is opt-in per PERSISTED role -- see the
// 'inert until migrated' describe below) with ONE exception: `manager` (the role of every uninvited sign-up) fails closed on
// ['B24'], because a tenant-less sign-up cannot read org_config and runs on DEFAULT_ROLES. LEGACY here is the pre-bundle
// baseline, so the manager's bundle list is stripped. The bundle model under test is the migration's own output.
// The live OM holds payroll.view (owner decision 2026-12-16: "they can keep the view"; the DEFAULT_ROLES template still says false -- left
// for the owner), so the baseline models it as true: that is what OM sees today (Pay Rate History included).
const LEGACY = DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r.id === 'om' ? { ...r, permissions: { ...r.permissions, 'payroll.view': true } } : r);
const roles = buildBundleMigration(DEFAULT_ROLES);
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
  it('every card-4 hold id is a real registry id', () => {
    expect(KILL_SWITCH_IDS.filter(id => !PANEL_BY_ID[id])).toEqual([]);
    expect(KILL_SWITCH_IDS.length).toBe(KILL_SWITCH_PANELS.flatMap(g => g.ids).length);
  });
  it('the 19 card-3 bundles exist; owner-assigned B20-B25 and the documented "keep as it is" splits are the only extras', () => {
    expect(PANEL_BUNDLES.filter(b => !b.subsetOf).map(b => b.id)).toEqual(Array.from({ length: 25 }, (_, i) => 'B' + (i + 1)));
    expect(PANEL_BUNDLES.filter(b => b.subsetOf).map(b => b.id)).toEqual(['B11a', 'B17a', 'B5a', 'B6a', 'B7a', 'B8a', 'B12a', 'B5b', 'B6b', 'B6c', 'B8b', 'B8c', 'B11b', 'B12b', 'B12c']);
    // every split is a strict subset of its parent -- it can only ever narrow, never add a panel
    for (const b of PANEL_BUNDLES.filter(x => x.subsetOf)) for (const id of b.panels) expect(BUNDLE_BY_ID[b.subsetOf].panels, `${b.id}:${id}`).toContain(id);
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
    it_tech: ['B3', 'B16', 'B18'],
    people_training: ['B3', 'B4', 'B16'],
    store_support: ['B2', 'B3', 'B16'],
    manager: ['B24'],
    gm: ['B1', 'B2', 'B3', 'B4', 'B5a', 'B6a', 'B8a', 'B10', 'B11a', 'B16', 'B21', 'B22'],
    sm_am_dm: ['B1', 'B2', 'B3', 'B4', 'B5a', 'B16', 'B21'],
    area_supervisor: ['B1', 'B2', 'B3', 'B4', 'B5b', 'B6b', 'B7', 'B8b', 'B10', 'B11b', 'B12b', 'B16', 'B21', 'B22', 'B23', 'B25'],
    om: ['B1', 'B2', 'B3', 'B4', 'B5b', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16', 'B20', 'B21', 'B22', 'B25'],
    do: ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B10', 'B11', 'B12', 'B15', 'B16', 'B20', 'B21', 'B22', 'B25'],
    vp: ['B1', 'B2', 'B3', 'B5', 'B6c', 'B7a', 'B8c', 'B11', 'B12c', 'B16', 'B20', 'B21', 'B22', 'B25'],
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
  it('starred (gated) bundles are NOT on yet: GM has no speed/FOB/Squadle/AI panels, OM no FOB/checklists/Signals (SAGE itself is the owner-granted B25 for AS/OM/DO/VP, 2026-12-17), no role has B14', () => {
    for (const id of ['dt-sos', 'fob-analysis', 'squadle-checklist', 'gm-brief', 'sage', 'signals']) expect(sees(GM, id)).toBe(false);
    for (const id of ['fob-analysis', 'squadle-checklist', 'signals']) expect(sees(OM, id)).toBe(false);
    expect(sees(OM, 'sage')).toBe(true);   // B25, not B14
    expect(sees('vp', 'fob-analysis')).toBe(false);
  });
  it('card 3 phrases: GM "events only" gets events (+ its own Impact/Calendar) but not Planning/News; Pay (B15) is DO and OM only (VP withheld: payroll-sensitive, and the live VP does not see it; OM keeps it by the 2026-12-16 owner decision)', () => {
    expect(sees(GM, 'events')).toBe(true);
    expect(sees(GM, 'planning')).toBe(false);
    expect(sees(GM, 'news')).toBe(false);
    expect(sees('do', 'pay-rate-history')).toBe(true);
    expect(sees(OM, 'pay-rate-history')).toBe(true);
    for (const r of ['vp', AS, GM, 'manager']) expect(sees(r, 'pay-rate-history')).toBe(false);
  });
  it('admin tools / security never reach a store or district role by default; IT/Tech gets security only (no stream-health: owner "keep as is")', () => {
    for (const r of [GM, OM, AS, 'do', 'vp', 'manager']) for (const id of ['data-manager', 'stream-health', 'settings', 'panel-manager', 'security', 'access-log']) expect(sees(r, id)).toBe(false);
    expect(sees('it_tech', 'security')).toBe(true);
    expect(sees('it_tech', 'stream-health')).toBe(false);
    expect(sees('it_tech', 'data-manager')).toBe(false);
  });
  it('admin and owner see EVERY registry panel', () => {
    expect(visibleIds('admin').length).toBe(PANELS.length);
    expect(visibleIds('owner').length).toBe(PANELS.length);
  });
  it('close-out numbers: registry panels visible per role, legacy (before) -> bundle model (after)', () => {
    const after = (r) => visibleIds(r).length;
    const before = (r) => PANELS.filter(p => canSeePanel(p, { roleId: r, roles: LEGACY })).length;
    const table = Object.fromEntries(['gm', 'om', 'area_supervisor', 'do', 'vp', 'sm_am_dm', 'manager', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support']
      .map(r => [r, [before(r), after(r)]]));
    expect(table).toEqual({
      // +1 in the legacy column 2026-12-17 (Bonus Scoreboard, perm analytics.store); the bundle column is unchanged (OPEN_UNASSIGNED).
      // +2 in both columns 2026-12-17 (card 6, role front doors: 'my-store-today' + 'patch-front-door', bundle B1, perm analytics.brief).
      // +1 in BOTH columns 2026-12-17 for om/area_supervisor/do/vp: SAGE (perm analytics.sageBeta + bundle B25), owner "supervisors and up".
      gm: [85, 40], om: [131, 63], area_supervisor: [120, 49], do: [133, 64], vp: [130, 49], sm_am_dm: [86, 20],
      manager: [86, 1], office_staff: [106, 12], maintenance: [106, 7], it_tech: [106, 6], people_training: [106, 12], store_support: [106, 6],
    });
  });
});

describe('DONE WHEN 2.3 / card 4 — panels on hold (globally_disabled_panels)', () => {
  it('a panel id on the hold list is hidden from DO (and every role) and still shown to admin/owner; removing it brings it back', () => {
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
  it('a hold beats a per-person ALLOW override (whatever the bundles say)', () => {
    const allow = [{ scope_type: 'user', scope_id: 'u-priya', panel_id: 'time-off', mode: 'allow' }];
    expect(sees(OM, 'time-off', { overrides: allow, userId: 'u-priya', globalList: ['time-off'] })).toBe(false);
  });
});

describe('DONE WHEN 2.4 — per-person overrides still work on top of roles (allow AND deny)', () => {
  const priya = 'u-priya';
  it('ALLOW shows Priya (OM) one extra panel outside her bundles; other OMs do not get it', () => {
    expect(sees(OM, 'lfz-gap')).toBe(false);   // (was pay-rate-history until OM kept it, 2026-12-16)
    const allow = [{ scope_type: 'user', scope_id: priya, panel_id: 'lfz-gap', mode: 'allow' }];
    expect(sees(OM, 'lfz-gap', { overrides: allow, userId: priya })).toBe(true);
    expect(sees(OM, 'lfz-gap', { overrides: allow, userId: 'someone-else' })).toBe(false);
  });
  it('DENY hides a bundle panel from one person; admin/owner stay un-restrictable', () => {
    const deny = [{ scope_type: 'user', scope_id: priya, panel_id: 'proj', mode: 'deny' }];
    expect(sees(OM, 'proj')).toBe(true);
    expect(sees(OM, 'proj', { overrides: deny, userId: priya })).toBe(false);
    expect(sees('owner', 'proj', { overrides: deny.map(o => ({ ...o, scope_id: 'u-o' })), userId: 'u-o' })).toBe(true);
  });
});

describe('legacy parity — a role with no enabledBundles behaves exactly as before the change', () => {
  const legacy = LEGACY;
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
  it('(3) OM KEEPS payroll.view through the migration (owner decision 2026-12-16 reversed the card 5(3) drop); the migration never rewrites any role\'s permissions', () => {
    const live = DEFAULT_ROLES.map(r => r.id === 'om' ? { ...r, permissions: { ...r.permissions, 'payroll.view': true } } : r);
    const migrated = buildBundleMigration(live);
    expect(migrated.find(r => r.id === 'om').permissions['payroll.view']).toBe(true);
    expect(hasPermission('om', 'payroll.view', migrated)).toBe(true);
    for (const r of migrated) expect(r.permissions, r.id).toEqual(live.find(l => l.id === r.id)?.permissions ?? r.permissions);
    // The Pay Rate History SIDEBAR panel is decided by B15 alone under bundles, so OM's bundle list carries B15 to keep it (owner:
    // "they can keep the view"). Through the real canSeePanel/bundle path on the migration's own output:
    expect(ROLE_DEFAULT_BUNDLES.om).toContain('B15');
    expect(canSeePanel(PANEL_BY_ID['pay-rate-history'], { roleId: 'om', roles: migrated })).toBe(true);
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
  it('manager (new sign-up) gets NO sidebar entries at all (its one panel, Account Setup, is internal and shown by the shell\'s own landing)', () => {
    const t = sidebarTexts('manager');
    for (const label of ['Knowledge Base', 'About', 'What You Can Do', 'Time Off', 'Data Manager', 'Stream Health', 'Daily Brief', 'Projections', 'Security', 'Account Setup']) expect(t.has(label), label).toBe(false);
  });
  it('hold through the real sidebar: DO loses Daily Brief when listed, admin keeps it', () => {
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
  function openRoles(userRole = 'owner', orgRoles = roles) {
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
    const c = openRoles('owner', LEGACY);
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

describe('inert until migrated (review item B)', () => {
  it('DEFAULT_ROLES carry no enabledBundles -- except manager, which fails closed on the Account Setup bundle only', () => {
    for (const r of DEFAULT_ROLES) {
      if (r.id === 'manager') { expect(r.enabledBundles).toEqual(['B24']); continue; }
      expect(usesBundles(r), r.id).toBe(false);
    }
  });
  it('a role ABSENT from a persisted org_roles (appended by mergeMissingDefaultRoles) is legacy, not bundle mode', () => {
    const persisted = LEGACY.filter(r => !['maintenance', 'it_tech', 'people_training', 'store_support', 'office_staff'].includes(r.id));
    const merged = mergeMissingDefaultRoles(persisted);
    for (const id of ['maintenance', 'it_tech', 'people_training', 'store_support', 'office_staff']) {
      const r = merged.find(x => x.id === id);
      expect(usesBundles(r), id).toBe(false);
      // legacy behavior = perm key AND NOT in disabledPanels (a manager-template role sees the analytics.store panels)
      expect(canSeePanel(PANEL_BY_ID['planning'], { roleId: id, roles: merged }), id).toBe(true);
    }
  });
  it('the migration (not the defaults) is what turns bundles on', () => {
    expect(usesBundles(buildBundleMigration(LEGACY).find(r => r.id === 'gm'))).toBe(true);
  });
  it('a hand-edited null/string enabledBundles fails CLOSED (still bundle mode, grants nothing), not back to legacy', () => {
    for (const bad of [null, 'B1', 42, {}]) {
      const edited = roles.map(r => r.id === 'gm' ? { ...r, enabledBundles: bad } : r);
      expect(usesBundles(edited.find(r => r.id === 'gm'))).toBe(true);
      expect(visibleIds('gm', { roles: edited }), String(bad)).toEqual([]);
    }
    const emptyList = roles.map(r => r.id === 'gm' ? { ...r, enabledBundles: [] } : r);
    expect(canSeePanel(PANEL_BY_ID['proj'], { roleId: 'gm', roles: emptyList })).toBe(false);
  });
});

describe('click path: a bundle-granted panel can actually be OPENED (panelGateFor, the gate App.js onOpenModal shadows perm with)', () => {
  const perm = (roleId, rs = roles) => (key) => hasPermission(roleId, key, rs);
  const gate = (modal, roleId, rs = roles) => panelGateFor(modal, { roleId, roles: rs, perm: perm(roleId, rs), sees: (p) => canSeePanel(p, { roleId, roles: rs }) });
  // No DEFAULT bundle grants a panel past its perm key any more (owner: bundles never expose more than today), so
  // the gate is exercised on a role the owner has widened by hand in the Roles screen: GM + B8 and B6.
  const widened = roles.map(r => r.id === 'gm' ? { ...r, enabledBundles: [...r.enabledBundles, 'B8', 'B6'] } : r);
  it('GM lacks analytics.forecasting; once an owner ticks B8 for GM the OLD perm check refuses, the gate opens proj', () => {
    expect(perm('gm', widened)('analytics.forecasting')).toBe(false);          // what onOpenModal used to test
    expect(gate('proj', 'gm', widened)('analytics.forecasting')).toBe(true);   // what it tests now
    expect(gate('proj', 'gm')('analytics.forecasting')).toBe(false);           // default GM: not granted, so not openable
  });
  it('and refuses a panel the GM\'s bundles do not hold, even though the key would pass (data-manager, sage)', () => {
    expect(gate('data-manager', 'gm')('data.opsVisibility')).toBe(false);
    expect(gate('sage', 'gm')('analytics.sageBeta')).toBe(false);
  });
  it('colon-suffixed modals resolve to their panel; non-registry modals and legacy roles fall back to the real perm()', () => {
    expect(gate('ranking:score', 'gm', widened)('analytics.store')).toBe(true);
    expect(gate('ranking:score', 'gm')('analytics.store')).toBe(false);
    expect(gate('upload', 'gm')('data.upload')).toBe(perm('gm')('data.upload'));
    const legacyGate = gate('proj', 'gm', LEGACY);
    expect(legacyGate('analytics.forecasting')).toBe(hasPermission('gm', 'analytics.forecasting', LEGACY)); // false, as before
  });
  it('every registry panel a bundle role can SEE, its gate also lets it open (sidebar and click path agree)', () => {
    for (const r of ['gm', 'om', 'area_supervisor', 'do', 'vp', 'manager', 'office_staff', 'it_tech']) {
      for (const p of PANELS) {
        const g = gate(p.id, r)(p.perm || 'analytics.store');
        expect(g, r + '/' + p.id).toBe(canSeePanel(p, { roleId: r, roles }));
      }
    }
  });
});

describe('route guard (routeStillAllowed, the function App.js\'s guard effect calls)', () => {
  it('bounces a route the role cannot see; allows one it can; no route is fine', () => {
    const s = (roleId) => (p) => canSeePanel(p, { roleId, roles });
    expect(routeStillAllowed('stream-health', s('gm'))).toBe(false);
    expect(routeStillAllowed('monthly-proj', s('gm'))).toBe(true);
    expect(routeStillAllowed('proj', s('gm'))).toBe(false);
    expect(routeStillAllowed(null, s('gm'))).toBe(true);
    expect(routeStillAllowed('stream-health', s('admin'))).toBe(true);
  });
  it('legal (Terms & Privacy) is exempt for EVERY role, including ones whose bundles do not hold it; nothing else is', () => {
    for (const r of ['gm', 'om', 'manager', 'office_staff', 'it_tech']) {
      expect(canSeePanel(PANEL_BY_ID.legal, { roleId: r, roles }), r + ' sees legal in sidebar').toBe(false);
      expect(routeStillAllowed('legal', (p) => canSeePanel(p, { roleId: r, roles })), r).toBe(true);
    }
    expect(routeStillAllowed('user-settings', (p) => canSeePanel(p, { roleId: 'gm', roles }))).toBe(false);
  });
});

describe('"Time Off only" under bundles (the legacy fixture is unchanged in time-off-e2e-harness.test.js)', () => {
  const rows = buildTimeOffOnlyOverrideRows('u-restricted'); // the real builder: deny every other panel + ALLOW time-off
  const sees = (id, extra = {}) => canSeePanel(PANEL_BY_ID[id], { roleId: 'manager', userId: 'u-restricted', roles, overrides: rows, ...extra });
  it('the restricted manager sees exactly time-off', () => {
    expect(PANELS.filter(p => sees(p.id)).map(p => p.id)).toEqual(['time-off']);
  });
  it('a panel registered AFTER the rows were written no longer leaks (it did under the legacy model)', () => {
    const brandNew = { id: 'some-future-panel', label: 'Future', perm: null, kind: 'nav', section: 'people' };
    expect(canSeePanel(brandNew, { roleId: 'manager', userId: 'u-restricted', roles, overrides: rows })).toBe(false);
    expect(canSeePanel(brandNew, { roleId: 'manager', userId: 'u-restricted', roles: LEGACY, overrides: rows })).toBe(false); // v6.257: the Time Off-only sentinel row now closes this under the legacy model too
  });
  it('a same-role colleague without overrides keeps exactly the manager bundle panels (count derived from the definition)', () => {
    const expected = [...bundlePanelIds(ROLE_DEFAULT_BUNDLES.manager)].filter(id => PANEL_BY_ID[id]).length;
    expect(PANELS.filter(p => canSeePanel(p, { roleId: 'manager', userId: 'u-other', roles, overrides: rows })).length).toBe(expected);
  });
});

describe('Theft Signal / GC_SALES_DIVERGE through computeMorningBrief with a genuinely diverging store', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-15T15:00:00')); });
  afterEach(() => { vi.useRealTimers(); });
  async function brief(viewer) {
    const { computeMorningBrief } = await import('../features/morning-brief.js');
    const { STORE_NAMES } = await import('../constants.js');
    const loc = Object.keys(STORE_NAMES)[0];
    const laborRows = [];
    // 40 days of history: sales $5,000, GC 250 -> norm ratio 0.05 guests per sales dollar
    for (let i = 2; i <= 41; i++) {
      const d = new Date('2026-12-15T12:00:00'); d.setDate(d.getDate() - i);
      laborRows.push({ loc, date: d, sales: 5000, gc: 250, projSales: 5000, actualGC: 250 });
    }
    // target day (Dec 14): sales -24% to projection, but guest count +37% above what that sales level implies
    laborRows.push({ loc, date: new Date('2026-12-14T12:00:00'), sales: 3800, projSales: 5000, gc: 260, actualGC: 260 });
    return { loc, out: computeMorningBrief({ laborRows }, new Date('2026-12-14T12:00:00'), {}, undefined, [loc], viewer) };
  }
  const flagIds = (out) => out.stores.flatMap(s => s.flags.map(f => f.id));
  it('premise: with no viewer given the store DOES raise the flag (so the next two assertions are not vacuous)', async () => {
    const { out } = await brief(undefined);
    expect(flagIds(out)).toContain('GC_SALES_DIVERGE');
    const f = out.stores[0].flags.find(x => x.id === 'GC_SALES_DIVERGE');
    expect(f.name).toBe('Sales and guest count moving apart');
  });
  it('a GM (and SM/AM/DM, manager) viewer gets no such flag; an OM / area supervisor / DO does', async () => {
    for (const v of ['gm', 'sm_am_dm', 'manager']) expect(flagIds((await brief(v)).out), v).not.toContain('GC_SALES_DIVERGE');
    for (const v of ['om', 'area_supervisor', 'do', 'vp', 'owner']) expect(flagIds((await brief(v)).out), v).toContain('GC_SALES_DIVERGE');
  });
});

describe('owner decisions, 2026-12-15 follow-up', () => {
  const legacyVisible = (r) => new Set(PANELS.filter(p => canSeePanel(p, { roleId: r, roles: LEGACY })).map(p => p.id));
  const visibleSet = (r, extra = {}) => new Set(visibleIds(r, extra));

  it('3. REVERT = keep as is: for EVERY role and EVERY registry panel, visible(bundle model) is a subset of visible(legacy)', () => {
    for (const r of DEFAULT_ROLES.map(x => x.id)) {
      const legacy = legacyVisible(r);
      const gained = [...visibleSet(r)].filter(id => !legacy.has(id));
      expect(gained, `${r} gains panels it does not have today`).toEqual([]);
    }
  });
  it('3. the specific gains named by the owner are gone (and AS keeps priority-brief)', () => {
    const gone = {
      gm: ['proj', 'ranking', 'top-bottom', 'labor-opportunity-cost', 'lfz-gap', 'fcst-accuracy', 'forecast-exceptions', 'forecast-reports', 'trend-report', 'yoy-trends'],
      area_supervisor: ['above-store', 'district-lens', 'operator-summary'],
      sm_am_dm: ['lfz-gap', 'labor-opportunity-cost'],
      vp: ['dt-oepe-report', 'daypart-oepe-report'],
      it_tech: ['stream-health'],
    };
    for (const [r, ids] of Object.entries(gone)) for (const id of ids) expect(sees(r, id), `${r}/${id}`).toBe(false);
    // what each of those roles DOES keep from the split bundles
    expect(sees(GM, 'monthly-proj')).toBe(true); expect(sees(GM, 'yearly-proj')).toBe(true); expect(sees(GM, 'labor-analysis')).toBe(true);
    expect(sees(AS, 'compare')).toBe(true); expect(sees(AS, 'opportunity-dollars')).toBe(false);   // the live AS does not see it (B12b)
    expect(sees('vp', 'dt-sos')).toBe(true); expect(sees('do', 'dt-oepe-report')).toBe(true);
    expect(sees(AS, 'priority-brief')).toBe(true);               // kept: legacy AS had it (bundle B23)
    expect(legacyVisible(AS).has('priority-brief')).toBe(true);
    expect(sees(AS, 'priority-brief', { globalList: KILL_SWITCH_IDS })).toBe(false); // ...but it stays on the kill list (card 4)
  });

  it('1. live-ops + brief -> OM, DO, VP only; forms-library + forms-print -> gm/om/area_supervisor/do/vp; email-digests -> admin only', () => {
    for (const id of ['live-ops', 'brief']) {
      for (const r of ['om', 'do', 'vp']) expect(sees(r, id), `${r}/${id}`).toBe(true);
      for (const r of ['gm', 'area_supervisor', 'sm_am_dm', 'manager', 'office_staff']) expect(sees(r, id), `${r}/${id}`).toBe(false);
    }
    for (const id of ['forms-library', 'forms-print']) {
      for (const r of ['gm', 'om', 'area_supervisor', 'do', 'vp']) expect(sees(r, id), `${r}/${id}`).toBe(true);
      for (const r of ['sm_am_dm', 'manager', 'office_staff']) expect(sees(r, id), `${r}/${id}`).toBe(false);
    }
    expect(EXPLICITLY_ADMIN_ONLY).toEqual(['email-digests']);
    expect(panelsInNoBundle(PANELS)).toContain('email-digests');
    for (const r of DEFAULT_ROLES.map(x => x.id).filter(x => !['admin', 'owner'].includes(x))) expect(sees(r, 'email-digests'), r).toBe(false);
    expect(sees('admin', 'email-digests') && sees('owner', 'email-digests')).toBe(true);
  });
  it('1. the five still-undecided panels stay unassigned: admin/owner only, listed as open', () => {
    expect(OPEN_UNASSIGNED).toEqual(['daily-review', 'dicompare', 'loc-intel', 'weather-impact', 'bonus-scoreboard']);
    const unassigned = panelsInNoBundle(PANELS);
    for (const id of OPEN_UNASSIGNED) {
      expect(unassigned, id).toContain(id);
      for (const r of DEFAULT_ROLES.map(x => x.id).filter(x => !['admin', 'owner'].includes(x))) expect(sees(r, id), `${r}/${id}`).toBe(false);
    }
  });

  it('2. Daily Brief + Log Something STAY on the hold list (owner re-confirmed); bundle B21 returns them to the roles that had them when the hold lifts', () => {
    expect(KILL_SWITCH_IDS).toContain('morning-brief');
    expect(KILL_SWITCH_IDS).toContain('quick-capture');
    expect(RETIRED_KILL_IDS).toEqual([]);
    const lifted = KILL_SWITCH_IDS.filter(id => !['morning-brief', 'quick-capture'].includes(id));
    for (const r of ['gm', 'sm_am_dm', 'area_supervisor', 'om', 'do', 'vp']) {
      for (const id of ['morning-brief', 'quick-capture']) {
        expect(sees(r, id, { globalList: KILL_SWITCH_IDS }), `${r}/${id} while on hold`).toBe(false);   // held for every role...
        expect(sees(r, id, { globalList: lifted }), `${r}/${id} once the hold lifts`).toBe(true);       // ...back via B21 afterwards
      }
    }
    for (const id of ['morning-brief', 'quick-capture']) expect(sees('admin', id, { globalList: KILL_SWITCH_IDS }) && sees('owner', id, { globalList: KILL_SWITCH_IDS }), id).toBe(true);
    // the others stay held too
    for (const id of ['attention', 'task-queue', 'perf-reviews', 'one-pager', 'checklist-fill', 'priority-brief']) expect(KILL_SWITCH_IDS, id).toContain(id);
    // through the REAL sidebar
    const sidebar = (roleId, globalList) => {
      const h = React.createElement;
      const html = ReactDOMServer.renderToStaticMarkup(h(AppSidebar, {
        view: 'command', setView() {}, selStore: 'X', stores: [], ds: {}, settings: { districtName: 'T', navStyle: 'classic' }, onOpenModal() {},
        onLoadFiles() {}, onSaveSession() {}, onRestoreSession() {}, loadMsg: '', betaMode: false, panelVis: {}, initialCollapsed: false,
        perm: (k) => hasPermission(roleId, k, roles), seesPanel: (p) => canSeePanel(p, { roleId, roles, globalList }),
      }));
      return new Set(html.replace(/<[^>]+>/g, '|').split('|').map(x => x.trim().replace(/&amp;/g, '&')).filter(Boolean));
    };
    for (const r of [GM, 'sm_am_dm', OM]) {
      const held = sidebar(r, KILL_SWITCH_IDS), back = sidebar(r, lifted);
      expect(held.has('Daily Brief') || held.has('Log Something'), r + ' held').toBe(false);
      expect(back.has('Daily Brief') && back.has('Log Something'), r + ' lifted').toBe(true);
    }
    expect(sidebar('admin', KILL_SWITCH_IDS).has('Daily Brief')).toBe(true); // admin/owner still see held panels
  });

  it('hold wording: per-group "turns back on when" conditions (owner 2026-12-15)', () => {
    const on = (id) => holdInfoFor(id).on;
    expect(on('smg-voice')).toMatch(/under 8 days old/);
    expect(on('smg-voice')).toMatch(/reappears automatically/);
    expect(on('forms-completion')).toMatch(/good source is found/);
    expect(on('forms-completion')).not.toMatch(/import runs daily/);
    expect(on('time-punches')).toBe(on('forms-reviews'));
    expect(on('delivery-mix')).toBe(on('channel-intel'));       // Digital group: one condition
    expect(holdInfoFor('email-digests')).toBeNull();            // not a hold panel
    expect(holdGroupsFor(['perf-reviews', 'one-pager', 'not-a-panel']).map(g => g.ids)).toEqual([['perf-reviews'], ['one-pager']]);
    expect(holdGroupsFor(null)).toEqual([]);
    expect(KILL_SWITCH_PANELS.every(g => g.on && g.why && !/\bkill/i.test(g.on + g.why))).toBe(true);
  });

  it('4. manager (new sign-up default) = the Account Setup splash ONLY (owner 2026-12-15: no Time Off until granted, no data), bottom rung', () => {
    expect(ROLE_DEFAULT_BUNDLES.manager).toEqual(['B24']);
    expect(visibleIds('manager')).toEqual(['account-setup']);
    const gm = DEFAULT_ROLES.find(r => r.id === 'manager');
    expect(gm.level).toBe(7);
    // no Time Off, no Help (incl. store-kb, which carries analytics.store), no data panel of any kind
    for (const id of ['time-off', 'kb', 'about', 'role-explainer', 'store-kb']) expect(sees('manager', id), id).toBe(false);
    // a persisted list still carrying level 3 (and the older 6) is reconciled to 7 on load
    for (const stale of [3, 6]) expect(reconcileKnownStaleValues([{ id: 'manager', label: 'Manager', level: stale, system: true, description: 'x' }])[0].level).toBe(7);
  });
  it('4. nothing keys off manager being level 3 any more: it cannot override a locked actual, and Time Off treats it as the bottom rung', async () => {
    expect(canOverrideLockedActual('manager', 'GM')).toBe(false);   // was true at level 3: GM(6) - manager(3) >= 2
    expect(canOverrideLockedActual('do', 'GM')).toBe(true);         // the real overrider is unchanged
    const { roleLevel } = await import('../engine/time-off.js');
    expect(roleLevel('manager')).toBe(7);
    expect(roleLevel('do')).toBe(3);
  });
});

describe('starred bundles B7/B9/B13/B14: pending, with the exact gate condition documented (owner 2026-12-15)', () => {
  it('every pending bundle names a gate that has an exact condition, the existing signal, and what is missing; none auto-enables yet', () => {
    const gates = new Set();
    for (const [role, list] of Object.entries(ROLE_PENDING_BUNDLES)) {
      for (const { bundle, gate } of list) {
        gates.add(gate);
        expect(BUNDLE_GATE_SPECS[gate], `${role}/${bundle} gate ${gate}`).toBeTruthy();
        expect(ROLE_DEFAULT_BUNDLES[role], `${role} must NOT carry pending ${bundle} yet`).not.toContain(bundle);
      }
    }
    expect([...gates].sort()).toEqual(['FOB', 'Squadle', 'card 7', 'speed']);
    for (const g of gates) {
      const spec = BUNDLE_GATE_SPECS[g];
      expect(spec.condition.length, g).toBeGreaterThan(10);
      expect(spec.existing, g).toBeTruthy(); expect(spec.missing, g).toBeTruthy();
      expect(spec.autoEnable, `${g}: no gate is fully machine-checkable today`).toBe(false);
      expect(BUNDLE_GATES[g]).toBe(spec.condition);
    }
    expect(BUNDLE_GATES.FOB).toBe('the FOB tile shows this month\'s FOB % on 3 fresh loads, never "No FOB data".');
  });
  it('through the real visibility gate: a pending bundle\'s panels stay hidden (GM: dt-sos/fob-analysis/squadle; OM: signals/gm-brief; sage is B25, not B14)', () => {
    for (const id of ['dt-sos', 'fob-analysis', 'squadle-checklist']) expect(sees(GM, id), `gm/${id}`).toBe(false);
    for (const id of ['signals', 'gm-brief', 'fob-analysis', 'squadle-checklist']) expect(sees(OM, id), `om/${id}`).toBe(false);
  });
  it('daily-review, dicompare, loc-intel, weather-impact stay admin/owner only (owner 2026-12-15)', () => {
    for (const id of ['daily-review', 'dicompare', 'loc-intel', 'weather-impact']) {
      for (const r of DEFAULT_ROLES.map(x => x.id).filter(x => !['admin', 'owner'].includes(x))) expect(sees(r, id), `${r}/${id}`).toBe(false);
      expect(sees('admin', id) && sees('owner', id)).toBe(true);
    }
  });
});

describe('review of #2462: hold applies in EVERY mode, and the unassigned sign-up role stays VP+-managed', () => {
  it('the click-path gate refuses a held panel for a LEGACY-model role too (forms-reviews modal chain), and still opens it for admin/owner', () => {
    const gate = (modal, roleId, rs) => panelGateFor(modal, { roleId, roles: rs, perm: () => true, sees: () => true, heldIds: KILL_SWITCH_IDS });
    for (const rs of [LEGACY, roles]) {
      for (const r of ['gm', 'om', 'do', 'vp', 'area_supervisor']) expect(gate('forms-reviews', r, rs)('analytics.store'), `${r} ${rs === LEGACY ? 'legacy' : 'bundle'}`).toBe(false);
      for (const r of ['admin', 'owner']) expect(gate('forms-reviews', r, rs)('analytics.store')).toBe(true);
    }
    // not held -> unchanged behaviour (legacy role falls back to the real perm)
    expect(gate('proj', 'gm', LEGACY)('x')).toBe(true);
    // and with no hold list given, nothing changes for anyone
    expect(panelGateFor('forms-reviews', { roleId: 'gm', roles: LEGACY, perm: () => 'PERM', sees: () => false })()).toBe('PERM');
  });
  it('canManageRole: GM/AS/OM/DO cannot see or manage the unassigned sign-up role (only VP and above could at level 3); other ranks are unchanged', () => {
    for (const r of ['gm', 'area_supervisor', 'om', 'do', 'sm_am_dm', 'manager']) expect(canManageRole(r, 'manager', roles), r).toBe(false);
    for (const r of ['vp', 'admin', 'owner']) expect(canManageRole(r, 'manager', roles), r).toBe(true);
    // everything else still compares levels
    expect(canManageRole('do', 'gm', roles)).toBe(true);
    expect(canManageRole('gm', 'do', roles)).toBe(false);
    expect(canManageRole('vp', 'do', roles)).toBe(true);
    expect(canManageRole('om', 'sm_am_dm', roles)).toBe(true);
  });
});
