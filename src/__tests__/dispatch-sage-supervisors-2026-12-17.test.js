// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797373938002 part D (owner 2026-12-17: "Sage let's go for supervisors and up"): SAGE for area_supervisor, om, do and vp;
// admin/owner keep it; gm, sm_am_dm, manager, office_staff, maintenance, it_tech, people_training and store_support do not.
// Every assertion goes through the REAL consumers (AppSidebar nav + nav search, AppTopbar, canSeePanel, panelGateFor) over a
// bundle-shaped roles config like the live one (14 roles, each with enabledBundles, the hold list loaded) -- and over the
// migration's own output, so "the saved list gets it too" is proven, not assumed.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AppSidebar, AppTopbar } from '../app/shell.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';
import { DEFAULT_ROLES, buildBundleMigration, canSeePanel, hasPermission, panelGateFor, normalizeOrgRoles } from '../engine/permissions.js';
import { KILL_SWITCH_IDS, ROLE_DEFAULT_BUNDLES, isPanelInBundles } from '../engine/panel-bundles.js';
import { applyTierPreset, applyTierPresetToRole, tierPresetDiff, TIER_OF_ROLE } from '../engine/rbac-tier-preset.js';
import { grantSageToRoles, describeChanges, runForTest, SAGE_ROLE_IDS } from '../../scripts/migrate-org-roles-sage.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };
const h = React.createElement;

const ON = ['area_supervisor', 'om', 'do', 'vp'];
const KEEP = ['admin', 'owner'];
const OFF = ['gm', 'sm_am_dm', 'manager', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support'];

// "The live list": 14 roles on bundles, as saved BEFORE this change (no B25, SAGE permission off as the old defaults had it).
const preMigration = () => buildBundleMigration(DEFAULT_ROLES).map(r => !ON.includes(r.id) ? r : {
  ...r, enabledBundles: r.enabledBundles.filter(b => b !== 'B25'), permissions: { ...r.permissions, 'analytics.sageBeta': false },
});
const postMigration = () => normalizeOrgRoles(grantSageToRoles(preMigration()).roles);
const codeDefaults = () => normalizeOrgRoles(buildBundleMigration(DEFAULT_ROLES));

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); container = root = undefined; });

const gateFor = (roleId, roles) => ({
  perm: (k) => hasPermission(roleId, k, roles),
  seesPanel: (p) => canSeePanel(p, { roleId, roles, globalList: KILL_SWITCH_IDS }),
});
function mount(Comp, props) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  act(() => root.render(h(Comp, props)));
}
const unmount = () => { act(() => root.unmount()); container.remove(); container = root = undefined; };
const sidebarProps = (roleId, roles) => ({
  view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {}, settings: { districtName: 'Test' }, onOpenModal: () => {},
  onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', betaMode: false, panelVis: {}, initialCollapsed: false,
  ...gateFor(roleId, roles),
});
const topbarProps = (roleId, roles) => ({
  view: 'command', selStore: null, stores: [], ds: {}, settings: {}, dateRange: null, onDateChange: () => {}, locScope: 'all', onScopeChange: () => {},
  onOpenModal: () => {}, onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '', setView: () => {}, sessionBanner: null,
  onClearSession: () => {}, userRole: roleId, onOpenAdmin: null, betaMode: false, onToggleBeta: () => {}, canViewAsRole: false,
  ...gateFor(roleId, roles),
});
function setNativeValue(el, value) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const sidebarShowsSage = (roleId, roles) => {
  mount(AppSidebar, sidebarProps(roleId, roles));
  // Sections start collapsed: open the one SAGE lives in (Analytics), the way a user does, then read the rendered items.
  const hdr = [...container.querySelectorAll('span')].find(s => s.textContent === 'Analytics');
  if (hdr) act(() => { hdr.parentElement.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const sectionFound = !!hdr;
  const navHit = container.textContent.includes('SAGE');
  const input = container.querySelector('input[placeholder="🔍 Search…"]');
  act(() => { setNativeValue(input, 'SAGE'); });
  const searchHit = !container.textContent.includes('No matches.');
  unmount();
  return { navHit, searchHit, sectionFound };
};
const topbarShowsSage = (roleId, roles) => {
  mount(AppTopbar, topbarProps(roleId, roles));
  const hit = [...container.querySelectorAll('button')].some(b => b.title?.includes('SAGE'));
  unmount();
  return hit;
};
const clickOpens = (id, roles) => {
  const g = gateFor(id, roles);
  return panelGateFor('sage', { roleId: id, roles, perm: g.perm, sees: g.seesPanel, heldIds: KILL_SWITCH_IDS })('analytics.sageBeta');
};

// Both the code defaults and the post-migration live list must behave identically.
for (const [name, mk] of [['code defaults (DEFAULT_ROLES on bundles)', codeDefaults], ['live list after migrate-org-roles-sage.mjs', postMigration]]) {
  describe(`SAGE visibility through the real sidebar, nav search and top bar -- ${name}`, () => {
    const roles = mk();
    it('the hold list does not contain sage (so the hold list is not what decides this)', () => {
      expect(KILL_SWITCH_IDS).not.toContain('sage');
    });
    for (const id of [...ON, ...KEEP]) {
      it(`${id}: SAGE is in the sidebar, in nav search and in the top bar; the click path opens it`, () => {
        const sb = sidebarShowsSage(id, roles);
        expect(sb.sectionFound, 'Analytics section found').toBe(true);
        expect(sb.navHit, 'sidebar').toBe(true);
        expect(sb.searchHit, 'search').toBe(true);
        expect(topbarShowsSage(id, roles), 'top bar').toBe(true);
        expect(hasPermission(id, 'analytics.sageBeta', roles)).toBe(true);
        expect(clickOpens(id, roles)).toBe(true);
      });
    }
    for (const id of OFF) {
      it(`${id}: no SAGE in the sidebar, nav search or top bar; the click path refuses`, () => {
        const sb = sidebarShowsSage(id, roles);
        if (id === 'gm') expect(sb.sectionFound, 'Analytics section is open to check (not a vacuous pass)').toBe(true);
        expect(sb.navHit, 'sidebar').toBe(false);
        expect(sb.searchHit, 'search').toBe(false);
        expect(topbarShowsSage(id, roles), 'top bar').toBe(false);
        expect(hasPermission(id, 'analytics.sageBeta', roles)).toBe(false);
        expect(clickOpens(id, roles)).toBe(false);
      });
    }
  });
}

describe('the pre-migration live list really lacks SAGE for the four roles (the premise of the migration)', () => {
  it('area_supervisor, om, do and vp cannot see SAGE before the step runs', () => {
    const roles = preMigration();
    for (const id of ON) expect(canSeePanel(PANEL_BY_ID.sage, { roleId: id, roles, globalList: KILL_SWITCH_IDS }), id).toBe(false);
  });
  it('the other SAGE-adjacent panels did not move: B14 stays pending, so signals / why-engine / gm-brief stay hidden for the four roles', () => {
    const roles = postMigration();
    for (const id of ON) for (const p of ['signals', 'why-engine', 'gm-brief']) expect(canSeePanel(PANEL_BY_ID[p], { roleId: id, roles, globalList: [] }), `${id}/${p}`).toBe(false);
  });
});

describe('code defaults and the 5-tier preset', () => {
  it('DEFAULT_ROLES: the permission is on for admin, owner, area_supervisor, om, do, vp and off for every other built-in role', () => {
    for (const r of DEFAULT_ROLES) expect(hasPermission(r.id, 'analytics.sageBeta', DEFAULT_ROLES), r.id).toBe([...ON, ...KEEP].includes(r.id));
  });
  it('ROLE_DEFAULT_BUNDLES: B25 (the one-panel SAGE bundle) is on exactly the four roles', () => {
    for (const [id, b] of Object.entries(ROLE_DEFAULT_BUNDLES)) {
      if (KEEP.includes(id)) continue;
      expect(isPanelInBundles('sage', b), id).toBe(ON.includes(id));
    }
  });
  it('the preset grants the permission to Patch/District/Executive roles and never to Store roles, and never takes a permission away', () => {
    const stripped = DEFAULT_ROLES.map(r => ({ ...r, permissions: { ...r.permissions, 'analytics.sageBeta': false } }));
    const applied = applyTierPreset(stripped);
    for (const r of applied) {
      if (!TIER_OF_ROLE[r.id]) continue;
      expect(r.permissions['analytics.sageBeta'], r.id).toBe(ON.includes(r.id));
    }
    const diff = tierPresetDiff(stripped);
    for (const id of ON) expect(diff.find(d => d.id === id)?.grant, id).toEqual(['analytics.sageBeta']);
    for (const id of ['gm', 'sm_am_dm', 'manager']) expect(diff.find(d => d.id === id)?.grant ?? [], id).toEqual([]);
    expect(tierPresetDiff(DEFAULT_ROLES).flatMap(d => d.grant || [])).toEqual([]);   // already granted: nothing to report
    const one = applyTierPresetToRole(stripped.find(r => r.id === 'om'));
    expect({ ...one.permissions, 'analytics.sageBeta': false }).toEqual(stripped.find(r => r.id === 'om').permissions);
  });
});

describe('migrate-org-roles-sage.mjs: pure step', () => {
  it('dry-run description names exactly what changes per role, and only the four roles', () => {
    const { changes } = grantSageToRoles(preMigration());
    const text = describeChanges(changes).join('\n');
    for (const id of ON) expect(text).toMatch(new RegExp(`~ role ${id}: enabledBundles \\[.*\\] -> \\[.*"B25"\\]; analytics\\.sageBeta false -> true`));
    expect(changes.map(c => c.id).sort()).toEqual([...SAGE_ROLE_IDS].sort());
  });
  it('leaves every other role byte-for-byte identical', () => {
    const before = preMigration();
    const { roles } = grantSageToRoles(before);
    for (const r of before.filter(x => !ON.includes(x.id))) expect(roles.find(x => x.id === r.id)).toBe(r);
    for (const id of ON) {
      const a = before.find(r => r.id === id), b = roles.find(r => r.id === id);
      expect(b.disabledPanels).toEqual(a.disabledPanels);
      expect(b.enabledBundles).toEqual([...a.enabledBundles, 'B25']);
      expect({ ...b.permissions, 'analytics.sageBeta': false }).toEqual(a.permissions);
    }
  });
  it('is idempotent: a second pass changes nothing and reports "already has SAGE"', () => {
    const once = grantSageToRoles(preMigration()).roles;
    const twice = grantSageToRoles(once);
    expect(twice.roles).toEqual(once);
    expect(twice.changes.every(c => c.status === 'unchanged')).toBe(true);
    expect(describeChanges(twice.changes).join('\n')).toMatch(/already has SAGE/);
  });
  it('a role that already holds the sage panel through another bundle only gets the permission, no B25; a legacy (no enabledBundles) role only gets the permission', () => {
    const base = preMigration();
    const tweaked = base.map(r => r.id === 'om' ? { ...r, enabledBundles: [...r.enabledBundles, 'B14'] } : r.id === 'vp' ? (({ enabledBundles, ...x }) => x)(r) : r);
    const { roles, changes } = grantSageToRoles(tweaked);
    expect(roles.find(r => r.id === 'om').enabledBundles).not.toContain('B25');
    expect(roles.find(r => r.id === 'om').permissions['analytics.sageBeta']).toBe(true);
    expect('enabledBundles' in roles.find(r => r.id === 'vp')).toBe(false);
    expect(changes.find(c => c.id === 'vp').addBundle).toBe(false);
  });
  it('a role missing from the saved list is reported, not invented', () => {
    const { roles, changes } = grantSageToRoles(preMigration().filter(r => r.id !== 'do'));
    expect(roles.some(r => r.id === 'do')).toBe(false);
    expect(changes.find(c => c.id === 'do').status).toBe('missing');
  });
});

// The script's own main(), end to end, against an in-memory Management API (no network).
const T1 = '00000000-0000-0000-0000-000000000001';
function fakeDb(roles) {
  const db = { row: { key: 'org_roles', tenant_id: T1, data: JSON.parse(JSON.stringify(roles)) }, writes: [] };
  db.fetch = vi.fn(async (url, init) => {
    const q = JSON.parse(init.body).query; let out = [];
    if (/from org_config where key = 'org_roles'/.test(q)) out = [{ ...db.row }];
    else if (/^with u as \(update org_config/.test(q)) { db.writes.push(q); db.row.data = JSON.parse(q.match(/set data = '([\s\S]*?)'::jsonb, updated_at/)[1].replace(/''/g, "'")); }
    else if (/jsonb_array_length/.test(q)) out = [{ n: db.row.data.length }];
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  });
  return db;
}
describe('migrate-org-roles-sage.mjs: main() against a fake database', () => {
  let dir, logSpy;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-mig-'));
    process.env.MIGRATE_BACKUP_DIR = dir; process.env.SUPABASE_ACCESS_TOKEN = 't'; process.env.SUPABASE_PROJECT_REF = 'r';
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); logSpy.mockRestore(); delete process.env.MIGRATE_BACKUP_DIR; fs.rmSync(dir, { recursive: true, force: true }); });
  const logged = () => logSpy.mock.calls.map(c => c.join(' ')).join('\n');

  it('dry run: prints the change per role, writes NOTHING to the database or the repo backup dir', async () => {
    const db = fakeDb(preMigration()); vi.stubGlobal('fetch', db.fetch);
    await runForTest([]);
    expect(db.writes).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
    for (const id of ON) expect(logged()).toMatch(new RegExp(`~ role ${id}: enabledBundles .*"B25".*analytics\\.sageBeta false -> true`));
    expect(logged()).toContain('4 of 4 role(s) would change');
    expect(logged()).toContain('DRY RUN');
  });
  it('--apply writes once (backup first), the saved list then has SAGE for the four, and a second --apply plans and writes nothing', async () => {
    const before = preMigration();
    const db = fakeDb(before); vi.stubGlobal('fetch', db.fetch);
    await runForTest(['--apply']);
    expect(db.writes.length).toBe(1);
    const backups = fs.readdirSync(dir).filter(f => f.startsWith('backup-org-roles-before-sage-'));
    expect(backups.length).toBe(1);
    expect(JSON.parse(fs.readFileSync(path.join(dir, backups[0]), 'utf8')).values.org_roles).toEqual(before);
    const saved = normalizeOrgRoles(db.row.data);
    for (const id of ON) expect(canSeePanel(PANEL_BY_ID.sage, { roleId: id, roles: saved, globalList: KILL_SWITCH_IDS }), id).toBe(true);
    for (const id of OFF) expect(canSeePanel(PANEL_BY_ID.sage, { roleId: id, roles: saved, globalList: KILL_SWITCH_IDS }), id).toBe(false);
    logSpy.mockClear();
    await runForTest([]);
    expect(logged()).toContain('0 of 4 role(s) would change');
    await runForTest(['--apply']);
    expect(db.writes.length).toBe(1);                                    // idempotent: no second write
    expect(logged()).toContain('Nothing to apply');
  });
  it('--restore puts the backup back', async () => {
    const before = preMigration();
    const db = fakeDb(before); vi.stubGlobal('fetch', db.fetch);
    await runForTest(['--apply']);
    const f = path.join(dir, fs.readdirSync(dir).find(x => x.startsWith('backup-org-roles-before-sage-')));
    await runForTest(['--restore', f]);
    expect(db.row.data).toEqual(before);
  });
});
