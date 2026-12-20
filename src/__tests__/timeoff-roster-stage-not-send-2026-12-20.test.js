// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-20, owner: "i think this should allow selecting from here and then that selection moves it to staged under
// users. this will keep the flow consistent". "Invite from Employee Roster" and "+ Add User Manually" now only stage the
// person (pending_invites); the email goes out later from Users > Staged (sendStagedInvite). Go-live is Jan 1 and nobody
// may get an email by accident, so every test here asserts sendInviteLink is called ZERO times -- putting the old send
// call back fails them.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const sendInviteLink = vi.fn().mockResolvedValue({ error: null });
vi.mock('../lib/invite-send.js', () => ({ sendInviteLink: (...a) => sendInviteLink(...a) }));

const fromMock = vi.fn();
const stagePendingInvite = vi.fn().mockResolvedValue({ ok: true });
const dismissTimeOffException = vi.fn().mockResolvedValue({ error: null });
const savePanelAccessOverridesBatch = vi.fn().mockResolvedValue({ error: null, rows: [] });
const grantTimeOffAdmin = vi.fn().mockResolvedValue({ error: null });
const saveOrgEmailDirectoryEntry = vi.fn().mockResolvedValue({ error: null });
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  supabase: { auth: {}, from: (...a) => fromMock(...a) },
  stagePendingInvite: (...a) => stagePendingInvite(...a),
  savePanelAccessOverridesBatch: (...a) => savePanelAccessOverridesBatch(...a),
  grantTimeOffAdmin: (...a) => grantTimeOffAdmin(...a),
  dismissTimeOffException: (...a) => dismissTimeOffException(...a),
  saveOrgEmailDirectoryEntry: (...a) => saveOrgEmailDirectoryEntry(...a),
}));

import { RosterInviteModal, AddUserManuallyModal, stageRosterInvite, sendRosterInvite } from '../views/time-off.js';
import { autoGrantForRosterRow, GRANT_TABLE_BY_JOB_CODE } from '../engine/time-off-grants.js';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const button = (container, text) => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
function setNativeValue(el, value) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// profiles lookups: `existing` is the account an email already belongs to (null = a brand-new person).
function profilesTable(existing) {
  fromMock.mockImplementation((table) => {
    if (table !== 'profiles') throw new Error('unexpected table ' + table);
    return {
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: existing, error: null }) }) }),
      update: (patch) => ({ eq: () => ({ select: () => { profilesTable.lastUpdate = patch; return Promise.resolve({ data: existing ? [{ id: existing.id }] : [], error: null }); } }) }),
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sendInviteLink.mockResolvedValue({ error: null });
  stagePendingInvite.mockResolvedValue({ ok: true });
  savePanelAccessOverridesBatch.mockResolvedValue({ error: null, rows: [] });
  grantTimeOffAdmin.mockResolvedValue({ error: null });
  profilesTable.lastUpdate = null;
  profilesTable(null);
});

const gmRow = { key: 'r1', personKey: 'lz-1', name: 'Pat Person', role: 'gm', loc: '0003708', jobTitleCode: '00641', preferredEmail: 'pat@example.test' };
const hireDateByKey = { 'lz-1': '2015-03-01' };

describe('(a) Invite from Employee Roster stages, and sends nothing', () => {
  it('stages role, own-store scope, Time Off only, admin flags and the computed allotments; sendInviteLink is never called', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(RosterInviteModal, {
      roster: [gmRow], onChanged, onClose: vi.fn(), hireDateByKey, jobCodeTable: GRANT_TABLE_BY_JOB_CODE,
    }));
    expect(button(container, 'Invite')).toBeUndefined();
    await act(async () => { container.querySelector('#roster-grant-admin').click(); });
    await act(async () => { container.querySelector('#roster-super-admin').click(); });
    await click(button(container, 'Stage'));

    expect(sendInviteLink).toHaveBeenCalledTimes(0);
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    const arg = stagePendingInvite.mock.calls[0][0];
    expect(arg).toMatchObject({
      email: 'pat@example.test', role: 'manager', accessibleLocs: undefined, fallbackAccessibleLocs: ['0003708'],
      accessType: 'timeoff_only', grantAdmin: true, superAdmin: true,
      stagedName: 'Pat Person', stagedJobCode: '00641', stagedLoc: '0003708',
    });
    // The allotments are the same numbers the auto-grant engine works out for this person.
    const sg = arg.stagedGrant;
    expect(sg).toBeTruthy();
    const auto = autoGrantForRosterRow(gmRow, { hireDateByKey, asOfYear: sg.year, jobCodeTable: GRANT_TABLE_BY_JOB_CODE });
    expect(auto.eligible).toBe(true);
    expect(sg).toEqual({ loc: '0003708', year: sg.year, vacationDays: auto.vacationDays, ptoDays: auto.ptoDaysPerYear, holidayDays: auto.holidaysPerYear });
    expect(sg.vacationDays).toBeGreaterThan(0);

    // Nothing is written to an account yet: Time Off only and the admin grant are applied when the invite is sent.
    expect(savePanelAccessOverridesBatch).not.toHaveBeenCalled();
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
    // The person still leaves the Sync Exceptions to-do list.
    expect(dismissTimeOffException).toHaveBeenCalledWith({ loc: '0003708', candidateKey: 'lz-1', reason: 'invited' });
    expect(onChanged).toHaveBeenCalled();
    expect(container.textContent).toContain("Pat Person is staged. Send the invite from Users when you're ready.");
    // The row now reads Staged instead of offering a second Stage.
    expect(button(container, 'Stage')).toBeUndefined();
    expect(container.textContent).toContain('Staged');
  });

  it('someone already staged shows a Staged pill instead of a Stage button', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, {
      roster: [gmRow], onChanged: vi.fn(), onClose: vi.fn(), stagedEmails: ['PAT@example.test'],
    }));
    expect(button(container, 'Stage')).toBeUndefined();
    expect(container.textContent).toContain('Staged');
  });

  it('a staging failure is reported, nothing is dismissed and nothing is sent', async () => {
    stagePendingInvite.mockResolvedValueOnce({ error: 'db unreachable' });
    const res = await stageRosterInvite(gmRow, undefined, { timeOffOnly: true });
    expect(res.ok).toBe(false);
    expect(res.msg).toContain('Could not stage Pat Person (db unreachable)');
    expect(dismissTimeOffException).not.toHaveBeenCalled();
    expect(sendInviteLink).toHaveBeenCalledTimes(0);
  });
});

describe('(b) + Add User Manually stages, and sends nothing', () => {
  it('stages role, stores, position tag, Time Off only, the admin flags and the name; sendInviteLink is never called', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AddUserManuallyModal, { onChanged, onClose: vi.fn(), createdBy: 'admin-1' }));
    await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Lee Newhire'); });
    await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'lee@example.test'); });
    await act(async () => { setNativeValue(container.querySelector('input[list="position-tag-options"]'), 'Office Staff'); });
    await click(button(container, 'Time Off Admin'));
    await act(async () => { container.querySelector('#super-admin-toggle').click(); });
    await click(button(container, 'Stage'));

    expect(sendInviteLink).toHaveBeenCalledTimes(0);
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({
      email: 'lee@example.test', role: 'manager', accessibleLocs: null, positionTag: 'Office Staff',
      accessType: 'timeoff_only', grantAdmin: true, superAdmin: true, createdBy: 'admin-1', stagedName: 'Lee Newhire',
    });
    expect(savePanelAccessOverridesBatch).not.toHaveBeenCalled();
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
    expect(container.textContent).toContain("Lee Newhire is staged. Send the invite from Users when you're ready.");
    expect(container.textContent).toContain('No email is sent');
  });
});

describe('(c) an email that already has an account is updated directly, and nothing is sent', () => {
  const account = { id: 'acct-1', role: null, accessible_locs: null, tenant_id: 't1' };

  it('roster: role and stores go straight onto the account, Time Off only and the admin grant are applied, no stage, no email', async () => {
    profilesTable(account);
    const res = await stageRosterInvite(gmRow, undefined, {
      role: 'gm', accessibleLocs: ['0003708'], timeOffOnly: true, grantAdmin: true, superAdmin: false,
    });
    expect(res.ok).toBe(true);
    expect(res.existing).toBe(true);
    expect(sendInviteLink).toHaveBeenCalledTimes(0);
    expect(stagePendingInvite).not.toHaveBeenCalled();
    expect(profilesTable.lastUpdate).toMatchObject({ role: 'gm', accessible_locs: ['0003708'] });
    expect(savePanelAccessOverridesBatch.mock.calls[0][1]).toEqual(buildTimeOffOnlyOverrideRows('acct-1', { note: 'Invited from Employee Roster, Time Off only' }));
    expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'acct-1', superAdmin: false });
    expect(res.msg).toContain('Pat Person already has an account; role and stores updated.');
    expect(dismissTimeOffException).toHaveBeenCalledWith({ loc: '0003708', candidateKey: 'lz-1', reason: 'invited' });
  });

  it('Add User Manually: the account is updated and the admin is told, no stage, no email', async () => {
    profilesTable(account);
    const { container } = await mount(React.createElement(AddUserManuallyModal, { onChanged: vi.fn(), onClose: vi.fn() }));
    await act(async () => { setNativeValue(container.querySelector('input[type="text"]'), 'Existing Person'); });
    await act(async () => { setNativeValue(container.querySelector('input[type="email"]'), 'existing@example.test'); });
    await click(button(container, 'Stage'));
    expect(sendInviteLink).toHaveBeenCalledTimes(0);
    expect(stagePendingInvite).not.toHaveBeenCalled();
    expect(profilesTable.lastUpdate).toMatchObject({ role: 'manager' });
    expect(container.textContent).toContain('They already have an account; role and stores updated.');
  });
});

describe('the per-row Invite on Users and the Sync Exceptions Invite are unchanged', () => {
  it('sendRosterInvite still sends (it is not used by the two staging surfaces)', async () => {
    const res = await sendRosterInvite(gmRow, undefined, { timeOffOnly: false });
    expect(res.ok).toBe(true);
    expect(sendInviteLink).toHaveBeenCalledTimes(1);
  });
});
