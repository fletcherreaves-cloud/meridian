// @vitest-environment happy-dom
// @ts-nocheck
// Security finding (v6.162): an uninvited sign-up is to land with profiles.tenant_id NULL so every tenant policy fails
// closed; the tenant is set only when an admin assigns the person a role/stores. This file drives the REAL Admin > Users
// handler (AdminPanel -> UsersTab.updateRole) against an in-memory profiles table that honours .eq/.is/.select the way
// PostgREST does, so "does not touch a person who already has a tenant" is measured, not assumed. It also covers the
// ['__none__'] zero-store profile through the real Settings/Role-Explainer renderers.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ADMIN_ID = 'admin-1', ADMIN_TENANT = 'tenant-of-the-acting-admin';
let table, calls, failTenantWrite;
const rowsMatching = (q) => table.filter(r =>
  q.eq.every(([c, v]) => r[c] === v) && q.isNull.every(c => r[c] == null));

function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } } }), getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({}) },
    rpc: async () => ({ data: null, error: null }),
    from(tbl) {
      const q = { tbl, op: 'select', patch: null, eq: [], isNull: [], wantRows: false, single: false };
      const run = async () => {
        if (tbl !== 'profiles') return { data: q.single ? null : [], error: null };
        if (q.op === 'update') {
          const hit = rowsMatching(q);
          calls.push({ patch: { ...q.patch }, id: (q.eq.find(([c]) => c === 'id') || [])[1], guarded: q.isNull.includes('tenant_id'), matched: hit.length });
          if ('tenant_id' in q.patch && failTenantWrite) return { data: null, error: { message: 'rls: tenant_id not writable' } };
          hit.forEach(r => Object.assign(r, q.patch));
          return { data: q.wantRows ? hit.map(r => ({ id: r.id })) : null, error: null };
        }
        const hit = rowsMatching(q).map(r => ({ ...r }));
        return { data: q.single ? (hit[0] || null) : hit, error: null };
      };
      const api = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => run().then(res, rej);
        if (k === 'update') return (p) => { q.op = 'update'; q.patch = p; return api; };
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
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  get supabase() { return client; },
  logAppAccess: async () => ({ error: null }),
}));
const { AdminPanel } = await import('../views/admin.js');
const { updateProfileAsAdmin, adoptNullTenant } = await import('../lib/profile-tenant.js');
const { DEFAULT_ROLES } = await import('../engine/permissions.js');
const h = React.createElement;

let root, container, alerts;
beforeEach(() => {
  failTenantWrite = false; calls = []; alerts = [];
  table = [
    { id: ADMIN_ID, role: 'admin', tenant_id: ADMIN_TENANT, email: 'admin@x.test', name: 'Admin', created_at: '2026-01-01' },
    { id: 'new-1', role: 'manager', tenant_id: null, accessible_locs: ['__none__'], email: 'new@x.test', name: 'New Signup', created_at: '2026-12-15' },
    { id: 'old-1', role: 'gm', tenant_id: 'tenant-of-someone-else', accessible_locs: ['0003708'], email: 'gm@x.test', name: 'Existing Gm', created_at: '2026-06-01' },
  ];
  client = makeClient();
  window.alert = (m) => alerts.push(m);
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
    expect(r).toMatchObject({ error: null, adopted: false });
    expect(table.find(x => x.id === 'new-1').tenant_id).toBeNull();
    expect((await adoptNullTenant(client, 'new-1')).skipped).toBe('no-admin-tenant');
  });
  it('a failed role update returns the error and never reaches the tenant write', async () => {
    const bad = { ...client, from: (t) => { const b = client.from(t); return new Proxy(b, { get: (o, k) => k === 'update' ? () => ({ eq: async () => ({ error: { message: 'boom' } }) }) : o[k] }); } };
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
