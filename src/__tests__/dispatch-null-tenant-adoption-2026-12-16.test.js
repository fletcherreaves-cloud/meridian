// @vitest-environment happy-dom
// @ts-nocheck
// Security finding (v6.166): an uninvited sign-up is to land with profiles.tenant_id NULL so every tenant policy fails
// closed; the tenant is set only when an admin assigns the person a role/stores. This file drives the REAL Admin > Users
// handler (AdminPanel -> UsersTab.updateRole) against an in-memory profiles table that honours .eq/.is/.select the way
// PostgREST does, so "does not touch a person who already has a tenant" is measured, not assumed. It also covers the
// ['__none__'] zero-store profile through the real Settings/Role-Explainer renderers.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ADMIN_ID = 'admin-1', ADMIN_TENANT = 'tenant-of-the-acting-admin';
let table, calls, failTenantWrite, touched, silentTenantBlock;
const rowsMatching = (q) => table.filter(r =>
  q.eq.every(([c, v]) => r[c] === v) && q.isNull.every(c => r[c] == null));

function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } } }), getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({}), signInWithOtp: async () => ({ error: null }) },
    rpc: async () => ({ data: null, error: null }),
    from(tbl) {
      const q = { tbl, op: 'select', patch: null, eq: [], isNull: [], wantRows: false, single: false };
      const run = async () => {
        if (tbl !== 'profiles') { touched.push(tbl + ':' + q.op + (q.patch ? ':w' : '')); return { data: q.single ? null : (q.op === 'upsert' ? [{ id: 'x' }] : []), error: null }; }
        if (q.op === 'update') {
          const hit = rowsMatching(q);
          calls.push({ patch: { ...q.patch }, id: (q.eq.find(([c]) => c === 'id') || [])[1], guarded: q.isNull.includes('tenant_id'), matched: hit.length });
          if ('tenant_id' in q.patch && failTenantWrite) return { data: null, error: { message: 'rls: tenant_id not writable' } };
          if ('tenant_id' in q.patch && silentTenantBlock) return { data: [], error: null };   // RLS-filtered: no error, zero rows
          hit.forEach(r => Object.assign(r, q.patch));
          return { data: q.wantRows ? hit.map(r => ({ id: r.id })) : null, error: null };
        }
        const hit = rowsMatching(q).map(r => ({ ...r }));
        return { data: q.single ? (hit[0] || null) : hit, error: null };
      };
      const api = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => run().then(res, rej);
        if (k === 'update') return (p) => { q.op = 'update'; q.patch = p; return api; };
        if (k === 'upsert' || k === 'insert') return (p) => { q.op = 'upsert'; q.patch = p; return api; };
        if (k === 'select') return () => { if (q.op === 'update') q.wantRows = true; return api; };
        if (k === 'eq') return (c, v) => { q.eq.push([c, v]); return api; };
        if (k === 'is') return (c, v) => { if (v === null) q.isNull.push(c); return api; };
        if (k === 'maybeSingle' || k === 'single') return () => { q.single = true; return api; };
        return () => api;
      } });
      return api;
    },
  };
}
let client;
const grantMock = vi.fn();
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  get supabase() { return client; },
  logAppAccess: async () => ({ error: null }),
  grantTimeOffAdmin: (...a) => grantMock(...a),
  revokeTimeOffAdmin: async () => ({ error: null }),
}));
const { AdminPanel } = await import('../views/admin.js');
const { updateProfileAsAdmin, adoptNullTenant } = await import('../lib/profile-tenant.js');
const { DEFAULT_ROLES, normalizeOrgRoles, canSeePanel, getOrgRoles, buildBundleMigration } = await import('../engine/permissions.js');
const { sendRosterInvite, RoleStoresEditModal, AdminUsersTab } = await import('../views/time-off.js');
const { applyInviteToExistingProfile } = await import('../lib/profile-tenant.js');
const { buildEligibleRoster } = await import('../engine/time-off.js');
const { LocationsEditorModal } = await import('../views/admin.js');
const { savePanelAccessOverridesBatch, savePanelAccessOverride } = await import('../lib/supabase.js');
const { buildTimeOffOnlyOverrideRows } = await import('../engine/permissions.js');
const { PANELS, PANEL_BY_ID, shouldRenderAccountSetupSplash, roleAfterProfileRead, isRestrictedToAccountSetupOnly } = await import('../app/panel-registry.js');
const { locsToPersist, singleRealLoc } = await import('../engine/accessible-locs.js');
const h = React.createElement;

let root, container, alerts;
beforeEach(() => {
  failTenantWrite = false; silentTenantBlock = false; calls = []; alerts = []; touched = [];
  table = [
    { id: ADMIN_ID, role: 'admin', tenant_id: ADMIN_TENANT, email: 'admin@x.test', name: 'Admin', created_at: '2026-01-01' },
    { id: 'new-1', role: 'manager', tenant_id: null, accessible_locs: ['__none__'], email: 'new@x.test', name: 'New Signup', created_at: '2026-12-15' },
    { id: 'old-1', role: 'gm', tenant_id: 'tenant-of-someone-else', accessible_locs: ['0003708'], email: 'gm@x.test', name: 'Existing Gm', created_at: '2026-06-01' },
  ];
  client = makeClient();
  window.alert = (m) => alerts.push(m);
  window.confirm = () => true;   // the zero-store promotion prompt: accepted by default; its own describe overrides it
});
afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); });

async function mountAdminUsers() {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(AdminPanel, { onClose() {}, orgRoles: DEFAULT_ROLES, userRole: 'admin', isDeveloper: false })); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  return container;
}
async function chooseRole(email, role) {
  const sels = [...container.querySelectorAll('select')].filter(s => [...s.options].some(o => o.value === 'manager'));
  const sel = sels.find(s => (s.closest('[style*="grid"]')?.textContent || '').includes(email.split('@')[0]));
  expect(sel, 'role select for ' + email).toBeTruthy();
  await act(async () => {
    sel.value = role;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
  });
}

describe('Admin > Users role change (the real handler) adopts the acting admin\'s tenant for a null-tenant person only', () => {
  it('a null-tenant sign-up assigned a role gets role AND the acting admin\'s own tenant (read from the admin\'s profile, not hardcoded)', async () => {
    await mountAdminUsers();
    await chooseRole('new@x.test', 'gm');
    const p = table.find(r => r.id === 'new-1');
    expect(p.role).toBe('gm');
    expect(p.tenant_id).toBe(ADMIN_TENANT);
    expect(alerts).toEqual([]);
  });
  it('a person who ALREADY has a tenant is not touched -- their tenant is never overwritten with the admin\'s', async () => {
    await mountAdminUsers();
    await chooseRole('gm@x.test', 'om');
    const p = table.find(r => r.id === 'old-1');
    expect(p.role).toBe('om');
    expect(p.tenant_id).toBe('tenant-of-someone-else');
    // the adoption attempt is guarded at the DB (.is('tenant_id', null)) and matched zero rows
    const adopt = calls.filter(c => 'tenant_id' in c.patch);
    expect(adopt.every(c => c.guarded && c.matched === 0)).toBe(true);
  });
  it('the role/stores write lands BEFORE the tenant is set (a failed adoption leaves the person locked out, never tenant-without-role)', async () => {
    await mountAdminUsers();
    await chooseRole('new@x.test', 'gm');
    const order = calls.filter(c => c.id === 'new-1').map(c => Object.keys(c.patch)[0]);
    expect(order).toEqual(['role', 'tenant_id']);
  });
  it('if the tenant write fails the admin is told, and the role change is NOT silently reported as clean', async () => {
    failTenantWrite = true;
    await mountAdminUsers();
    await chooseRole('new@x.test', 'gm');
    expect(table.find(r => r.id === 'new-1').tenant_id).toBeNull();
    expect(alerts.join(' ')).toMatch(/no tenant/i);
    expect(alerts.join(' ')).toMatch(/not writable/);
  });
});

describe('updateProfileAsAdmin / adoptNullTenant (the helper every admin role/stores write goes through)', () => {
  it('stores-only assignment (accessible_locs) adopts too, and carries the same guard', async () => {
    const r = await updateProfileAsAdmin(client, 'new-1', { accessible_locs: ['0003708'] });
    expect(r).toMatchObject({ error: null, tenantError: null, adopted: true });
    expect(table.find(x => x.id === 'new-1')).toMatchObject({ accessible_locs: ['0003708'], tenant_id: ADMIN_TENANT });
  });
  it('an acting admin whose OWN tenant is null adopts nobody (no guessed/hardcoded tenant)', async () => {
    table.find(r => r.id === ADMIN_ID).tenant_id = null;
    const r = await updateProfileAsAdmin(client, 'new-1', { role: 'gm' });
    // never reported as success: the person is still locked out, and the admin is told why
    expect(r.error).toBeNull();
    expect(r.tenantError).toMatch(/no tenant to give/);
    expect(table.find(x => x.id === 'new-1').tenant_id).toBeNull();
    expect((await adoptNullTenant(client, 'new-1')).skipped).toBe('no-admin-tenant');
  });
  it('a failed role update returns the error and never reaches the tenant write', async () => {
    const bad = { ...client, from: (t) => { const b = client.from(t); return new Proxy(b, { get: (o, k) => k === 'update' ? () => ({ eq: () => ({ select: async () => ({ error: { message: 'boom' } }) }) }) : o[k] }); } };
    const r = await updateProfileAsAdmin(bad, 'new-1', { role: 'gm' });
    expect(r.error.message).toBe('boom');
    expect(calls).toEqual([]);
  });
  it('is idempotent: a second call on an already-adopted person changes nothing', async () => {
    await updateProfileAsAdmin(client, 'new-1', { role: 'gm' });
    const again = await updateProfileAsAdmin(client, 'new-1', { role: 'om' });
    expect(again.adopted).toBe(false);
    expect(table.find(x => x.id === 'new-1').tenant_id).toBe(ADMIN_TENANT);
  });
});

describe('every admin write of a person\'s role/stores goes through the helper (no raw profiles update left behind)', () => {
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { if (!['__tests__', 'changelog'].includes(f.name)) walk(p); }
    else if (p.endsWith('.js')) files.push(p);
  } })('src');
  it('no src file updates profiles.role / accessible_locs / position_tag directly except the helper', () => {
    const offenders = [];
    for (const f of files) {
      if (f.endsWith('profile-tenant.js')) continue;
      const s = fs.readFileSync(f, 'utf8');
      const re = /from\('profiles'\)\s*\.update\(([^)]*)\)/g; let m;
      while ((m = re.exec(s))) if (/\brole\b|accessible_locs|position_tag/.test(m[1])) offenders.push(f + ' :: ' + m[1].slice(0, 60));
    }
    expect(offenders).toEqual([]);
  });
  it('the four assign sites name the helper: Users role, Users stores, Bulk Import existing-profile update, Time Off Role & Stores', () => {
    const src = (f) => fs.readFileSync('src/views/' + f, 'utf8');
    expect(src('admin.js')).toMatch(/updateProfileAsAdmin\(supabase, userId, \{ role: newRole \}\)/);
    expect(src('admin.js')).toMatch(/updateProfileAsAdmin\(supabase, userId,\s*\{ accessible_locs/);
    expect(src('bulk-import.js')).toMatch(/updateProfileAsAdmin\(supabase, row\.existing\.id/);
    expect(src('time-off.js')).toMatch(/updateProfileAsAdmin\(supabase, row\.personId/);
  });
  it('the invite path is untouched: pending_invites still goes through stagePendingInvite, no tenant written by the client', () => {
    const s = fs.readFileSync('src/lib/supabase.js', 'utf8');
    const body = s.slice(s.indexOf('export async function stagePendingInvite'), s.indexOf('export async function stagePendingInvite') + 1800);
    expect(body).not.toMatch(/tenant_id/);
  });
});

describe('a profile whose accessible_locs is [\'__none__\'] (uninvited sign-up) means ZERO stores everywhere it is read', () => {
  it('helpers: sentinel is zero stores, never a store', async () => {
    const { isNoStoresScope, realLocs, describeStoreScope, NO_STORES_LOC } = await import('../engine/accessible-locs.js');
    expect(NO_STORES_LOC).toBe('__none__');
    expect(isNoStoresScope(['__none__'])).toBe(true);
    expect(isNoStoresScope(null)).toBe(false);
    expect(isNoStoresScope([])).toBe(false);
    expect(isNoStoresScope(['__none__', '0003708'])).toBe(false);
    expect(realLocs(['__none__'])).toEqual([]);
    expect(realLocs(['__none__', '0003708'])).toEqual(['0003708']);
    expect(realLocs(null)).toBeNull();
    expect(describeStoreScope(['__none__'], { total: 27 })).toMatchObject({ kind: 'none', line: 'No stores assigned yet' });
    expect(describeStoreScope(null, { total: 27 })).toMatchObject({ kind: 'all', line: 'All 27 stores' });
    expect(describeStoreScope(['0003708', '0005183'], { total: 27, nameOf: l => 'S' + l }).line).toBe('2 of 27 stores: S0003708, S0005183');
  });
  it('announcements loc scope: a store-targeted announcement does not match, an every-store one still does', async () => {
    const { filterVisibleAnnouncements } = await import('../lib/announcements.js');
    const base = { active: true, targetRoles: null };
    const rows = [{ id: 'a', ...base, targetLocs: ['0003708'] }, { id: 'b', ...base, targetLocs: null }];
    const out = filterVisibleAnnouncements(rows, { role: 'manager', accessibleLocs: ['__none__'], dismissedIds: new Set(), now: Date.now() });
    expect(out.map(x => x.id)).toEqual(['b']);
  });
  it('Settings and What-You-Can-Do render "No stores assigned yet" -- never "__none__", never "1 of N"', async () => {
    const { RoleExplainerPanel } = await import('../views/role-explainer.js');
    const UserSettingsPanel = (await import('../views/user-settings.js')).default || (await import('../views/user-settings.js')).UserSettingsPanel;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(RoleExplainerPanel, { userRole: 'manager', orgRoles: DEFAULT_ROLES, accessibleLocs: ['__none__'], seesPanel: () => false, heldIds: [], onClose() {} })); });
    expect(container.textContent).toContain('No stores assigned yet');
    expect(container.textContent).not.toContain('__none__');
    expect(container.textContent).not.toMatch(/1 of \d+ stores/);
    await act(async () => { root.render(h(UserSettingsPanel, { settings: {}, onUpdate() {}, onClose() {}, userRole: 'manager', accessibleLocs: ['__none__'] })); });
    expect(container.textContent).toContain('No stores assigned yet');
    expect(container.textContent).not.toContain('__none__');
  });
  it('the single-store dashboard landing never resolves the sentinel as "your store"', () => {
    const s = fs.readFileSync('src/views/eom-dashboard.js', 'utf8');
    expect(s).toMatch(/realLocs\(accessibleLocs\)\.length === 1/);
  });
  it('the splash renders for a null-tenant, zero-store profile with no name/email at all (nothing to load, nothing to crash)', async () => {
    const { AccountSetupPanel, ACCOUNT_SETUP_HEADLINE } = await import('../views/account-setup.js');
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(AccountSetupPanel, { standalone: true })); });
    expect(container.textContent).toContain(ACCOUNT_SETUP_HEADLINE);
  });
});


// ── v6.166 review rework ─────────────────────────────────────────────────────────────────────────────
describe('item 1: success is never claimed while the person is still tenant-less', () => {
  it('a first write that matches NO row is an error (PostgREST reports a zero-row update as success)', async () => {
    const r = await updateProfileAsAdmin(client, 'nobody', { role: 'gm' });
    expect(r.error.message).toMatch(/No profile row was updated/);
  });
  it('an adoption RLS silently filters (no error, zero rows) is caught by the re-read and surfaced as tenantError', async () => {
    silentTenantBlock = true;
    const r = await updateProfileAsAdmin(client, 'new-1', { role: 'gm' });
    expect(r.error).toBeNull();
    expect(r.tenantError).toMatch(/still empty/);
    expect(table.find(x => x.id === 'new-1').role).toBe('gm');          // role landed...
    expect(table.find(x => x.id === 'new-1').tenant_id).toBeNull();     // ...and the person is NOT reported as set up
  });
  it('through the real Admin > Users handler the admin is told (alert) when the tenant silently did not land', async () => {
    silentTenantBlock = true;
    await mountAdminUsers();
    await chooseRole('new@x.test', 'gm');
    expect(alerts.join(' ')).toMatch(/no tenant/i);
  });
});

describe('item 2: the sign-up role fails CLOSED when org_config is unreadable (tenant-less)', () => {
  const sees = (roles, id) => canSeePanel(PANEL_BY_ID[id], { roleId: 'manager', roles });
  it('DEFAULT_ROLES (the fallback a tenant-less sign-up runs on) show a manager ONLY the splash -- no Time Off, no legacy template', () => {
    const visible = PANELS.filter(p => canSeePanel(p, { roleId: 'manager', roles: DEFAULT_ROLES })).map(p => p.id);
    expect(visible).toEqual(['account-setup']);
    expect(isRestrictedToAccountSetupOnly(p => canSeePanel(p, { roleId: 'manager', roles: DEFAULT_ROLES }))).toBe(true);
  });
  it('a persisted manager with NO enabledBundles (saved before the bundle model) is normalized to the splash on load', () => {
    const legacy = DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
    expect(PANELS.filter(p => canSeePanel(p, { roleId: 'manager', roles: legacy })).length).toBeGreaterThan(50);   // the leak the reviewer measured
    const n = normalizeOrgRoles(legacy);
    expect(n.find(r => r.id === 'manager').enabledBundles).toEqual(['B24']);
    expect(PANELS.filter(p => canSeePanel(p, { roleId: 'manager', roles: n })).map(p => p.id)).toEqual(['account-setup']);
  });
  it('a persisted manager still on the superseded "Time Off + Help" bundles (B3, B16 in either order) is brought to B24', () => {
    for (const had of [['B3', 'B16'], ['B16', 'B3']]) {
      const roles = DEFAULT_ROLES.map(r => r.id === 'manager' ? { ...r, enabledBundles: had } : r);
      expect(normalizeOrgRoles(roles).find(r => r.id === 'manager').enabledBundles).toEqual(['B24']);
    }
  });
  it('a manager an admin DELIBERATELY gave other bundles is left alone, and other roles are untouched', () => {
    const roles = DEFAULT_ROLES.map(r => r.id === 'manager' ? { ...r, enabledBundles: ['B3', 'B16', 'B1'] } : r);
    expect(normalizeOrgRoles(roles).find(r => r.id === 'manager').enabledBundles).toEqual(['B3', 'B16', 'B1']);
    expect(normalizeOrgRoles(DEFAULT_ROLES).find(r => r.id === 'gm')).not.toHaveProperty('enabledBundles');
  });
  it('getOrgRoles() normalizes a cached list the same way', () => {
    const legacy = DEFAULT_ROLES.map(({ enabledBundles, ...r }) => r);
    localStorage.setItem('mf_org_roles', JSON.stringify(legacy));
    try { expect(getOrgRoles().find(r => r.id === 'manager').enabledBundles).toEqual(['B24']); }
    finally { localStorage.removeItem('mf_org_roles'); }
  });
  it('an unreadable identity fails closed on a real host: no row, an ERROR or a throw all become the sign-up role; localhost keeps the dev default', () => {
    expect(roleAfterProfileRead({ data: { role: 'gm' }, error: null, current: 'admin' })).toBe('gm');
    expect(roleAfterProfileRead({ data: null, error: null, current: 'admin' })).toBe('manager');
    expect(roleAfterProfileRead({ data: null, error: { message: '522' }, current: 'admin' })).toBe('manager');
    expect(roleAfterProfileRead({ data: null, error: true, current: 'admin', localhost: false })).toBe('manager');
    expect(roleAfterProfileRead({ data: null, error: { message: '522' }, current: 'admin', localhost: true })).toBe('admin');   // AuthGate dev bypass
  });
  it('App.js wires all three failure paths (errored read, thrown read, thrown getUser) to it, and a thrown read never demotes a role already resolved', () => {
    const app = fs.readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/if \(!data\?\.role\) setUserRole\(roleAfterProfileRead\(\{ data, error: profErr, current: 'admin', localhost: _isLocalhost \}\)\)/);
    expect(app).toMatch(/\.catch\(\(\) => \{ if \(!_roleResolved\) setUserRole\(roleAfterProfileRead/);
    expect(app).toMatch(/\}\)\.catch\(\(\) => \{ setUserRole\(roleAfterProfileRead\(\{ data: null, error: true, current: 'admin', localhost: _isLocalhost \}\)\); setIdentityResolved\(true\); \}\);/);
  });
  it('null / [] / non-array enabledBundles on a persisted manager are "missing" too (they grant nothing and would leave the normal shell up)', () => {
    for (const bad of [null, [], 'B24', undefined]) {
      const roles = DEFAULT_ROLES.map(r => r.id === 'manager' ? { ...r, enabledBundles: bad } : r);
      expect(normalizeOrgRoles(roles).find(r => r.id === 'manager').enabledBundles, String(bad)).toEqual(['B24']);
    }
  });
});

describe('item 3: every other assignment path adopts the tenant too', () => {
  it('a person-scoped panel override (single and batch -- the Time Off only lockdown) adopts the tenant; a role-scoped one does not', async () => {
    const rows = buildTimeOffOnlyOverrideRows('new-1', { note: 't' });
    const res = await savePanelAccessOverridesBatch(client, rows);
    expect(res.tenantError).toBeNull();
    expect(table.find(x => x.id === 'new-1').tenant_id).toBe(ADMIN_TENANT);
    table.find(x => x.id === 'new-1').tenant_id = null; calls.length = 0;
    await savePanelAccessOverride(client, { scope_type: 'role', scope_id: 'gm', panel_id: 'x', mode: 'allow' });
    expect(calls).toEqual([]);                                           // role scope: nobody to adopt
    await savePanelAccessOverride(client, { scope_type: 'user', scope_id: 'new-1', panel_id: 'x', mode: 'allow' });
    expect(table.find(x => x.id === 'new-1').tenant_id).toBe(ADMIN_TENANT);
  });
  it('a batch for a person who already has a tenant leaves it alone', async () => {
    await savePanelAccessOverridesBatch(client, buildTimeOffOnlyOverrideRows('old-1', { note: 't' }));
    expect(table.find(x => x.id === 'old-1').tenant_id).toBe('tenant-of-someone-else');
  });
  it('a batch whose adoption is blocked reports tenantError (never silent success)', async () => {
    silentTenantBlock = true;
    const res = await savePanelAccessOverridesBatch(client, buildTimeOffOnlyOverrideRows('new-1', { note: 't' }));
    expect(res.error).toBeNull();
    expect(res.tenantError).toMatch(/still empty/);
  });
  it('grantTimeOffAdmin adopts the tenant too (pinned at the source: it shares the module-private client, so it is not injectable)', () => {
    const src = fs.readFileSync('src/lib/supabase.js', 'utf8');
    const body = src.slice(src.indexOf('export async function grantTimeOffAdmin'), src.indexOf('export async function revokeTimeOffAdmin'));
    expect(body).toMatch(/adoptNullTenant\(supabase, personId\)/);
    expect(body).toMatch(/tenantError/);
  });
  it('an invite for an email that ALREADY has a profile (sendRosterInvite, the real handler) applies role/stores/tenant to that profile and stages NOTHING', async () => {
    const res = await sendRosterInvite({ name: 'New Signup', loc: '0003708', personKey: 'k1', preferredEmail: 'new@x.test' },
      null, { role: 'gm', accessibleLocs: ['0003708'], positionTag: 'GM', timeOffOnly: false, grantAdmin: false });
    expect(res.ok).toBe(true);
    expect(touched.some(t => t.startsWith('pending_invites'))).toBe(false);
    expect(table.find(x => x.id === 'new-1')).toMatchObject({ role: 'gm', accessible_locs: ['0003708'], position_tag: 'GM', tenant_id: ADMIN_TENANT });
    expect(res.msg).toMatch(/already has an account/);
    expect(res.msg).not.toMatch(/locked in/);
  });
  it('...and an email with NO profile still goes down the staging path (the invite IS consumed on account creation)', async () => {
    const res = await sendRosterInvite({ name: 'Brand New', loc: '0003708', personKey: 'k2', preferredEmail: 'brand-new@x.test' },
      null, { role: 'gm', accessibleLocs: ['0003708'], timeOffOnly: false });
    expect(res.msg).toMatch(/stage role\/store|locked in/);
  });
  it('a failed apply on an existing profile does not send the link and says nothing changed', async () => {
    table.find(x => x.id === 'new-1').id = 'unwritable';     // read finds the email, write matches no row
    const realFrom = client.from.bind(client);
    client.from = (t) => { const b = realFrom(t); return t === 'profiles' ? new Proxy(b, { get: (o, k) => k === 'update' ? () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) : o[k] }) : b; };
    const res = await sendRosterInvite({ name: 'X', loc: '0003708', personKey: 'k3', preferredEmail: 'new@x.test' }, null, { role: 'gm', accessibleLocs: ['0003708'], timeOffOnly: false });
    expect(res.ok).toBe(false);
    expect(res.msg).toMatch(/nothing was changed/);
  });
  it('the other three invite surfaces (Admin invite wizard, Time Off Add User Manually, Bulk Import non-profile rows) ask first', () => {
    const src = (f) => fs.readFileSync('src/views/' + f, 'utf8');
    for (const f of ['admin.js', 'time-off.js', 'bulk-import.js']) expect(src(f)).toMatch(/applyInviteToExistingProfile\(supabase,/);
    const wiz = src('admin.js'); expect(wiz.indexOf('applyInviteToExistingProfile(supabase, emailTrim')).toBeLessThan(wiz.indexOf('await stagePendingInvite({\n      email: emailTrim'));
    const bulk = src('bulk-import.js'); expect(bulk.indexOf('applyInviteToExistingProfile(supabase, row.email')).toBeLessThan(bulk.indexOf('const res = await stagePendingInvite({'));
  });
});

describe('item 4: the zero-store sentinel never shows raw and is never written back next to real stores or widened to ALL', () => {
  it('locsToPersist: real stores only; an empty save for a zero-store person stays zero-store; empty otherwise = null (all)', () => {
    expect(locsToPersist(['__none__', '3708'], ['__none__'])).toEqual(['3708']);
    expect(locsToPersist([], ['__none__'])).toEqual(['__none__']);
    expect(locsToPersist([], null)).toBeNull();
    expect(locsToPersist([], ['3708'])).toBeNull();
    expect(singleRealLoc(['__none__'])).toBeNull();
    expect(singleRealLoc(['3708'])).toBe('3708');
  });
  it('Admin > Users shows "0 stores", not "__none__"/"1 store", and an empty Save through the real modal KEEPS the person at zero stores', async () => {
    await mountAdminUsers();
    expect(container.textContent).toContain('0 stores');
    expect(container.textContent).not.toContain('__none__');
    const trigger = [...container.querySelectorAll('span')].find(sp => sp.textContent.includes('0 stores — none assigned yet'));
    await act(async () => { trigger.parentElement.click(); await new Promise(r => setTimeout(r, 20)); });
    expect(document.body.textContent).toContain('0 stores selected');
    expect(document.body.textContent).not.toContain('__none__');
    const save = [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Save');
    await act(async () => { save.click(); await new Promise(r => setTimeout(r, 30)); });
    expect(table.find(x => x.id === 'new-1').accessible_locs).toEqual(['__none__']);
  });
  it('LocationsEditorModal: the sentinel seeds NO checkbox, and Save hands back only what was ticked', async () => {
    let saved;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(LocationsEditorModal, { user: { name: 'Z', accessible_locs: ['__none__'] }, saving: false, onClose() {}, onSave: (l) => { saved = l; } })); });
    expect(document.body.querySelectorAll('input[type=checkbox]:checked').length).toBe(0);
    const box = document.body.querySelector('input[type=checkbox]');
    await act(async () => { box.click(); });
    await act(async () => { [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(saved.length).toBe(1);
    expect(saved).not.toContain('__none__');
  });
  it('Time Off "Role & Stores": a role-only save of a zero-store person does NOT write [] / null / a sentinel-with-stores; a real role needs an explicit confirm', async () => {
    const mountModal = async () => {
      container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
      await act(async () => { root.render(h(RoleStoresEditModal, { row: { personId: 'new-1', name: 'New Signup', role: 'manager' }, profiles: table, onChanged() {}, onClose() {} })); });
    };
    const clickSave = async () => { await act(async () => { [...document.body.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); await new Promise(r => setTimeout(r, 30)); }); };
    // manager stays manager: no warning needed, sentinel preserved (never widened to null = ALL stores)
    await mountModal(); await clickSave();
    expect(table.find(x => x.id === 'new-1').accessible_locs).toEqual(['__none__']);
    act(() => root.unmount()); container.remove();
    // real role, no stores picked: declined confirm = nothing written; accepted = sentinel kept, never null
    const sel = () => document.body.querySelector('select');
    await mountModal();
    await act(async () => { sel().value = 'gm'; sel().dispatchEvent(new Event('change', { bubbles: true })); });
    window.confirm = () => true;
    const conf = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await clickSave();
    expect(conf).toHaveBeenCalled(); expect(String(conf.mock.calls[0][0])).toMatch(/NO stores/);
    expect(table.find(x => x.id === 'new-1').role).toBe('manager');
    conf.mockReturnValue(true);
    await clickSave();
    expect(table.find(x => x.id === 'new-1')).toMatchObject({ role: 'gm', accessible_locs: ['__none__'] });
    conf.mockRestore();
  });
  it('bulk-onboarding and duplicate detection read the sentinel as zero stores', async () => {
    const { diffAgainstExisting } = await import('../engine/bulk-onboarding.js');
    const d = diffAgainstExisting({ role: 'gm', accessibleLocs: ['3708'] }, { role: 'manager', accessibleLocs: ['__none__'] }, { storeNames: {} });
    const scope = d.find(x => x.field === 'accessibleLocs');
    expect(scope.from).toBe('No stores assigned yet');
    expect(scope.from).not.toMatch(/__none__/);
    const { findDuplicateProfiles } = await import('../engine/profile-dedup.js');
    const a = { id: 'a', name: 'Pat Lee', email: 'p1@x.test', role: 'manager', accessible_locs: ['__none__'] };
    const b = { id: 'b', name: 'Pat Lee', email: 'p2@x.test', role: 'manager', accessible_locs: ['__none__'] };
    const pairs = findDuplicateProfiles({ profiles: [a, b], candidates: [] });
    expect(pairs[0].corroboration.sameStore).toBe(false);   // two unassigned sign-ups do not "share" a store
    const real = findDuplicateProfiles({ profiles: [{ ...a, accessible_locs: ['3708'] }, { ...b, accessible_locs: ['3708'] }], candidates: [] });
    expect(real[0].corroboration.sameStore).toBe(true);
  });
  it('the person card names the zero-store state, never the sentinel (scope label source)', () => {
    const s = fs.readFileSync('src/views/admin.js', 'utf8');
    expect(s).toMatch(/isNoStoresScope\(locs\)\) scopeLabel = 'No stores assigned yet/);
    expect(s).toMatch(/realLocs\(locs\)\.map\(l => STORE_NAMES\[l\] \|\| l\)/);
  });
});

describe('items 5 + 6: the splash decision is one exported pure function; "View as Manager" never gets a no-exit splash', () => {
  const managerSees = (p) => canSeePanel(p, { roleId: 'manager', roles: DEFAULT_ROLES });
  it('a real manager gets the splash', () => expect(shouldRenderAccountSetupSplash({ sees: managerSees, viewAsActive: false })).toBe(true));
  it('an admin previewing "View as Manager" does NOT (the splash has no top bar, hence no exit); the normal shell renders', () => {
    expect(shouldRenderAccountSetupSplash({ sees: managerSees, viewAsActive: true })).toBe(false);
  });
  it('no panels, a non-manager, junk input: never a splash', () => {
    expect(shouldRenderAccountSetupSplash({ sees: () => false })).toBe(false);
    expect(shouldRenderAccountSetupSplash({ sees: (p) => canSeePanel(p, { roleId: 'gm', roles: buildBundleMigration(DEFAULT_ROLES) }) })).toBe(false);
    expect(shouldRenderAccountSetupSplash()).toBe(false);
  });
  it('App.js calls the exported function with the real viewAs flag (not a re-implemented condition)', () => {
    const app = fs.readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/shouldRenderAccountSetupSplash\(\{ sees: seesPanel, viewAsActive: !!\(canViewAsRole && viewAsRole\)/);
    expect(app).toMatch(/roleAfterProfileRead\(\{ data, error: profErr/);
  });
});


// ── v6.166 second review rework ──────────────────────────────────────────────────────────────────────
describe('splash backstop: the sign-up role that sees NOTHING (or only the splash) still gets the splash, never the dashboard', () => {
  const sees = (roles, extra = {}) => (p) => canSeePanel(p, { roleId: 'manager', roles, ...extra });
  const withBundles = (b) => DEFAULT_ROLES.map(r => r.id === 'manager' ? { ...r, enabledBundles: b } : r);
  it('blank / null / hand-edited bundles on the manager role: sees no panel, yet the splash decision is true for role manager', () => {
    for (const b of [[], null]) {
      const f = sees(withBundles(b));
      expect(PANELS.filter(f).length).toBe(0);
      expect(isRestrictedToAccountSetupOnly(f)).toBe(false);                       // the old predicate alone would have let the shell render
      expect(shouldRenderAccountSetupSplash({ sees: f, roleId: 'manager' })).toBe(true);
    }
  });
  it('a DENY override or a hold on account-setup itself still gets the splash', () => {
    const deny = [{ scope_type: 'user', scope_id: 'u1', panel_id: 'account-setup', mode: 'deny' }];
    expect(shouldRenderAccountSetupSplash({ sees: sees(DEFAULT_ROLES, { userId: 'u1', overrides: deny }), roleId: 'manager' })).toBe(true);
    expect(shouldRenderAccountSetupSplash({ sees: sees(DEFAULT_ROLES, { globalList: ['account-setup'] }), roleId: 'manager' })).toBe(true);
  });
  it('...but not for any other role that sees nothing, not while previewing, and not for a manager who sees a real panel', () => {
    expect(shouldRenderAccountSetupSplash({ sees: () => false, roleId: 'gm' })).toBe(false);
    expect(shouldRenderAccountSetupSplash({ sees: () => false, roleId: 'manager', viewAsActive: true })).toBe(false);
    const ts = sees(DEFAULT_ROLES, { userId: 'u1', overrides: [{ scope_type: 'user', scope_id: 'u1', panel_id: 'time-off', mode: 'allow' }] });
    expect(shouldRenderAccountSetupSplash({ sees: ts, roleId: 'manager' })).toBe(false);            // a per-person Time Off ALLOW keeps the Time Off shell
  });
  it('App.js hands the real effective role to it', () => {
    expect(fs.readFileSync('src/app/App.js', 'utf8')).toMatch(/viewAsActive: !!\(canViewAsRole && viewAsRole\), roleId: effectiveRole/);
  });
});

describe('?quickupload=1 cannot be used to reach the upload screen before the identity gate / splash / Time-Off-only shell', () => {
  it('the quickUploadMode early return sits AFTER all three (and nothing returns QuickUploadView earlier)', () => {
    const app = fs.readFileSync('src/app/App.js', 'utf8');
    const q = app.indexOf('if (quickUploadMode) {');
    for (const marker of ['if (!identityResolved) {', 'if (timeOffOnlyRestricted) {', 'if (accountSetupOnly) {']) expect(app.indexOf(marker), marker).toBeLessThan(q);
    expect(app.split('h(QuickUploadView').length - 1).toBe(1);
  });
});

describe('Time Off roster: the zero-store marker is not a store ("NaN")', () => {
  it('a profile with accessible_locs [\'__none__\'] gets loc null; a single real store still resolves', () => {
    const rows = buildEligibleRoster({ profiles: [
      { id: 'p1', name: 'No Stores', email: 'a@x.test', role: 'manager', accessible_locs: ['__none__'] },
      { id: 'p2', name: 'One Store', email: 'b@x.test', role: 'gm', accessible_locs: ['0003708'] },
    ] });
    const byId = Object.fromEntries(rows.map(r => [r.personId, r]));
    expect(byId.p1.loc).toBeNull();
    expect(byId.p2.loc).toBe('3708');
    expect(JSON.stringify(rows)).not.toMatch(/NaN|__none__/);
  });
});

describe('Time Off admin toggles surface what grantTimeOffAdmin reports (they used to drop it)', () => {
  const roster = [{ key: 'r1', personId: 'hugh-id', name: 'Hugh Bonner', role: null, loc: null, personKey: 'pk1' }];
  const clickMakeAdmin = async () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(AdminUsersTab, { roster, balances: [], admins: [], onChanged() {}, me: { id: ADMIN_ID, role: 'admin' }, profiles: table })); });
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Make admin');
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); await new Promise(r => setTimeout(r, 20)); });
  };
  it('a grant that fails is shown; a grant that landed but left the person tenant-less is shown; a clean grant is silent', async () => {
    grantMock.mockResolvedValueOnce({ error: 'nope', tenantError: null });
    await clickMakeAdmin();
    expect(alerts.join(' ')).toMatch(/Time Off admin change failed: nope/);
    act(() => root.unmount()); container.remove(); alerts.length = 0;
    grantMock.mockResolvedValueOnce({ error: null, tenantError: 'still empty' });
    await clickMakeAdmin();
    expect(alerts.join(' ')).toMatch(/no tenant.*still empty/);
    act(() => root.unmount()); container.remove(); alerts.length = 0;
    grantMock.mockResolvedValueOnce({ error: null, tenantError: null });
    await clickMakeAdmin();
    expect(alerts).toEqual([]);
  });
});

describe('an invite for an EXISTING, already-assigned person never silently overwrites them', () => {
  const GM = { id: 'gm-1', role: 'gm', tenant_id: ADMIN_TENANT, email: 'gm1@x.test', accessible_locs: ['0003708'] };
  beforeEach(() => { table.push({ ...GM }); });
  it('re-adding an existing GM with the wizard\'s default role asks first; declined = nothing changes; accepted = applied', async () => {
    const ask = vi.fn().mockReturnValue(false);
    const r1 = await applyInviteToExistingProfile(client, 'gm1@x.test', { role: 'manager', accessibleLocs: null, confirmOverwrite: ask });
    expect(ask).toHaveBeenCalled(); expect(ask.mock.calls[0][0]).toMatch(/already has an account \(role: gm\)/);
    expect(r1.declined).toBe(true); expect(r1.error.message).toMatch(/Cancelled/);
    expect(table.find(x => x.id === 'gm-1')).toMatchObject({ role: 'gm', accessible_locs: ['0003708'] });
    ask.mockReturnValue(true);
    const r2 = await applyInviteToExistingProfile(client, 'gm1@x.test', { role: 'do', accessibleLocs: null, confirmOverwrite: ask });
    expect(r2.error).toBeNull();
    expect(table.find(x => x.id === 'gm-1').role).toBe('do');
  });
  it('an unchanged role+stores needs no confirm; a sign-up (manager) is applied without one', async () => {
    const ask = vi.fn().mockReturnValue(false);
    expect((await applyInviteToExistingProfile(client, 'gm1@x.test', { role: 'gm', accessibleLocs: ['0003708'], confirmOverwrite: ask })).error).toBeNull();
    expect((await applyInviteToExistingProfile(client, 'new@x.test', { role: 'gm', accessibleLocs: ['0003708'], confirmOverwrite: ask })).error).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
  it('an admin can never change their OWN role this way (re-adding yourself would demote you)', async () => {
    const ask = vi.fn().mockReturnValue(true);
    const r = await applyInviteToExistingProfile(client, 'admin@x.test', { role: 'manager', accessibleLocs: null, confirmOverwrite: ask });
    expect(r.error.message).toMatch(/own role/);
    expect(ask).not.toHaveBeenCalled();
    expect(table.find(x => x.id === ADMIN_ID).role).toBe('admin');
  });
  it('a non-admin acting login (cannot read a tenant-less profile) is told the staged invite may be dead -- never "locked in"', async () => {
    table.find(x => x.id === ADMIN_ID).role = 'owner';
    const r = await applyInviteToExistingProfile(client, 'nobody-visible@x.test', { role: 'gm' });
    expect(r.existing).toBe(false);
    expect(r.limitedViewNote).toMatch(/full admin/);
    table.find(x => x.id === ADMIN_ID).role = 'admin';
    expect((await applyInviteToExistingProfile(client, 'nobody-visible@x.test', { role: 'gm' })).limitedViewNote).toBeNull();
  });
});

describe('Admin > Users role dropdown: promoting a zero-store sign-up asks first (same as Time Off Role & Stores)', () => {
  it('declined = nothing written; accepted = role changes and the zero-store marker is kept; promoting a store-holder or re-picking manager never asks', async () => {
    window.confirm = vi.fn().mockReturnValue(false);
    await mountAdminUsers();
    await chooseRole('new@x.test', 'gm');
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(String(window.confirm.mock.calls[0][0])).toMatch(/NO stores/);
    expect(table.find(r => r.id === 'new-1')).toMatchObject({ role: 'manager', tenant_id: null });
    expect(calls).toEqual([]);                                             // nothing was written at all
    window.confirm.mockReturnValue(true);
    await chooseRole('new@x.test', 'gm');
    expect(table.find(r => r.id === 'new-1')).toMatchObject({ role: 'gm', accessible_locs: ['__none__'], tenant_id: ADMIN_TENANT });
    window.confirm.mockClear();
    await chooseRole('gm@x.test', 'om');                                   // has a real store: no prompt
    expect(window.confirm).not.toHaveBeenCalled();
  });
});

describe('the staged-invite surfaces never claim "locked in" for a login that cannot see tenant-less profiles', () => {
  it('Admin wizard, Add User Manually and sendRosterInvite all prefer limitedViewNote over the "locked in" text', () => {
    expect(fs.readFileSync('src/views/admin.js', 'utf8')).toMatch(/existing\.limitedViewNote \|\| 'Role, store and position tag are locked in/);
    const t = fs.readFileSync('src/views/time-off.js', 'utf8');
    expect(t).toMatch(/existing\.limitedViewNote \|\| 'Role\/store locked in\.'/);
    // 2026-12-20: Add User Manually and stageRosterInvite stage only; both append limitedViewNote to the "is staged" text.
    expect(t).toMatch(/is staged\. Send the invite from Users when you're ready\.` \+ \(existing\.limitedViewNote \? ' ' \+ existing\.limitedViewNote : ''\)/);
    expect(t).not.toMatch(/'Role, store and position tag are locked in/);
  });
});

describe('the registry icon is the existing no-emoji convention', () => {
  it('account-setup uses icon \'\' (like the hub tabs), and the splash shell does too', () => {
    expect(PANEL_BY_ID['account-setup'].icon).toBe('');
    expect(fs.readFileSync('src/views/account-setup.js', 'utf8')).toMatch(/title: 'Account Setup', icon: ''/);
  });
});
