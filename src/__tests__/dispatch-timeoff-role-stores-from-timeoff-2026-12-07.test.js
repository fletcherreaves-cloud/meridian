// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-07 (same onboarding thread as Molly/Ashley/Hugh): a Time Off Super Admin
// locked to "Time Off only" (Molly's case) has no way to reach the main Admin app's own Users
// tab -- panel_access_overrides denies every other panel for her, by design (see
// buildTimeOffOnlyOverrideRows). "Step B" of onboarding (setting an invited person's app Role
// and Accessible Stores) used to be reachable ONLY from that main-app Users tab. This adds a
// "Role & Stores" action directly on each row of Time Off's own Users & Balances tab
// (AdminUsersTab), gated to the VIEWER being a Time Off Super Admin, writing the SAME two
// profiles fields (role, accessible_locs) admin.js's updateRole()/saveLocs() already write,
// through the SAME RLS policy ("profiles: admin all", get_my_role() = 'admin' literally) --
// not a new authority tier, just a new place to reach an existing one.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const fromMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { from: (...a) => fromMock(...a) },
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { AdminUsersTab, RoleStoresEditModal } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

function setSelectValue(el, v) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const roster = [
  { key: 'r1', personId: 'hugh-id', name: 'Hugh Bonner', role: null, loc: null, personKey: 'pk1' },
];

describe('AdminUsersTab -- "Role & Stores" action (Time Off Super Admin only)', () => {
  it('does NOT show the action for a viewer who is not a super admin', async () => {
    const admins = [{ personId: 'me-id', superAdmin: false }];
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins, onChanged: vi.fn(), me: { id: 'me-id' }, profiles: [],
    }));
    const btns = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(btns).not.toContain('Role & Stores');
  });

  it('shows the action for the app owner\'s own login even with NO time_off_admins row at all (measured real gap, 2026-12-07)', async () => {
    // The real owner's own primary login: role='admin', zero rows in time_off_admins. Checking
    // only the grant table hid this button from the one account that already has unconditional
    // access to this exact write through the role bypass -- this is the regression test for that.
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: vi.fn(), me: { id: 'owner-id', role: 'admin' }, profiles: [],
    }));
    const btns = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(btns).toContain('Role & Stores');
  });

  it('shows the action for a viewer who IS a Time Off super admin', async () => {
    const admins = [{ personId: 'me-id', superAdmin: true }];
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins, onChanged: vi.fn(), me: { id: 'me-id' }, profiles: [],
    }));
    const btns = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(btns).toContain('Role & Stores');
  });

  it('opens the editor and saves role + accessible_locs to the SAME profiles fields admin.js writes', async () => {
    const admins = [{ personId: 'me-id', superAdmin: true }];
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    // v6.162: updateProfileAsAdmin selects the written row (a zero-row write is a failure), so the chain is update().eq().select().
    const update = vi.fn(() => ({ eq: (...a) => { updateEq(...a); return { select: () => Promise.resolve({ data: [{ id: 'hugh-id' }], error: null }) }; } }));
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { update };
      return {};
    });
    const onChanged = vi.fn();
    const profiles = [{ id: 'hugh-id', role: 'manager', accessible_locs: null }];
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins, onChanged, me: { id: 'me-id' }, profiles,
    }));

    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Role & Stores');
    expect(openBtn).toBeTruthy();
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const roleSelect = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'do'));
    expect(roleSelect).toBeTruthy();
    await act(async () => { setSelectValue(roleSelect, 'do'); });

    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save');
    expect(saveBtn).toBeTruthy();
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ role: 'do' }));
    expect(updateEq).toHaveBeenCalledWith('id', 'hugh-id');
    expect(onChanged).toHaveBeenCalled();
  });

  it('surfaces a real RLS failure plainly instead of swallowing it (a Time Off Admin whose own role is not literally "admin")', async () => {
    const admins = [{ personId: 'me-id', superAdmin: true }];
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { update: () => ({ eq: () => ({ select: () => Promise.resolve({ error: { message: 'new row violates row-level security policy' } }) }) }) };
      return {};
    });
    const profiles = [{ id: 'hugh-id', role: 'manager', accessible_locs: null }];
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins, onChanged: vi.fn(), me: { id: 'me-id' }, profiles,
    }));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Role & Stores');
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Could not save');
    expect(container.textContent).toContain('row-level security');
  });
});

describe('RoleStoresEditModal -- pre-fills from the real profile row', () => {
  it('pre-selects the row\'s current role in the dropdown', async () => {
    const row = { personId: 'ashley-id', name: 'Ashley Podraza', role: 'om' };
    const profiles = [{ id: 'ashley-id', role: 'om', accessible_locs: ['0003708'] }];
    const { container } = await mount(h(RoleStoresEditModal, { row, profiles, onChanged: vi.fn(), onClose: vi.fn() }));
    const roleSelect = container.querySelector('select');
    expect(roleSelect.value).toBe('om');
  });
});
