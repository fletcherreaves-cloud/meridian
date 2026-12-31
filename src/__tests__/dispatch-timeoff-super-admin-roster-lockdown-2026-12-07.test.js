// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-07 (onboarding Molly/Ashley/Hugh): "She will need super admin ability
// for this or whatever allows her to do everything and see everything" + "send Molly, Ashley and
// Hugh an invite gated only to this portion (Time Off) now... Importance on locking to this
// environment only for now (Time Off)... figure out how to make sure that is the case."
//
// Two real gaps found while answering that, both closed here:
//   1. time_off_admins.super_admin had a column, a display pill, and function-level support
//      (grantTimeOffAdmin({personId, superAdmin})) -- but NO way to actually grant it from any UI
//      anywhere in the app. Fixed in AddUserManuallyModal (grant-at-invite) and AdminAdminsListTab
//      (promote/demote an existing admin).
//   2. RosterInviteModal (the modal a normal admin uses to invite an actual employee already on
//      the roster) had NO Account-Access-Type or Time-Off-Admin option at all -- every invite sent
//      from there landed as a fully vanilla, un-locked-down profile, with no way to apply "Time
//      Off only" at invite time the way AddUserManuallyModal already could. Ported the same real
//      mechanism (buildTimeOffOnlyOverrideRows/savePanelAccessOverridesBatch) here.
import { answerConfirm } from './helpers/confirm.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
const fromMock = vi.fn();
const dismissTimeOffException = vi.fn().mockResolvedValue({ error: null });
const savePanelAccessOverridesBatch = vi.fn().mockResolvedValue({ error: null, rows: [] });
const grantTimeOffAdmin = vi.fn().mockResolvedValue({ error: null });
const saveOrgEmailDirectoryEntry = vi.fn().mockResolvedValue({ error: null });
const stagePendingInvite = vi.fn().mockResolvedValue({ ok: true });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signInWithOtp: (...a) => signInWithOtp(...a) }, from: (...a) => fromMock(...a) },
  stagePendingInvite: (...a) => stagePendingInvite(...a),
  savePanelAccessOverridesBatch: (...a) => savePanelAccessOverridesBatch(...a),
  grantTimeOffAdmin: (...a) => grantTimeOffAdmin(...a),
  dismissTimeOffException: (...a) => dismissTimeOffException(...a),
  saveOrgEmailDirectoryEntry: (...a) => saveOrgEmailDirectoryEntry(...a),
}));

import { AddUserManuallyModal, AdminAdminsListTab, RosterInviteModal } from '../views/time-off.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function findButton(container, text) {
  return [...container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
}

// v6.166: every invite surface first asks whether the email ALREADY has an account (then role/stores apply to it directly instead of
// staging an invite nobody would read). These tests model a BRAND-NEW person, so that first lookup finds nothing; the profile appears
// afterwards (the post-send poll the tests are about).
let _profileLookups = 0;
const firstLookupNull = (row) => Promise.resolve({ data: (_profileLookups++ === 0) ? null : row, error: null });
beforeEach(() => { _profileLookups = 0; vi.clearAllMocks(); });

describe('AddUserManuallyModal: Super Admin', () => {
  it('the Super Admin checkbox only appears once "Time Off Admin" is selected', async () => {
    const { container } = await mount(React.createElement(AddUserManuallyModal, { onChanged: vi.fn(), onClose: vi.fn() }));
    expect(container.textContent).not.toContain('Super Admin -- no restrictions within Time Off');
    await act(async () => { findButton(container, 'Time Off Admin').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Super Admin -- no restrictions within Time Off');
  });

  // 2026-12-20: Add User Manually stages only. Super Admin is staged on the invite and granted when the invite is
  // sent from Users (sendStagedInvite); nothing is granted or emailed now.
  it('checking it stages superAdmin:true on the invite (granted later, when the invite is sent from Users)', async () => {
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'molly-id' }) }) }) };
      throw new Error('unexpected table ' + table);
    });
    const { container } = await mount(React.createElement(AddUserManuallyModal, { onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Molly McGill'); });
    await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'u01@meridian.test'); });
    await act(async () => { findButton(container, 'Time Off Admin').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const superCheckbox = container.querySelector('#super-admin-toggle');
    await act(async () => { superCheckbox.click(); });
    await act(async () => { findButton(container, 'Stage').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ grantAdmin: true, superAdmin: true });
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('switching back to "Regular user" resets Super Admin so a stale checked state is never staged', async () => {
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'x' }) }) }) };
      throw new Error('unexpected table ' + table);
    });
    const { container } = await mount(React.createElement(AddUserManuallyModal, { onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Someone'); });
    await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'someone@example.com'); });
    await act(async () => { findButton(container, 'Time Off Admin').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { container.querySelector('#super-admin-toggle').click(); });
    await act(async () => { findButton(container, 'Regular user').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { findButton(container, 'Stage').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ grantAdmin: false, superAdmin: false });
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
  });
});

describe('AdminAdminsListTab: promote/demote Super Admin', () => {
  const admins = [{ personId: 'p1', superAdmin: false }, { personId: 'p2', superAdmin: true }];
  const roster = [{ personId: 'p1', name: 'Alex Rivera', role: 'manager' }, { personId: 'p2', name: 'Jamie Lee', role: 'admin' }];

  it('shows "Make super admin" for a regular admin and "Remove super admin" for an existing one', async () => {
    const { container } = await mount(React.createElement(AdminAdminsListTab, { admins, roster, onChanged: vi.fn() }));
    expect(container.textContent).toContain('Make super admin');
    expect(container.textContent).toContain('Remove super admin');
  });

  it('clicking "Make super admin" promotes by re-upserting with superAdmin:true', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminAdminsListTab, { admins, roster, onChanged }));
    await act(async () => { findButton(container, 'Make super admin').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'p1', superAdmin: true });
    expect(onChanged).toHaveBeenCalled();
  });

  it('clicking "Remove super admin" demotes by re-upserting with superAdmin:false', async () => {
    const { container } = await mount(React.createElement(AdminAdminsListTab, { admins, roster, onChanged: vi.fn() }));
    await act(async () => { findButton(container, 'Remove super admin').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await answerConfirm(true);
    expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'p2', superAdmin: false });
  });
});

describe('RosterInviteModal: Account Access Type + Time Off Admin (previously missing entirely)', () => {
  const roster = [{ key: 'r1', personKey: 'lz1', name: 'Pat Taylor', role: 'gm', loc: '3708', jobTitleCode: '00647', preferredEmail: 'u02@meridian.test' }];

  // 2026-12-19 (owner: "In Time Off, only allow Time Off Access as options everywhere").
  it('offers only "Time Off only" -- no Full Meridian access choice', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: vi.fn() }));
    expect(container.textContent).not.toContain('Full Meridian access');
    expect(container.textContent).toContain('Time Off only');
  });

  // 2026-12-20: the modal stages only. Time Off only and Time Off Admin / Super Admin are staged on the invite and
  // applied when it is sent from Users (sendStagedInvite); nothing is written to the account or emailed now.
  it('"Time Off only" is staged on the invite; no lockdown rows are written yet', async () => {
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'pat-id' }) }) }) };
      throw new Error('unexpected table ' + table);
    });
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { findButton(container, 'Time Off only').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { findButton(container, 'Stage').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ email: 'u02@meridian.test', accessType: 'timeoff_only' });
    expect(savePanelAccessOverridesBatch).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Pat Taylor is staged');
  });

  it('"Grant Time Off Admin" + "Super Admin" together are staged on the invite', async () => {
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => firstLookupNull({ id: 'pat-id' }) }) }) };
      throw new Error('unexpected table ' + table);
    });
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { container.querySelector('#roster-grant-admin').click(); });
    await act(async () => { container.querySelector('#roster-super-admin').click(); });
    await act(async () => { findButton(container, 'Stage').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ grantAdmin: true, superAdmin: true });
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('a plain stage never looks up the new profile afterwards', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { findButton(container, 'Stage').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(fromMock.mock.calls.length).toBeLessThanOrEqual(1);   // only the existing-account check
  });
});

describe('AdminAdminsListTab: shows a name, never a bare account id (owner report 2026-12-19)', () => {
  it('falls back to the account profile name, then email, when the person is not on the Users roster', async () => {
    const admins = [{ personId: 'id-a', superAdmin: true }, { personId: 'id-b', superAdmin: false }, { personId: 'id-c', superAdmin: false }];
    const profiles = [{ id: 'id-a', name: 'Pat Example', email: 'pat@example.com', role: 'office_staff' }, { id: 'id-b', name: '', email: 'sam@example.com' }];
    const { container } = await mount(React.createElement(AdminAdminsListTab, { admins, roster: [], profiles, onChanged: vi.fn() }));
    expect(container.textContent).toContain('Pat Example');
    expect(container.textContent).toContain('sam@example.com');
    expect(container.textContent).toContain('Unknown account');
    expect(container.textContent).not.toContain('id-a');
    expect(container.textContent).not.toContain('id-c');
  });
});
