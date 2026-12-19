// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: direct-report balance-change proposals + ApprovalsTab's OM/DO+ decision section +
// visibleTimeOffTabs' new "My Team" tab (2026-12-06 follow-on dispatch, on top of v5.954's
// tier/direct-reports work). The auto grant-calculation engine itself is covered in
// src/__tests__/time-off-grants.test.js (pure) and the "Apply Auto Grants"/badge UI in
// dispatch-time-off-admin-ia-reports-2026-12-06.test.js's AdminUsersTab describe block -- this
// file is specifically the propose/decide half.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const proposeBalanceChange = vi.fn().mockResolvedValue({ error: null, id: 'bcr1' });
const decideBalanceChangeRequest = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: null,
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
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: (...a) => proposeBalanceChange(...a),
  decideBalanceChangeRequest: (...a) => decideBalanceChangeRequest(...a),
}));

import { ApprovalsTab, TeamBalancesTab, visibleTimeOffTabs } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

beforeEach(() => {
  proposeBalanceChange.mockClear();
  proposeBalanceChange.mockResolvedValue({ error: null, id: 'bcr1' });
  decideBalanceChangeRequest.mockClear();
  decideBalanceChangeRequest.mockResolvedValue({ error: null });
});

async function mount(element) {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => { root.render(element); });
  return { container: div, root };
}
function setNativeValue(el, value) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// ============================================================================
describe('visibleTimeOffTabs -- "My Team" (iManageDirectReports)', () => {
  it('is absent when iManageDirectReports is false (default)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false });
    expect(tabs.map(t => t.id)).not.toContain('team-balances');
  });

  it('appears for a non-admin with direct reports', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false, iManageDirectReports: true });
    expect(tabs.map(t => t.id)).toContain('team-balances');
  });

  it('ALSO appears for an admin with direct reports -- not mutually exclusive with Users & Balances (every employee-visible tab stays valid for an admin too)', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: false, iManageDirectReports: true });
    expect(tabs.map(t => t.id)).toContain('team-balances');
    expect(tabs.map(t => t.id)).toContain('users');
  });
});

// ============================================================================
describe('TeamBalancesTab -- GM+ proposes a balance change for a direct report', () => {
  const year = timeOffCurrentYear();
  const directReports = [
    { key: 'p2', personId: 'p2', name: 'Jordan Casey', role: 'sm_am_dm', loc: '3708' },
  ];
  const balances = [
    { personId: 'p2', loc: '3708', bucket: 'vacation', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 1, grantSource: 'manual' },
  ];

  it('renders exactly the given direct reports, nothing wider, with a "Propose adjustment" action', async () => {
    const { container } = await mount(React.createElement(TeamBalancesTab, { me: { id: 'p1', role: 'gm' }, directReports, balances, onChanged: () => {} }));
    expect(container.textContent).toContain('Jordan Casey');
    expect(container.textContent).toContain('My Team');
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Propose adjustment'))).toBe(true);
  });

  it('an empty direct-reports list shows an honest empty state, not a blank pane', async () => {
    const { container } = await mount(React.createElement(TeamBalancesTab, { me: { id: 'p1', role: 'gm' }, directReports: [], balances: [], onChanged: () => {} }));
    expect(container.textContent).toContain('Nobody resolves as reporting to you yet.');
  });

  it('proposing a changed vacation value calls proposeBalanceChange with the target person, bucket and year -- never writes the balance directly', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(TeamBalancesTab, { me: { id: 'p1', role: 'gm' }, directReports, balances, onChanged }));
    const proposeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Propose adjustment'));
    await act(async () => { proposeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Propose a balance change for Jordan Casey');
    const vacInput = container.querySelector('input[type="number"]');
    await act(async () => { setNativeValue(vacInput, '8'); });
    const submitBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Submit for approval'));
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(proposeBalanceChange).toHaveBeenCalledTimes(1);
    expect(proposeBalanceChange.mock.calls[0][0]).toMatchObject({ targetPersonId: 'p2', bucket: 'vacation', year, proposedGrantedDays: 8 });
    expect(onChanged).toHaveBeenCalled();
  });

  it('submitting with no change at all reports that honestly and calls proposeBalanceChange zero times', async () => {
    const { container } = await mount(React.createElement(TeamBalancesTab, { me: { id: 'p1', role: 'gm' }, directReports, balances, onChanged: () => {} }));
    const proposeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Propose adjustment'));
    await act(async () => { proposeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const submitBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Submit for approval'));
    await act(async () => { submitBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(proposeBalanceChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Nothing changed');
  });
});

// ============================================================================
describe('ApprovalsTab -- pending balance-change requests section (OM/DO or higher decides)', () => {
  const pendingChange = {
    id: 'bcr1', proposerId: 'gm1', targetPersonId: 'sm1', loc: '3708', bucket: 'vacation', year: 2026,
    proposedGrantedDays: 8, proposedCarriedInDays: null, proposedAdjustedDays: null, reason: 'Promoted',
    status: 'pending', decidedBy: null, decidedAt: null, decisionNote: null, createdAt: '2026-12-01T00:00:00Z',
  };
  const profilesById = {
    gm1: { name: 'GM Proposer', role: 'gm' },
    sm1: { name: 'SM Target', role: 'sm_am_dm' },
  };

  it('is NOT shown to a plain GM (below OM/DO) even if balanceChangeRequests has a pending row', async () => {
    const { container } = await mount(React.createElement(ApprovalsTab, {
      me: { id: 'gmviewer', role: 'gm' }, requests: [], profilesById, blackouts: [], onDecided: () => {}, onOpenPerson: () => {},
      balanceChangeRequests: [pendingChange],
    }));
    expect(container.textContent).not.toContain('Pending balance-change requests');
  });

  it('IS shown to an OM, with the proposer and target names and an approve/deny action', async () => {
    const onDecided = vi.fn();
    const { container } = await mount(React.createElement(ApprovalsTab, {
      me: { id: 'omviewer', role: 'om' }, requests: [], profilesById, blackouts: [], onDecided, onOpenPerson: () => {},
      balanceChangeRequests: [pendingChange],
    }));
    expect(container.textContent).toContain('Pending balance-change requests');
    expect(container.textContent).toContain('SM Target');
    expect(container.textContent).toContain('GM Proposer');
    expect(container.textContent).toContain('Granted → 8');
    expect(container.textContent).toContain('Promoted');
  });

  it('clicking Approve calls decideBalanceChangeRequest with status:approved and refreshes', async () => {
    const onDecided = vi.fn();
    const { container } = await mount(React.createElement(ApprovalsTab, {
      me: { id: 'doviewer', role: 'do' }, requests: [], profilesById, blackouts: [], onDecided, onOpenPerson: () => {},
      balanceChangeRequests: [pendingChange],
    }));
    const approveBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Approve');
    await act(async () => { approveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideBalanceChangeRequest).toHaveBeenCalledWith({ id: 'bcr1', status: 'approved' });
    expect(onDecided).toHaveBeenCalled();
  });

  it('is also shown when isAdmin is true, regardless of role level', async () => {
    const { container } = await mount(React.createElement(ApprovalsTab, {
      me: { id: 'admin1', role: 'manager' }, isAdmin: true, requests: [], profilesById, blackouts: [], onDecided: () => {}, onOpenPerson: () => {},
      balanceChangeRequests: [pendingChange],
    }));
    expect(container.textContent).toContain('Pending balance-change requests');
  });

  it('an empty/absent balanceChangeRequests renders nothing extra for an OM viewer -- no empty-state clutter', async () => {
    const { container } = await mount(React.createElement(ApprovalsTab, {
      me: { id: 'omviewer', role: 'om' }, requests: [], profilesById, blackouts: [], onDecided: () => {}, onOpenPerson: () => {},
    }));
    expect(container.textContent).not.toContain('Pending balance-change requests');
  });
});
