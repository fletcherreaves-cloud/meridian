// @vitest-environment happy-dom
// @ts-nocheck
// Owner 2026-12-15 (manager = the default role of every new sign-up): "no Time Off until officially granted, and no data
// panels ... just a splash page informing them their account is being set up." This file renders the REAL splash panel,
// the REAL role-explainer, and drives the real visibility seam (canSeePanel / isRestrictedTo*Only) for the manager role,
// including the per-person Time Off ALLOW flow that must keep working exactly as before.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import {
  DEFAULT_ROLES, canSeePanel, buildBundleMigration, buildTimeOffOnlyOverrideRows, normalizeOrgRoles,
} from '../engine/permissions.js';
import { PANELS, PANEL_BY_ID, isRestrictedToAccountSetupOnly, isRestrictedToTimeOffOnly } from '../app/panel-registry.js';
import { ROLE_DEFAULT_BUNDLES, BUNDLE_BY_ID, panelsInNoBundle } from '../engine/panel-bundles.js';
import { computeTargets, visibleGains } from '../../scripts/migrate-org-roles-bundles.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const signOut = vi.fn();
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  supabase: { auth: { signOut: (...a) => signOut(...a) } }, logAppAccess: async () => ({ error: null }),
}));
const { AccountSetupPanel, ACCOUNT_SETUP_BODY, ACCOUNT_SETUP_HEADLINE, ACCOUNT_SETUP_CONTACT } = await import('../views/account-setup.js');
const { RoleExplainerPanel } = await import('../views/role-explainer.js');

const h = React.createElement;
const roles = buildBundleMigration(DEFAULT_ROLES);
const seesFor = (roleId, extra = {}) => (p) => canSeePanel(p, { roleId, roles, ...extra });
const visible = (roleId, extra = {}) => PANELS.filter(seesFor(roleId, extra)).map(p => p.id);

let root, container;
afterEach(() => { try { act(() => root.unmount()); } catch {} container?.remove(); signOut.mockClear(); });
async function mount(node) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(node); });
  return container;
}

describe('the account-setup panel is registered truthfully', () => {
  const p = PANEL_BY_ID['account-setup'];
  it('is a route, in the help section, internal (never a sidebar/search entry), with no perm key, in bundle B24 only', () => {
    expect(p).toMatchObject({ id: 'account-setup', section: 'help', route: true, kind: 'internal', perm: null });
    expect(BUNDLE_BY_ID.B24.panels).toEqual(['account-setup']);
    expect(Object.entries(ROLE_DEFAULT_BUNDLES).filter(([, b]) => b.includes('B24')).map(([r]) => r).sort()).toEqual(['admin', 'manager', 'owner']);
    expect(panelsInNoBundle(PANELS)).not.toContain('account-setup');
  });
});

describe('manager = the splash and NOTHING else (owner: no Time Off until granted, no data panels)', () => {
  it('exactly one visible panel, and it is account-setup', () => {
    expect(ROLE_DEFAULT_BUNDLES.manager).toEqual(['B24']);
    expect(visible('manager')).toEqual(['account-setup']);
    for (const id of ['time-off', 'kb', 'about', 'role-explainer', 'store-kb', 'curated-home', 'location-dossier']) expect(canSeePanel(PANEL_BY_ID[id], { roleId: 'manager', roles }), id).toBe(false);
  });
  it('no other role is given it by a bundle (admin/owner see it through the level-1 bypass, like every panel)', () => {
    for (const r of ['gm', 'om', 'do', 'vp', 'area_supervisor', 'sm_am_dm', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support'])
      expect(canSeePanel(PANEL_BY_ID['account-setup'], { roleId: r, roles }), r).toBe(false);
    for (const r of ['admin', 'owner']) expect(canSeePanel(PANEL_BY_ID['account-setup'], { roleId: r, roles }), r).toBe(true);
  });
  it('the shell\'s landing: a manager is "account-setup only" (the splash REPLACES sidebar/topbar/Home, so nothing else can be landed on); every other role is not', () => {
    expect(isRestrictedToAccountSetupOnly(seesFor('manager'))).toBe(true);
    for (const r of ['gm', 'om', 'do', 'vp', 'area_supervisor', 'sm_am_dm', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support', 'admin', 'owner'])
      expect(isRestrictedToAccountSetupOnly(seesFor(r)), r).toBe(false);
    expect(isRestrictedToAccountSetupOnly(undefined)).toBe(false);
    expect(isRestrictedToAccountSetupOnly(() => false)).toBe(false);   // sees nothing at all is not "setup only"
  });
  it('a role still on the LEGACY model sees the splash like every perm:null panel -- it is a gain for nobody, so the zero-gain rule needs no exception', () => {
    const legacyRoles = DEFAULT_ROLES;
    for (const r of DEFAULT_ROLES) {
      expect(canSeePanel(PANEL_BY_ID['account-setup'], { roleId: r.id, roles: legacyRoles }), r.id).toBe(true);
    }
    // and the migration check against the LIVE role shapes still reports zero gains with the splash in the registry
    // (baseline carries the owner's 2026-12-17 SAGE grant for the four supervisor-and-up roles; the frozen shapes predate it)
    const live = JSON.parse(fs.readFileSync('src/__tests__/fixtures/live-role-shapes-2026-12-15.json', 'utf8'))
      .map(r => ['area_supervisor', 'om', 'do', 'vp'].includes(r.id) ? { ...r, permissions: { ...r.permissions, 'analytics.sageBeta': true } } : r);
    expect(visibleGains(live, computeTargets(live, []).rolesNext)).toEqual({});
  });
});

describe('per-person Time Off ALLOW overrides keep working exactly as today', () => {
  it('a manager WITH an ALLOW row for time-off sees it (and still the splash, and nothing else); without the row, not', () => {
    const allow = [{ scope_type: 'user', scope_id: 'u-1', panel_id: 'time-off', mode: 'allow' }];
    expect(visible('manager', { overrides: allow, userId: 'u-1' }).sort()).toEqual(['account-setup', 'time-off']);
    expect(visible('manager', { overrides: allow, userId: 'u-other' })).toEqual(['account-setup']);
    expect(visible('manager', { overrides: [], userId: 'u-1' })).toEqual(['account-setup']);
  });
  it('that person is NOT held on the splash: they are Time-Off-only (the Time Off shell wins, as it does today), and never "setup only"', () => {
    const allow = [{ scope_type: 'user', scope_id: 'u-1', panel_id: 'time-off', mode: 'allow' }];
    const sees = seesFor('manager', { overrides: allow, userId: 'u-1' });
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
    expect(isRestrictedToAccountSetupOnly(sees)).toBe(false);
  });
  it('the real Time-Off-only lockdown rows (deny every panel + allow time-off) still resolve to Time Off only, whether or not they already carry a DENY for the new splash', () => {
    const rows = buildTimeOffOnlyOverrideRows('u-2');                                              // written TODAY: denies the splash too
    const sees = seesFor('manager', { overrides: rows, userId: 'u-2' });
    expect(visible('manager', { overrides: rows, userId: 'u-2' })).toEqual(['time-off']);
    expect(isRestrictedToTimeOffOnly(sees)).toBe(true);
    const oldRows = rows.filter(r => r.panel_id !== 'account-setup');                              // written BEFORE the splash existed
    expect(isRestrictedToTimeOffOnly(seesFor('manager', { overrides: oldRows, userId: 'u-2' }))).toBe(true);   // the splash is ignored
    expect(isRestrictedToAccountSetupOnly(seesFor('manager', { overrides: oldRows, userId: 'u-2' }))).toBe(false);
  });
});

describe('AccountSetupPanel (real component): content, no data, sign out', () => {
  const props = { name: 'Pat Example', email: 'pat@example.test', roleLabel: 'Manager', roleColor: '#22c55e' };
  it('says it in restaurant words, shows who is signed in, their current role, and who to contact -- nothing else', async () => {
    const c = await mount(h(AccountSetupPanel, { ...props, standalone: true }));
    const t = c.textContent;
    expect(ACCOUNT_SETUP_HEADLINE).toBe('Your account is being set up');
    expect(ACCOUNT_SETUP_BODY).toBe('An administrator is assigning your role and stores. You will get access to your panels as soon as that is done.');
    expect(t).toContain(ACCOUNT_SETUP_HEADLINE); expect(t).toContain(ACCOUNT_SETUP_BODY);
    expect(t).toContain('Pat Example'); expect(t).toContain('pat@example.test');
    expect(t).toContain('Current role'); expect(t).toContain('Manager');
    expect(c.querySelector('[data-testid="account-setup-contact"]').textContent).toBe(ACCOUNT_SETUP_CONTACT);
    expect(ACCOUNT_SETUP_CONTACT).toMatch(/supervisor or the app owner/);
    // no data: no numbers, no store names, no tiles -- the only interactive thing is Sign out
    expect(t).not.toMatch(/\$|\d{2,}%|Ardmore|Elgin|Sales|Labor/);
    expect([...c.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Sign out']);
  });
  it('falls back to the email when there is no name, and shows no second line then', async () => {
    const c = await mount(h(AccountSetupPanel, { name: '', email: 'pat@example.test', roleLabel: 'Manager', standalone: true }));
    expect(c.querySelector('[data-testid="account-setup-name"]').textContent).toBe('pat@example.test');
    expect(c.querySelector('[data-testid="account-setup-email"]')).toBeNull();
  });
  it('standalone has a working Sign out (the shell\'s existing SignOutBtn); the route variant has the panel contract\'s back button instead', async () => {
    const c = await mount(h(AccountSetupPanel, { ...props, standalone: true }));
    await act(async () => { [...c.querySelectorAll('button')].find(b => b.textContent === 'Sign out').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(signOut).toHaveBeenCalledTimes(1);
    act(() => root.unmount()); container.remove();
    const onClose = vi.fn();
    const c2 = await mount(h(AccountSetupPanel, { ...props, onClose }));
    expect(c2.querySelector('[data-testid="account-setup-standalone"]')).toBeNull();
    await act(async () => { c2.querySelector('button[aria-label="Back"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('App.js wiring (structural: App has no mount precedent in this repo)', () => {
  const app = fs.readFileSync('src/app/App.js', 'utf8');
  it('the splash replaces the whole shell for an account-setup-only viewer, AFTER the Time Off shell branch and the identity gate', () => {
    const identity = app.indexOf('if (!identityResolved) {');
    const timeOff = app.indexOf('if (timeOffOnlyRestricted) {');
    const setup = app.indexOf('if (accountSetupOnly) {');
    expect(identity).toBeGreaterThan(-1);
    expect(timeOff).toBeGreaterThan(identity);
    expect(setup).toBeGreaterThan(timeOff);
    expect(app).toContain('const accountSetupOnly = shouldRenderAccountSetupSplash({ sees: seesPanel, viewAsActive: !!(canViewAsRole && viewAsRole), roleId: effectiveRole });');
    expect(app).toMatch(/h\(AccountSetupPanel, \{ standalone: true, name: userName, email: userEmail, roleLabel: _setupRole\?\.label, roleColor: _setupRole\?\.color \}\)/);
    // the main shell's root return comes after the splash branch, so nothing below it (sidebar, Home, tours) is mounted for this viewer
    expect(app.indexOf("return div({className:'mf-app-root'")).toBeGreaterThan(setup);
  });
  it('the name/email come from the existing profile fetch (no new read) and an admin can preview the route', () => {
    expect(app).toContain("setUserEmail(data?.email || user.email || '');");
    expect(app).toContain("if(modal==='account-setup') seesPanel(PANEL_BY_ID['account-setup'])&&goRoute('account-setup');");
    expect(app).toContain("routePanel==='account-setup'&&h(AccountSetupPanel,");
  });
  it('the panel is lazy (not in the eager entry chunk)', () => {
    expect(app).toContain("const AccountSetupPanel = lazyPanel(() => import('../views/account-setup.js')");
  });
});

describe('role-explainer copy for the manager role', () => {
  it('tells a new sign-up what is going on instead of the generic store-level blurb', async () => {
    const c = await mount(h(RoleExplainerPanel, { userRole: 'manager', orgRoles: roles, accessibleLocs: null, onClose() {} }));
    expect(c.textContent).toContain('Your account is new and is still being set up');
    expect(c.textContent).toContain('only see the Account Setup page');
    expect(c.textContent).not.toContain('You manage one store');
  });
  it('the saved manager description carries the same truth, and a list still on the older text is brought forward on load', () => {
    const d = DEFAULT_ROLES.find(r => r.id === 'manager').description;
    expect(d).toMatch(/only the Account Setup page/);
    const OLD = 'Default role for new signups -- every account that signs up without being assigned a role lands here automatically. Deleting it would leave those accounts with no valid role, so it can’t be removed.';
    const out = normalizeOrgRoles([{ id: 'manager', label: 'Manager', level: 3, system: true, description: OLD, permissions: {} }]).find(r => r.id === 'manager');
    expect(out.description).toBe(d);
    expect(out.level).toBe(7);
  });
});
