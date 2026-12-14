// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08 (session-security design, same conversation/PR as AuthGate.js's
// Time-Off-only forced-fresh-login gate — src/__tests__/dispatch-session-security-2026-12-08.
// test.js). Two pieces covered here:
//   1. AdminUsersTab's new "Force fresh login" row action — calls adminForceRelogin(personId),
//      gated the SAME way "Role & Stores" already is (mySuperAdmin), same button-row convention.
//   2. TimeOffPinGate — the PIN step-up gate in front of the Time Off panel for full-access
//      accounts: setup (first open, no PIN yet), skip-once, entry (PIN already set), lockout,
//      and the "already unlocked this tab" sessionStorage shortcut.
// Mocks the whole '../lib/supabase.js' module, this repo's house style (see
// dispatch-pending-invites-2026-12-08.test.js / dispatch-time-off-admin-ia-reports-2026-12-06.
// test.js, which this file borrows its AdminUsersTab fixture shape from).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const adminForceRelogin = vi.fn().mockResolvedValue({ error: null });
const hasTimeOffPin = vi.fn().mockResolvedValue(false);
const setTimeOffPin = vi.fn().mockResolvedValue({ error: null });
const verifyTimeOffPin = vi.fn().mockResolvedValue({ ok: false, locked: false, noPin: false });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: {}, from: vi.fn() },
  adminForceRelogin: (...a) => adminForceRelogin(...a),
  hasTimeOffPin: (...a) => hasTimeOffPin(...a),
  setTimeOffPin: (...a) => setTimeOffPin(...a),
  verifyTimeOffPin: (...a) => verifyTimeOffPin(...a),
  // AdminUsersTab's own module-level imports need these resolved too, even unused by name here.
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

import { AdminUsersTab, TimeOffPinGate } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

beforeEach(() => {
  adminForceRelogin.mockClear();
  hasTimeOffPin.mockReset().mockResolvedValue(false);
  setTimeOffPin.mockClear().mockResolvedValue({ error: null });
  verifyTimeOffPin.mockReset().mockResolvedValue({ ok: false, locked: false, noPin: false });
  try { sessionStorage.clear(); } catch {}
  window.confirm = vi.fn().mockReturnValue(true);
});

describe('AdminUsersTab — "Force fresh login" row action', () => {
  const roster = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both' }];

  it('is hidden for a non-super-admin viewer (same gate as "Role & Stores")', async () => {
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      me: { id: 'me1', role: 'gm' },
    }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Force fresh login'))).toBe(false);
  });

  it('renders for a super admin (role=admin) and calls adminForceRelogin(personId) on confirm', async () => {
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      me: { id: 'admin1', role: 'admin' },
    }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    expect(btn).toBeTruthy();
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(adminForceRelogin).toHaveBeenCalledWith('p1');
    expect(container.textContent).toContain('Will require fresh sign-in on next load.');
  });

  it('does not call adminForceRelogin when the confirm dialog is declined', async () => {
    window.confirm.mockReturnValue(false);
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      me: { id: 'admin1', role: 'admin' },
    }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(adminForceRelogin).not.toHaveBeenCalled();
  });

  it('surfaces an honest failure message rather than swallowing it', async () => {
    adminForceRelogin.mockResolvedValueOnce({ error: 'not authorized' });
    const { container } = await mount(h(AdminUsersTab, {
      roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
      statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      me: { id: 'admin1', role: 'admin' },
    }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Force fresh login'));
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Could not force: not authorized');
  });
});

describe('TimeOffPinGate — step-up gate for full-access accounts', () => {
  function setNativeValue(el, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  it('renders children immediately when already unlocked this tab (sessionStorage shortcut)', async () => {
    sessionStorage.setItem('mf_timeoff_pin_unlocked_v1', '1');
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated content')));
    expect(hasTimeOffPin).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="gated"]')).toBeTruthy();
  });

  it('shows the SETUP screen when no PIN exists yet, and unlocks + calls setTimeOffPin on a matching 4-digit pair', async () => {
    hasTimeOffPin.mockResolvedValue(false);
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated content')));
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('Set a Time Off PIN');
    const inputs = [...container.querySelectorAll('input[type="password"]')];
    await act(async () => { setNativeValue(inputs[0], '1234'); setNativeValue(inputs[1], '1234'); });
    const submitBtn = [...container.querySelectorAll('button[type="submit"]')][0];
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(setTimeOffPin).toHaveBeenCalledWith('1234');
    expect(container.querySelector('[data-testid="gated"]')).toBeTruthy();
  });

  it('setup rejects mismatched PINs without calling setTimeOffPin', async () => {
    hasTimeOffPin.mockResolvedValue(false);
    const { container } = await mount(h(TimeOffPinGate, null, h('div', null, 'gated')));
    await act(async () => { await Promise.resolve(); });
    const inputs = [...container.querySelectorAll('input[type="password"]')];
    await act(async () => { setNativeValue(inputs[0], '1234'); setNativeValue(inputs[1], '9999'); });
    const submitBtn = [...container.querySelectorAll('button[type="submit"]')][0];
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(setTimeOffPin).not.toHaveBeenCalled();
    expect(container.textContent).toContain('do not match');
  });

  it('"Set this up later" skips setup and unlocks without calling setTimeOffPin', async () => {
    hasTimeOffPin.mockResolvedValue(false);
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated')));
    await act(async () => { await Promise.resolve(); });
    const skipBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Set this up later'));
    await act(async () => { skipBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(setTimeOffPin).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="gated"]')).toBeTruthy();
  });

  it('shows the ENTRY screen when a PIN already exists, and unlocks on a correct PIN', async () => {
    hasTimeOffPin.mockResolvedValue(true);
    verifyTimeOffPin.mockResolvedValue({ ok: true, locked: false, noPin: false });
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated')));
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('Enter your Time Off PIN');
    const input = container.querySelector('input[type="password"]');
    await act(async () => { setNativeValue(input, '4321'); });
    const submitBtn = container.querySelector('button[type="submit"]');
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(verifyTimeOffPin).toHaveBeenCalledWith('4321');
    expect(container.querySelector('[data-testid="gated"]')).toBeTruthy();
  });

  it('entry shows an error and does NOT unlock on an incorrect PIN', async () => {
    hasTimeOffPin.mockResolvedValue(true);
    verifyTimeOffPin.mockResolvedValue({ ok: false, locked: false, noPin: false });
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated')));
    await act(async () => { await Promise.resolve(); });
    const input = container.querySelector('input[type="password"]');
    await act(async () => { setNativeValue(input, '0000'); });
    const submitBtn = container.querySelector('button[type="submit"]');
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Incorrect PIN');
    expect(container.querySelector('[data-testid="gated"]')).toBeNull();
  });

  it('entry surfaces the lockout message distinctly from a plain wrong PIN', async () => {
    hasTimeOffPin.mockResolvedValue(true);
    verifyTimeOffPin.mockResolvedValue({ ok: false, locked: true, noPin: false });
    const { container } = await mount(h(TimeOffPinGate, null, h('div', null, 'gated')));
    await act(async () => { await Promise.resolve(); });
    const input = container.querySelector('input[type="password"]');
    await act(async () => { setNativeValue(input, '0000'); });
    const submitBtn = container.querySelector('button[type="submit"]');
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Too many attempts');
  });

  it('"Forgot PIN?" on the entry screen routes to setup — recovery via the already-valid app session, no second magic-link proof', async () => {
    hasTimeOffPin.mockResolvedValue(true);
    const { container } = await mount(h(TimeOffPinGate, null, h('div', { 'data-testid': 'gated' }, 'gated')));
    await act(async () => { await Promise.resolve(); });
    const forgotBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Forgot PIN?'));
    expect(forgotBtn).toBeTruthy();
    await act(async () => { forgotBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Set a Time Off PIN');
    const inputs = [...container.querySelectorAll('input[type="password"]')];
    await act(async () => { setNativeValue(inputs[0], '5555'); setNativeValue(inputs[1], '5555'); });
    const submitBtn = [...container.querySelectorAll('button[type="submit"]')][0];
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(setTimeOffPin).toHaveBeenCalledWith('5555');
    expect(container.querySelector('[data-testid="gated"]')).toBeTruthy();
  });
});
