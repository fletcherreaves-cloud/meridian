// @vitest-environment happy-dom
// @ts-nocheck
// RLS hardening D, the CODE that must be safe BEFORE and AFTER the DB change (owner ask 2026-12-16):
//   (b) `authenticated` loses table-level SELECT on public.profiles and keeps column SELECT on everything EXCEPT
//       timeoff_pin_hash / timeoff_pin_fail_count / timeoff_pin_locked_until -> a browser select('*') (or any select naming
//       one of them) fails with 42501, for admin/owner too.
//   (c) an uninvited sign-up gets role NULL (not 'manager'). It must land on the Account Setup splash exactly like 'manager'
//       does today, and an admin must be able to see and assign it.
// This drives the REAL Admin > Users tab (AdminPanel -> UsersTab) against an in-memory profiles table that ENFORCES (b): any
// select of '*' / no columns / a PIN column returns the 42501 error PostgREST would. Reverting the explicit column list in
// admin.js makes the Users tab fail to load here, so the test tells "fixed" from "fixed but never wired in".
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PIN_COLS = ['timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until'];
const ADMIN_ID = 'admin-1', ADMIN_TENANT = 'tenant-of-the-acting-admin';
let table, selects, alerts;

const deniedByColumnPrivilege = (cols) => {
  const c = (cols == null || cols === '') ? '*' : String(cols);
  return c.includes('*') || PIN_COLS.some(p => c.includes(p));
};

function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } } }), getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({}), signInWithOtp: async () => ({ error: null }) },
    rpc: async () => ({ data: null, error: null }),
    from(tbl) {
      const q = { op: 'select', patch: null, eq: [], isNull: [], cols: undefined, single: false, wantRows: false };
      const run = async () => {
        if (tbl !== 'profiles') return { data: q.single ? null : [], error: null };
        if (q.op === 'update') {
          const hit = table.filter(r => q.eq.every(([c, v]) => r[c] === v) && q.isNull.every(c => r[c] == null));
          hit.forEach(r => Object.assign(r, q.patch));
          return { data: q.wantRows ? hit.map(r => ({ id: r.id })) : null, error: null };
        }
        selects.push(q.cols);
        if (deniedByColumnPrivilege(q.cols)) return { data: null, error: { code: '42501', message: 'permission denied for table profiles' } };
        const hit = table.filter(r => q.eq.every(([c, v]) => r[c] === v)).map(r => {
          const out = {}; for (const k of String(q.cols).split(',').map(s => s.trim())) out[k] = r[k]; return out;
        });
        return { data: q.single ? (hit[0] || null) : hit, error: null };
      };
      const api = new Proxy({}, { get(_, k) {
        if (k === 'then') return (res, rej) => run().then(res, rej);
        if (k === 'update') return (p) => { q.op = 'update'; q.patch = p; return api; };
        if (k === 'select') return (cols) => { if (q.op === 'update') q.wantRows = true; q.cols = cols; return api; };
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
const { ADMIN_USER_PROFILE_COLUMNS, PROFILE_PIN_COLUMNS } = await import('../lib/profile-columns.js');
const { DEFAULT_ROLES, hasPermission, canSeePanel, canManageRole, buildBundleMigration, normalizeOrgRoles } = await import('../engine/permissions.js');
const { PANELS, roleAfterProfileRead, shouldRenderAccountSetupSplash, isRestrictedToTimeOffOnly, UNASSIGNED_SIGNUP_ROLE } = await import('../app/panel-registry.js');
const { buildEligibleRoster, previewApprovalChain, APPROVER_NOT_VISIBLE_NAME } = await import('../engine/time-off.js');
const { applyInviteToExistingProfile } = await import('../lib/profile-tenant.js');
const { resolveSessionSecurityGate } = await import('../components/AuthGate.js');
const h = React.createElement;

let root, container;
beforeEach(() => {
  selects = []; alerts = [];
  table = [
    { id: ADMIN_ID, role: 'admin', tenant_id: ADMIN_TENANT, email: 'admin@x.test', name: 'Admin', created_at: '2026-01-01', accessible_locs: null },
    { id: 'null-1', role: null, tenant_id: null, accessible_locs: ['__none__'], email: 'fresh@x.test', name: 'Fresh Signup', created_at: '2026-12-16' },
    { id: 'mgr-1', role: 'manager', tenant_id: 't', accessible_locs: ['__none__'], email: 'oldmgr@x.test', name: 'Old Manager', created_at: '2026-12-10' },
    { id: 'gm-1', role: 'gm', tenant_id: 't', accessible_locs: ['0003708'], email: 'gm@x.test', name: 'Existing Gm', created_at: '2026-06-01' },
  ];
  client = makeClient();
  window.alert = (m) => alerts.push(m);
  window.confirm = () => true;
});
afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); });

async function mountUsers() {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(AdminPanel, { onClose() {}, orgRoles: DEFAULT_ROLES, userRole: 'admin', isDeveloper: false })); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
}
const roleSelectFor = (email) => {
  const sels = [...container.querySelectorAll('select')].filter(s => [...s.options].some(o => o.value === 'manager'));
  return sels.find(s => (s.closest('[style*="grid"]')?.textContent || '').includes(email.split('@')[0]));
};
async function choose(sel, value) {
  await act(async () => { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 20)); });
}

describe('(b) no browser read of profiles can touch a PIN column or use select(*)', () => {
  it('the explicit Users-tab column list names no PIN column and no star', () => {
    expect(PROFILE_PIN_COLUMNS).toEqual(PIN_COLS);
    expect(ADMIN_USER_PROFILE_COLUMNS).not.toContain('*');
    for (const p of PIN_COLS) expect(ADMIN_USER_PROFILE_COLUMNS).not.toContain(p);
  });

  it('the REAL Admin > Users tab loads under column-level privileges (it would show "Could not load users" with select(*))', async () => {
    await mountUsers();
    expect(selects.length).toBeGreaterThan(0);
    for (const cols of selects) expect(deniedByColumnPrivilege(cols), String(cols)).toBe(false);
    expect(container.textContent).not.toMatch(/Could not load users/);
    expect(container.textContent).toContain('Fresh Signup');
    expect(container.textContent).toContain('Existing Gm');
  });

  it('and the privilege simulation itself bites: a select(*) / PIN-naming read is refused with 42501', async () => {
    for (const cols of [undefined, '*', 'id, timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until,id']) {
      const r = await client.from('profiles').select(cols);
      expect(r.error?.code, String(cols)).toBe('42501');
    }
    expect((await client.from('profiles').select('id, role')).error).toBeNull();
  });

  // Static ratchet over every browser source file: any `.from('profiles')` chain that selects '*', selects nothing explicit,
  // or names a PIN column fails the suite. (Service-role edge functions / scripts are unaffected and are not scanned.)
  it('no src file reads profiles with select(*), a bare select(), or a PIN column', () => {
    const files = [];
    (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (!['__tests__', 'changelog'].includes(f.name)) walk(p); }
      else if (p.endsWith('.js')) files.push(p);
    } })('src');
    const offenders = [];
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8');
      const re = /from\((['"`])profiles\1\)\s*(?:\.\w+\([^)]*\)\s*)*?\.select\(([^)]*)\)/g; let m;
      while ((m = re.exec(s))) {
        const arg = m[2].trim();
        if (arg === '' || arg.includes('*') || PIN_COLS.some(p => arg.includes(p))) offenders.push(f + ' :: select(' + arg + ')');
      }
      for (const p of PIN_COLS) if (/\.select\(/.test(s) && new RegExp("from\\('profiles'\\)[\\s\\S]{0,200}" + p).test(s) && !f.endsWith('profile-columns.js')) offenders.push(f + ' :: names ' + p);
    }
    expect(offenders).toEqual([]);
  });
});

describe('(c) a profile with role NULL (an unassigned new sign-up) -- end to end', () => {
  it('App.js role resolution: a NULL role lands on the sign-up role, exactly like a real manager, on a real host', () => {
    expect(roleAfterProfileRead({ data: { role: null }, error: null, current: 'admin', localhost: false })).toBe(UNASSIGNED_SIGNUP_ROLE);
    expect(roleAfterProfileRead({ data: { role: null }, error: null, current: 'admin', localhost: false }))
      .toBe(roleAfterProfileRead({ data: { role: 'manager' }, error: null, current: 'admin', localhost: false }));
    expect(roleAfterProfileRead({ data: { role: '' }, error: null, current: 'admin', localhost: false })).toBe(UNASSIGNED_SIGNUP_ROLE);
  });

  it('the NULL-role sign-up gets the Account Setup splash with NO panels and no data, identical to role manager', () => {
    const roles = normalizeOrgRoles(buildBundleMigration(DEFAULT_ROLES));
    const effective = roleAfterProfileRead({ data: { role: null }, error: null, current: 'admin', localhost: false });
    const seesNull = (p) => canSeePanel(p, { roleId: effective, roles, globalList: [] });
    const seesMgr = (p) => canSeePanel(p, { roleId: 'manager', roles, globalList: [] });
    expect(PANELS.filter(seesNull).map(p => p.id)).toEqual(PANELS.filter(seesMgr).map(p => p.id));
    expect(PANELS.filter(seesNull).map(p => p.id)).toEqual(['account-setup']);
    expect(shouldRenderAccountSetupSplash({ sees: seesNull, viewAsActive: false, roleId: effective })).toBe(true);
    expect(isRestrictedToTimeOffOnly(seesNull)).toBe(false);
  });

  it('permissions fail CLOSED on a literal null role: no permission, no panel (nothing crashes)', () => {
    for (const key of ['analytics.signalsLab', 'data.upload', 'payroll.view', 'users.manage.all', 'users.manage.lower', 'settings.view', 'time-off']) {
      expect(hasPermission(null, key, DEFAULT_ROLES), key).toBe(false);
      expect(hasPermission(undefined, key, DEFAULT_ROLES), key).toBe(false);
    }
    expect(PANELS.filter(p => canSeePanel(p, { roleId: null, roles: DEFAULT_ROLES })).length).toBe(0);
    expect(canManageRole('admin', null, DEFAULT_ROLES)).toBe(false);
    expect(canManageRole(null, 'gm', DEFAULT_ROLES)).toBe(false);
  });

  it('AuthGate\'s session gate does not crash or lock out on a NULL-role profile row (no Time-Off-only false positive)', async () => {
    table.find(r => r.id === 'null-1').force_relogin_at = null;
    table.find(r => r.id === 'null-1').merged_into = null;
    table.find(r => r.id === 'null-1').disabled_at = null;
    const res = await resolveSessionSecurityGate('null-1');
    expect(res).toEqual({ mustReauth: false });
    // and the gate's own profile read is column-privilege safe
    expect(selects.every(c => !deniedByColumnPrivilege(c))).toBe(true);
  });

  it('the Time Off roster still lists a NULL-role sign-up (it listed them as manager before), with role left NULL; admin is listed too (2026-12-19)', () => {
    const rows = buildEligibleRoster({ profiles: [
      { id: 'null-1', name: 'Fresh Signup', email: 'fresh@x.test', role: null, accessible_locs: ['__none__'] },
      { id: 'mgr-1', name: 'Old Manager', email: 'oldmgr@x.test', role: 'manager', accessible_locs: ['__none__'] },
      { id: ADMIN_ID, name: 'Admin', email: 'admin@x.test', role: 'admin', accessible_locs: null },
    ], staffAssignments: [], lifelenzRoster: [], lifelenzContact: [] });
    const byId = Object.fromEntries(rows.filter(r => r.personId).map(r => [r.personId, r]));
    expect(byId['null-1']).toBeTruthy();
    expect(byId['null-1'].role).toBeNull();
    expect(byId['null-1'].loc).toBeNull();
    expect(byId['mgr-1']).toBeTruthy();
    expect(byId[ADMIN_ID]?.role).toBe('admin');
  });

  it('Admin > Users (real tab): shows the NULL-role person as "No role yet", not as Manager, and without crashing', async () => {
    await mountUsers();
    const sel = roleSelectFor('fresh@x.test');
    expect(sel, 'role select for the NULL-role person').toBeTruthy();
    expect(sel.value).toBe('');
    expect([...sel.options].some(o => o.value === '' && /No role yet/i.test(o.textContent))).toBe(true);
    // a real manager is still shown as Manager, with no placeholder entry
    const mgr = roleSelectFor('oldmgr@x.test');
    expect(mgr.value).toBe('manager');
    expect([...mgr.options].some(o => o.value === '')).toBe(false);
  });

  it('Admin > Users: an admin can assign ANY role to the NULL-role person -- Manager included -- and the tenant is adopted', async () => {
    await mountUsers();
    await choose(roleSelectFor('fresh@x.test'), 'manager');          // would never fire if NULL were displayed as "manager"
    let p = table.find(r => r.id === 'null-1');
    expect(p.role).toBe('manager');
    expect(p.tenant_id).toBe(ADMIN_TENANT);
    p.role = null; p.tenant_id = null;
    await choose(roleSelectFor('fresh@x.test'), 'gm');
    p = table.find(r => r.id === 'null-1');
    expect(p.role).toBe('gm');
    expect(p.tenant_id).toBe(ADMIN_TENANT);
    expect(alerts).toEqual([]);
  });

  it('picking the "No role yet" placeholder never writes anything', async () => {
    await mountUsers();
    await choose(roleSelectFor('fresh@x.test'), '');
    expect(table.find(r => r.id === 'null-1').role).toBeNull();
  });

  it('an invite for an email whose profile has a NULL role applies directly, with no overwrite prompt (it is unassigned, not assigned)', async () => {
    let asked = 0;
    const res = await applyInviteToExistingProfile(client, 'fresh@x.test', { role: 'gm', accessibleLocs: ['0003708'], confirmOverwrite: () => { asked++; return false; } });
    expect(asked).toBe(0);
    expect(res.existing).toBe(true);
    expect(res.error).toBeNull();
    expect(table.find(r => r.id === 'null-1')).toMatchObject({ role: 'gm', accessible_locs: ['0003708'], tenant_id: ADMIN_TENANT });
  });
});

describe('time off: an approver the viewer cannot read (profiles are now scoped) is not shown as "Unassigned"', () => {
  const roster = [{ personId: 'ap-1', name: 'Visible Approver', role: 'area_supervisor', personKey: 'geid-1' }];
  it('a step naming a readable approver shows the name and role', () => {
    expect(previewApprovalChain([{ approverPersonId: 'ap-1' }], roster)).toEqual([{ name: 'Visible Approver', role: 'area_supervisor' }]);
  });
  it('a step naming a person who is NOT in the viewer\'s readable roster says so, instead of "Unassigned"', () => {
    expect(previewApprovalChain([{ approverPersonId: 'someone-outside-my-stores' }], roster)).toEqual([{ name: APPROVER_NOT_VISIBLE_NAME, role: null }]);
  });
  it('a step with genuinely nobody wired up still says Unassigned; a graph key falls back to the key', () => {
    expect(previewApprovalChain([{ approverPersonId: null, approverPersonKey: null }], roster)).toEqual([{ name: 'Unassigned', role: null }]);
    expect(previewApprovalChain([{ approverPersonKey: 'geid-9' }], roster)).toEqual([{ name: 'geid-9', role: null }]);
    expect(previewApprovalChain([{ approverPersonKey: 'geid-1' }], roster)[0].name).toBe('Visible Approver');
  });
  it('the Time Off request form and "my approvers" card both go through the shared helper', () => {
    const s = fs.readFileSync('src/views/time-off.js', 'utf8');
    expect((s.match(/previewApprovalChain\(/g) || []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('the migration file (not yet applied) covers the three pieces and is explicit about it', () => {
  const sql = fs.readFileSync('supabase/schema-rls-hardening-d-2026-12-16.sql', 'utf8');
  it('says NOT yet applied up front', () => expect(sql.slice(0, 600)).toMatch(/NOT YET APPLIED/i));
  it('(a) replaces the tenant-wide read with own row + overlapping stores, admin/owner tenant-wide, and never lets two zero-store profiles see each other', () => {
    expect(sql).toMatch(/drop policy if exists "profiles: tenant read"/);
    expect(sql).toMatch(/create policy "profiles: scoped read"/);
    expect(sql).toMatch(/get_my_role\(\) in \('admin', ?'owner'\)/);
    expect(sql).toMatch(/__none__/);
    expect(sql).toMatch(/ltrim/);
  });
  it('(b) swaps table SELECT for a column list built from information_schema, excluding exactly the three PIN columns', () => {
    expect(sql).toMatch(/revoke select on public\.profiles from authenticated/i);
    expect(sql).toMatch(/information_schema\.columns/);
    for (const p of PIN_COLS) expect(sql).toContain(p);
    expect(sql).toMatch(/grant select \(%s\) on public\.profiles to authenticated/i);
    expect(sql).toMatch(/future column/i);
  });
  it('(c) handle_new_user: uninvited = role NULL, tenant NULL, [__none__]; invited keeps the invite role; role loses NOT NULL and default', () => {
    expect(sql).toMatch(/alter column role drop not null/i);
    expect(sql).toMatch(/alter column role drop default/i);
    expect(sql).toMatch(/create or replace function public\.handle_new_user\(\)/i);
    expect(sql).toMatch(/array\['__none__'\]/);
    expect(sql).toMatch(/tenant_id[\s\S]{0,400}null/i);
    expect(sql).toMatch(/coalesce\(pending\.role, 'manager'\)/);
  });
  it('is idempotent in shape: no unguarded destructive statement outside the intended swap', () => {
    expect(sql).not.toMatch(/drop table|truncate|delete from/i);
  });
});
