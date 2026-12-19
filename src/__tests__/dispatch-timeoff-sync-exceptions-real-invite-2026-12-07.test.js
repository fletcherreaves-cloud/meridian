// @vitest-environment happy-dom
// @ts-nocheck
// Admin > Reports > Sync Exceptions "Invite" button -- a real, pre-existing bug found while
// answering the owner's live question (screenshot of this exact screen, 2026-12-07): "Ashley and
// Hugh show up here, how to best tie them in without creating a manual user and having
// duplicates." Answer: invite them from HERE (they're real org-assignment-roster entries, not
// LifeLenz employees, so "+ Add User Manually" would create a disconnected duplicate identity) --
// except this screen's own local invite() function only ever called dismissTimeOffException. It
// never sent a sign-in link at all: clicking "Invite" here silently did nothing but mark the row
// handled. No existing test covered this component, so nothing caught it.
//
// Also covers the owner's follow-up ("will need to edit their permissions prior to sending the
// invite"): the same Account Access Type / Time Off Admin / Super Admin options
// RosterInviteModal has, set BEFORE clicking Invite, applied to whichever row gets invited.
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

import { AdminSyncTab } from '../views/time-off.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

function findButton(container, text) {
  return [...container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
}

beforeEach(() => { vi.clearAllMocks(); });

// An org-assignment candidate (provenance !== 'lifelenz', no personId) -- exactly Ashley Podraza's
// and Hugh Bonner's real shape: assigned in the org roster, no Time Off account yet.
const roster = [{
  key: 'ash1', name: 'Ashley Podraza', loc: '6972', personKey: 'org-ash1',
  provenance: 'staff_assignment', preferredEmail: 'u01@meridian.test',
}];

describe('AdminSyncTab "New or possibly eligible": Invite sends a real sign-in link', () => {
  it('previously-broken behavior is gone: clicking Invite calls the real sendRosterInvite, not just a silent dismiss', async () => {
    vi.useFakeTimers();
    try {
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) };
        throw new Error('unexpected table ' + table);
      });
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], statusChanges: null, onChanged,
    }));
    expect(container.textContent).toContain('Ashley Podraza');
    await act(async () => { findButton(container, 'Invite').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp.mock.calls[0][0].email).toBe('u01@meridian.test');
    expect(dismissTimeOffException).toHaveBeenCalledWith({ loc: '6972', candidateKey: 'org-ash1', reason: 'invited' });
    expect(container.textContent).toContain('Sign-in link sent to u01@meridian.test');
    expect(onChanged).toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
  });

  // 2026-12-19 (owner: "In Time Off, only allow Time Off Access as options everywhere").
  it('offers only "Time Off only" -- no Full Meridian access choice', async () => {
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], statusChanges: null, onChanged: vi.fn(),
    }));
    expect(container.textContent).not.toContain('Full Meridian access');
  });

  it('"Time Off only" set BEFORE inviting applies the real lockdown once the new profile is found (owner: "will need to edit their permissions prior to sending the invite")', async () => {
    vi.useFakeTimers();
    try {
      // v6.166: sendRosterInvite first asks whether the email ALREADY has an account (then it applies role/stores directly instead
      // of staging). This person is brand new, so that first lookup finds nothing; the profile appears after the link is sent.
      let lookups = 0;
      fromMock.mockImplementation((table) => {
        if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: (lookups++ === 0) ? null : { id: 'ashley-id' }, error: null }) }) }) };
        throw new Error('unexpected table ' + table);
      });
      const { container } = await mount(React.createElement(AdminSyncTab, {
        roster, accountStatus: [], dismissals: [], statusChanges: null, onChanged: vi.fn(),
      }));
      await act(async () => { findButton(container, 'Time Off only').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { container.querySelector('#sync-grant-admin').click(); });
      await act(async () => { container.querySelector('#sync-super-admin').click(); });
      await act(async () => { findButton(container, 'Invite').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(savePanelAccessOverridesBatch).toHaveBeenCalledTimes(1);
      const rows = savePanelAccessOverridesBatch.mock.calls[0][1];
      expect(rows.every(r => r.scope_id === 'ashley-id')).toBe(true);
      expect(rows.find(r => r.panel_id === 'time-off' && r.mode === 'allow')).toBeTruthy();
      expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'ashley-id', superAdmin: true });
      expect(container.textContent).toContain('Time Off only lockdown applied.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('no candidates -- the Account Access Type card does not render at all (nothing to apply it to)', async () => {
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster: [], accountStatus: [], dismissals: [], statusChanges: null, onChanged: vi.fn(),
    }));
    expect(container.textContent).not.toContain('Account Access Type');
  });
});
