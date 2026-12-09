// @vitest-environment happy-dom
// @ts-nocheck
// "My People" (owner ask, live, 2026-12-09 follow-up to the force-relogin hierarchy widening,
// PR #2270). Owner's exact words, on the Users tab staying effectiveAdmin-only after that PR:
// "Approvers will need to be able to manage and see their team. So either create a different
// door or way for them to do that or let's open it up to them as is but restrict other functions
// of it from the users tab as is. I just want them to see their people and be able to reset
// login if needed. No add or remove abilities for them."
//
// Covers two things:
//   1. visibleTimeOffTabs' new `iManageHierarchy` flag -- adds `my-people`, leaves `users`/
//      `reports` exactly as admin-gated as before.
//   2. MyPeopleTab itself, rendered for real (react-dom, same pattern
//      dispatch-force-fresh-login-2026-12-08.test.js already uses) -- proves it shows the
//      roster it's given and ONLY the "Force fresh login" action: no Invite, no "Make admin",
//      no "Role & Stores", no Adjust/grant control, nothing else, by actually querying the
//      rendered DOM rather than trusting that the component's source code never wires one in.
//      Also proves the one action it DOES offer really calls adminForceRelogin (the mocked
//      module-level function this file controls) -- the server-side admin_force_relogin() RPC
//      check itself (already widened and already run live, per PR #2270) is what makes that
//      call succeed or fail for a given caller; this file cannot exercise that RPC, only that
//      the client calls it correctly and exposes no OTHER admin-only RPC through this surface.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const adminForceRelogin = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: { auth: {}, from: vi.fn() },
  adminForceRelogin: (...a) => adminForceRelogin(...a),
  hasTimeOffPin: vi.fn().mockResolvedValue(false),
  setTimeOffPin: vi.fn().mockResolvedValue({ error: null }),
  verifyTimeOffPin: vi.fn().mockResolvedValue({ ok: false, locked: false, noPin: false }),
  // MyPeopleTab/visibleTimeOffTabs live in the same module-level file as everything else this
  // module imports from '../lib/supabase.js' -- every export that file's TOP LEVEL needs resolved
  // even when unused by the tests below (same reason dispatch-force-fresh-login-2026-12-08.test.js
  // mocks this whole list).
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn().mockResolvedValue([]),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  cancelTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  awardTimeOff: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffBlackoutDates: vi.fn().mockResolvedValue([]),
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null),
  saveTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  clearTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAccountStatus: vi.fn().mockResolvedValue([]),
  setTimeOffAccountStatus: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffExceptionDismissals: vi.fn().mockResolvedValue([]),
  dismissTimeOffException: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffExceptionDismissal: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  loadLifelenzRosterStatusChanges: vi.fn().mockResolvedValue(null),
  saveTimeOffApprovalSteps: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  saveTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  loadProfileRosterDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadOrgEmailDirectory: vi.fn().mockResolvedValue([]),
  saveOrgEmailDirectoryEntry: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffIdentityLinks: vi.fn().mockResolvedValue([]),
  linkTimeOffIdentity: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffIdentityLink: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  loadTimeOffBenefitTiers: vi.fn().mockResolvedValue([]),
  saveTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  saveFeatureRequest: vi.fn().mockResolvedValue({ error: null }),
  stagePendingInvite: vi.fn().mockResolvedValue({ ok: true }),
}));

import { MyPeopleTab, visibleTimeOffTabs } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

beforeEach(() => {
  adminForceRelogin.mockClear().mockResolvedValue({ error: null });
  window.confirm = vi.fn().mockReturnValue(true);
});

describe('visibleTimeOffTabs — iManageHierarchy adds "my-people", never widens "users"/"reports"', () => {
  it('a non-admin approver with hierarchy reach gets "my-people" but NOT "users"/"reports"', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false, iManageHierarchy: true }).map(t => t.id);
    expect(tabs).toContain('my-people');
    expect(tabs).not.toContain('users');
    expect(tabs).not.toContain('reports');
  });

  it('a non-admin approver with NO hierarchy reach gets neither "my-people" nor "users"', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false, iManageHierarchy: false }).map(t => t.id);
    expect(tabs).not.toContain('my-people');
    expect(tabs).not.toContain('users');
  });

  it('a real Time Off admin still gets the full "users"/"reports", additively alongside "my-people" if they also have hierarchy reach', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: true, iManageHierarchy: true }).map(t => t.id);
    expect(tabs).toContain('users');
    expect(tabs).toContain('reports');
    expect(tabs).toContain('my-people');
  });

  it('defaults iManageHierarchy to false when omitted (back-compat with every existing call site)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false }).map(t => t.id);
    expect(tabs).not.toContain('my-people');
  });
});

describe('MyPeopleTab — view + "Force fresh login" ONLY, nothing else reachable', () => {
  const roster = [
    { key: 'p1', personId: 'p1', personKey: 'geid-1', name: 'Alex Rivera', role: 'gm', loc: '3708' },
    { key: 'p2', personId: null, personKey: 'geid-2', name: 'No Login Yet', role: 'sm_am_dm', loc: '3708' },
  ];

  it('renders every row it is given, by name', async () => {
    const { container } = await mount(h(MyPeopleTab, { roster }));
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('No Login Yet');
  });

  it('shows the empty state, not an error, when nobody resolves under this caller', async () => {
    const { container } = await mount(h(MyPeopleTab, { roster: [] }));
    expect(container.textContent).toContain('Nobody resolves as under your hierarchy yet.');
  });

  it('shows "Force fresh login" only for a row that can actually log in (personId set)', async () => {
    const { container } = await mount(h(MyPeopleTab, { roster }));
    const buttons = [...container.querySelectorAll('button')];
    const forceButtons = buttons.filter(b => b.textContent.includes('Force fresh login'));
    expect(forceButtons).toHaveLength(1); // only Alex Rivera (p1), not the no-login row (p2)
  });

  it('exposes NO other action anywhere in the rendered DOM -- no Invite, no admin toggle, no Role & Stores, no Adjust, no delete/remove', async () => {
    const { container } = await mount(h(MyPeopleTab, { roster }));
    const text = container.textContent;
    const buttonLabels = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    for (const forbidden of ['Invite', 'Make admin', '✓ Admin', 'Role & Stores', 'Adjust', 'Link LifeLenz identity', 'Delete', 'Remove']) {
      expect(buttonLabels.some(l => l.includes(forbidden))).toBe(false);
      expect(text).not.toContain(forbidden);
    }
    // The only buttons present at all are "Force fresh login" (one per real account).
    expect(buttonLabels.every(l => l === 'Force fresh login')).toBe(true);
  });

  it('clicking "Force fresh login" confirms, then calls adminForceRelogin with that row\'s personId', async () => {
    const { container } = await mount(h(MyPeopleTab, { roster }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(adminForceRelogin).toHaveBeenCalledWith('p1');
    expect(container.textContent).toContain('Will require fresh sign-in on next load.');
  });

  it('does not call adminForceRelogin when the confirm dialog is declined', async () => {
    window.confirm.mockReturnValue(false);
    const { container } = await mount(h(MyPeopleTab, { roster }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(adminForceRelogin).not.toHaveBeenCalled();
  });

  it('surfaces an honest failure message rather than swallowing it (e.g. the server-side hierarchy check itself rejects this caller for this target)', async () => {
    adminForceRelogin.mockResolvedValueOnce({ error: 'not authorized' });
    const { container } = await mount(h(MyPeopleTab, { roster }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Could not force: not authorized');
  });
});
