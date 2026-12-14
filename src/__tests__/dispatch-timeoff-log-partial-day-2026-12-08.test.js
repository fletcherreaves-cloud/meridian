// @vitest-environment happy-dom
// @ts-nocheck
// "Log Partial Day" (owner ask, 2026-12-08: fractional/half-day time off, admin-only; self-
// service stays whole-day-only). Renders the REAL AdminUsersTab -> LogPartialDayModal chain
// (this repo's "verification must touch the call site" standing rule) -- a test that only
// called isValidPartialDays() directly would still pass unchanged if the button or modal were
// never wired up. Mock shape borrowed from dispatch-force-fresh-login-2026-12-08.test.js.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const submitTimeOffRequest = vi.fn().mockResolvedValue({ error: null, id: 'r1' });
const decideTimeOffRequest = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: {}, from: vi.fn() },
  adminForceRelogin: vi.fn().mockResolvedValue({ error: null }),
  hasTimeOffPin: vi.fn().mockResolvedValue(false),
  setTimeOffPin: vi.fn().mockResolvedValue({ error: null }),
  verifyTimeOffPin: vi.fn().mockResolvedValue({ ok: false, locked: false, noPin: false }),
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn().mockResolvedValue([]),
  submitTimeOffRequest: (...a) => submitTimeOffRequest(...a),
  decideTimeOffRequest: (...a) => decideTimeOffRequest(...a),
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

import { AdminUsersTab } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  submitTimeOffRequest.mockClear().mockResolvedValue({ error: null, id: 'r1' });
  decideTimeOffRequest.mockClear().mockResolvedValue({ error: null });
});

const roster = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both' }];
const baseProps = {
  roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
  statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
  me: { id: 'admin1', role: 'admin', name: 'The Admin' },
};

describe('AdminUsersTab — "Log Partial Day" (fractional time off, admin-only)', () => {
  it('renders a "½ Day" action next to Adjust for a real person row', async () => {
    const { container } = await mount(h(AdminUsersTab, baseProps));
    expect([...container.querySelectorAll('button')].some(b => b.textContent === '½ Day')).toBe(true);
  });

  it('opens a modal with Bucket/Date/Days fields, and submits a real approved request for a valid fraction', async () => {
    const { container } = await mount(h(AdminUsersTab, baseProps));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '½ Day');
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Log Partial Day');
    const daysInput = container.querySelector('input[type="number"][step="0.25"]');
    expect(daysInput, 'days input not found').toBeTruthy();
    setInputValue(daysInput, '0.5');

    const submitBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Log entry');
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(submitTimeOffRequest).toHaveBeenCalledTimes(1);
    const call = submitTimeOffRequest.mock.calls[0][0];
    expect(call.personId).toBe('p1');
    expect(call.bucket).toBe('vacation');
    expect(call.daysRequested).toBe(0.5);
    expect(call.startDate).toBe(call.endDate); // single day, same convention as a holiday entry
    expect(decideTimeOffRequest).toHaveBeenCalledWith({ id: 'r1', status: 'approved' });
  });

  it('only offers vacation/pto in the bucket select -- holiday is excluded (owner-confirmed, 2026-12-08)', async () => {
    const { container } = await mount(h(AdminUsersTab, baseProps));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '½ Day');
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const select = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'vacation'));
    expect(select, 'bucket select not found').toBeTruthy();
    const values = [...select.options].map(o => o.value);
    expect(values).toEqual(['vacation', 'pto']);
    expect(values).not.toContain('holiday');
  });

  it('rejects a non-quarter-day amount client-side, never calling submitTimeOffRequest', async () => {
    const { container } = await mount(h(AdminUsersTab, baseProps));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '½ Day');
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const daysInput = container.querySelector('input[type="number"][step="0.25"]');
    setInputValue(daysInput, '0.33');

    const submitBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Log entry');
    expect(submitBtn.disabled).toBe(true);
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(submitTimeOffRequest).not.toHaveBeenCalled();
  });

  it('surfaces an honest failure rather than silently closing on an error', async () => {
    submitTimeOffRequest.mockResolvedValueOnce({ error: 'balance insufficient', id: null });
    const { container } = await mount(h(AdminUsersTab, baseProps));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '½ Day');
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const daysInput = container.querySelector('input[type="number"][step="0.25"]');
    setInputValue(daysInput, '0.5');
    const submitBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Log entry');
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Could not log: balance insufficient');
    expect(decideTimeOffRequest).not.toHaveBeenCalled();
  });
});
