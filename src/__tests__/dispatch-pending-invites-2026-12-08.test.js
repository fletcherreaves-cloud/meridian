// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: "is it possible to build the profile, then send the invite...
// I don't want them waiting on me to be at console to setup prior to them being able to use the
// app" / "once I hit send on the invite, the race is on!" -- a real, measured gap: every invite
// surface in the app left role='manager'/accessible_locs=null (unrestricted, every store -- see
// schema.sql's own comment on that column) until an admin separately fixed the profile row
// afterward, because profiles.id is a foreign key to auth.users.id and the row can't exist before
// signInWithOtp creates the auth user.
//
// The fix: stagePendingInvite() writes role/accessible_locs/position_tag to a pending_invites
// table BEFORE signInWithOtp is called; handle_new_user()'s trigger (schema.sql,
// schema-pending-invites-2026-12-08.sql) consumes a matching row ATOMICALLY in the same
// transaction that creates the profile -- no poll-then-UPDATE race for these two RLS-governed,
// data-scope-critical fields. Verified live end-to-end against the real Supabase project before
// this file was written (staged a throwaway row, inserted a matching auth.users row directly,
// confirmed the resulting profile carried the staged values, then deleted all test rows).
//
// Three invite surfaces were extended to collect Role + Store scope + Position tag up front
// (RosterInviteModal, AdminSyncTab's own invite(), Admin > Users' plain quick-invite form) and
// stage them before sending. A fourth -- the one-click per-row "Invite" quick action
// (AdminUsersTab's inviteRow(), no form to collect a scope in) -- gets a SAFER DEFAULT instead:
// sendRosterInvite() scopes accessibleLocs to the candidate's OWN STORE (row.loc) when the caller
// doesn't pass one explicitly, rather than leaving it null/unrestricted. This file covers that
// default-resolution logic directly, plus the two richer invite surfaces' new controls.
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
const fromMock = vi.fn();
const dismissTimeOffException = vi.fn().mockResolvedValue({ error: null });
const stagePendingInvite = vi.fn().mockResolvedValue({ ok: true });
const saveOrgEmailDirectoryEntry = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signInWithOtp: (...a) => signInWithOtp(...a) }, from: (...a) => fromMock(...a) },
  stagePendingInvite: (...a) => stagePendingInvite(...a),
  dismissTimeOffException: (...a) => dismissTimeOffException(...a),
  saveOrgEmailDirectoryEntry: (...a) => saveOrgEmailDirectoryEntry(...a),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
}));

import { sendRosterInvite, RosterInviteModal, AdminSyncTab, RoleStoresEditModal } from '../views/time-off.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

beforeEach(() => {
  signInWithOtp.mockClear();
  stagePendingInvite.mockClear();
  stagePendingInvite.mockResolvedValue({ ok: true });
  dismissTimeOffException.mockClear();
  fromMock.mockReset();
});

describe('sendRosterInvite -- own-store default (owner ask 2026-12-08)', () => {
  const row = { key: 'k1', name: 'Dana GM', loc: '0003708', personKey: 'p1', preferredEmail: 'dana@example.com' };

  // ⚠️ CORRECTED 2026-12-12 (real near-miss found while verifying a roster of above-store invites
  // before sending them): sendRosterInvite no longer collapses an omitted role/accessibleLocs/
  // positionTag to a concrete default before calling stagePendingInvite -- doing that made the
  // bare one-click Invite path (no options at all) indistinguishable from an admin who genuinely
  // meant "clear this field", so clicking it on someone who already had a correctly staged
  // pending_invites row (a real role, a scoped store list, "Time Off only") silently wiped it back
  // to role:null/accessType:'full'. Now role/accessibleLocs/positionTag pass through as `undefined`
  // when the caller doesn't supply them, and stagePendingInvite itself (src/lib/supabase.js) falls
  // back to whatever is ALREADY staged for that email, not a hardcoded default -- a genuinely new
  // invite (no existing row) still gets the same own-store safety net as before, now carried via
  // the new `fallbackAccessibleLocs` param (used only when nothing is already staged).
  it('defaults accessible_locs to the candidate\'s own store when no scope is passed (the one-click Invite path)', async () => {
    const res = await sendRosterInvite(row);
    expect(res.ok).toBe(true);
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({
      email: 'dana@example.com', role: undefined, accessibleLocs: undefined, positionTag: undefined,
      fallbackAccessibleLocs: ['0003708'],
    });
  });

  it('respects an explicit accessibleLocs of null (deliberate "All stores" choice)', async () => {
    await sendRosterInvite(row, undefined, { accessibleLocs: null, role: 'do' });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ accessibleLocs: null, role: 'do' });
  });

  it('respects an explicit custom accessibleLocs array', async () => {
    await sendRosterInvite(row, undefined, { accessibleLocs: ['0005183', '0006178'] });
    expect(stagePendingInvite.mock.calls[0][0].accessibleLocs).toEqual(['0005183', '0006178']);
  });

  it('falls back to null (not an empty array) when the candidate row has no loc at all', async () => {
    await sendRosterInvite({ ...row, loc: null });
    expect(stagePendingInvite.mock.calls[0][0].fallbackAccessibleLocs).toBeNull();
  });

  it('does NOT call signInWithOtp when staging fails -- never sends an invite it can\'t guarantee is scoped', async () => {
    stagePendingInvite.mockResolvedValueOnce({ error: 'network blip' });
    const res = await sendRosterInvite(row);
    expect(res.ok).toBe(false);
    expect(res.msg).toContain('invite NOT sent');
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('passes positionTag through to staging', async () => {
    await sendRosterInvite(row, undefined, { positionTag: 'GM' });
    expect(stagePendingInvite.mock.calls[0][0].positionTag).toBe('GM');
  });
});

describe('RosterInviteModal -- Role + Store scope controls (owner ask 2026-12-08)', () => {
  const roster = [
    { key: 'k1', name: 'Dana GM', loc: '0003708', personKey: 'p1', preferredEmail: 'dana@example.com', provenance: 'staff_assignment' },
  ];

  it('defaults to "Their own store" -- stages the candidate\'s own loc, not unrestricted', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: () => {} }));
    const inviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Invite');
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    // storeScope 'own' (the default) passes accessibleLocs as undefined on purpose -- a single
    // modal-level scope can't represent "each candidate's own store" for a multi-candidate
    // picklist, so sendRosterInvite's own per-row fallback (fallbackAccessibleLocs) carries it.
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ accessibleLocs: undefined, fallbackAccessibleLocs: ['0003708'], role: 'manager' });
  });

  // 2026-12-19: "All stores" below admin/owner stages the explicit active-store list (NULL = NO stores for those
  // roles, per my_locs()); admin/owner keep NULL. This test used to pin NULL for the default (manager) role.
  it('"All stores" pill stages the active-store list for a manager, and NULL for an owner', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: () => {} }));
    const allStoresPill = [...container.querySelectorAll('button')].find(b => b.textContent === 'All stores');
    await act(async () => { allStoresPill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const inviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Invite');
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const staged = stagePendingInvite.mock.calls[0][0].accessibleLocs;
    expect(Array.isArray(staged)).toBe(true);
    expect(staged.length).toBeGreaterThan(20);
    expect(staged).not.toContain('18213');

    const roleSelect = container.querySelector('select');
    await act(async () => { roleSelect.value = 'owner'; roleSelect.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls.at(-1)[0]).toMatchObject({ role: 'owner', accessibleLocs: null });
  });

  it('Role select and Position tag input both feed into the staged invite', async () => {
    const { container } = await mount(React.createElement(RosterInviteModal, { roster, onChanged: vi.fn(), onClose: () => {} }));
    const roleSelect = container.querySelector('select');
    await act(async () => {
      roleSelect.value = 'do';
      roleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const tagInput = [...container.querySelectorAll('input[type="text"]')].find(i => i.placeholder?.includes('GM, AM'));
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { nativeSetter.call(tagInput, 'DO'); tagInput.dispatchEvent(new Event('input', { bubbles: true })); });
    const inviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Invite');
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({ role: 'do', positionTag: 'DO' });
  });
});

describe('AdminSyncTab -- same Role + Store scope controls ported (owner ask 2026-12-08)', () => {
  const roster = [{ key: 'k1', name: 'New Hire', loc: '0005183', personKey: 'p2', provenance: 'staff_assignment', preferredEmail: 'newhire@example.com' }];

  it('mirrors RosterInviteModal: defaults to the candidate\'s own store', async () => {
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], identityLinks: [], statusChanges: [],
      onChanged: vi.fn(), onOpenPerson: vi.fn(),
    }));
    const inviteBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Invite');
    expect(inviteBtn).toBeTruthy();
    await act(async () => { inviteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    expect(stagePendingInvite.mock.calls[0][0].fallbackAccessibleLocs).toEqual(['0005183']);
  });
});

describe('RoleStoresEditModal -- position_tag field (owner ask 2026-12-08)', () => {
  const row = { personId: 'u1', name: 'Existing User', role: 'manager' };

  it('pre-fills from the real profile row and saves position_tag alongside role/accessible_locs', async () => {
    const updateMock = vi.fn().mockResolvedValue({ error: null });
    fromMock.mockImplementation((table) => {
      if (table === 'profiles') return { // v6.166: updateProfileAsAdmin selects the written row, so the chain is update().eq().select().
        update: (patch) => ({ eq: (col, val) => { const r = updateMock(patch, col, val); return { select: () => Promise.resolve(r).then(x => (x && x.error) ? x : { data: [{ id: val }], error: null }) }; } }) };
      throw new Error('unexpected table ' + table);
    });
    const profiles = [{ id: 'u1', role: 'manager', accessible_locs: null, position_tag: 'AM' }];
    const { container } = await mount(React.createElement(RoleStoresEditModal, { row, profiles, onChanged: vi.fn(), onClose: () => {} }));
    const tagInput = [...container.querySelectorAll('input[type="text"]')].find(i => i.placeholder?.includes('GM, AM'));
    expect(tagInput.value).toBe('AM');
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).toMatchObject({ role: 'manager', position_tag: 'AM' });
  });
});
