// @vitest-environment happy-dom
// @ts-nocheck
// ── Time Off stability audit (owner ask, 2026-12-09: "pressure test and stress test... give
// go/no-go recommendations") -- covers one real, in-scope bug this audit found: the balance-floor
// trigger (enforce_time_off_balance(), schema-time-off.sql) correctly RAISEs when a decision would
// overdraw a balance (owner's own rule: "No, they can not [go negative]. The balance is the
// balance."), and decideTimeOffRequest() correctly surfaces that as {error}, but every UI call
// site that ACTS on a decision (ApprovalsTab's decide()/overrideApprove(), and the TeamCalendarTab/
// PersonDrilldownModal onDecided/onDecide wiring one level up in TimeOffPanel) discarded that
// {error} entirely before this fix. The approver saw the busy spinner clear and the request
// reappear in their own pending list (onDecided -> loadAll() re-fetches the real, unchanged state)
// with zero indication their click did nothing -- indistinguishable from a UI bug, at real scale
// (two overlapping requests for the same person, the second now correctly refused on approval).
// Full writeup: memory/finding-timeoff-stability-audit-2026-12-09.md.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const decideTimeOffRequest = vi.fn();
const writeTimeOffAuditLog = vi.fn().mockResolvedValue(undefined);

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
  decideTimeOffRequest: (...a) => decideTimeOffRequest(...a),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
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
  writeTimeOffAuditLog: (...a) => writeTimeOffAuditLog(...a),
  saveTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
}));

import { ApprovalsTab } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

// happy-dom has no window.alert implementation at all (not merely a no-op) -- vi.spyOn() needs an
// existing function to wrap, so this assigns one directly rather than spying on undefined.
beforeEach(() => {
  decideTimeOffRequest.mockReset();
  writeTimeOffAuditLog.mockClear();
  window.alert = vi.fn();
});

describe('ApprovalsTab -- a balance-floor refusal from decideTimeOffRequest must reach the approver', () => {
  const requests = [
    { id: 'r1', personId: 'p1', status: 'pending', bucket: 'pto', startDate: '2027-02-01', endDate: '2027-02-01', daysRequested: 1 },
  ];
  const profilesById = { p1: { name: 'Jamie Lee', role: 'gm' } };

  it('Approve: an {error} from decideTimeOffRequest is shown via alert(), not silently dropped', async () => {
    decideTimeOffRequest.mockResolvedValue({ error: 'Insufficient pto balance: 0 available, 1 requested' });
    const alertSpy = window.alert;
    const onDecided = vi.fn();
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver', role: 'admin' }, requests, profilesById, onDecided,
    }));
    const approveBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Approve');
    await act(async () => { approveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).toHaveBeenCalledWith({ id: 'r1', status: 'approved', comment: undefined, overrideBucket: undefined });
    expect(alertSpy).toHaveBeenCalledWith('Insufficient pto balance: 0 available, 1 requested');
    // onDecided must still fire -- the caller's loadAll() is what shows the approver the request
    // is genuinely still pending, rather than leaving the stale pre-click list on screen.
    expect(onDecided).toHaveBeenCalledWith('r1', 'approved');
  });

  it('Approve: a real success never calls alert()', async () => {
    decideTimeOffRequest.mockResolvedValue({ error: null });
    const alertSpy = window.alert;
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver', role: 'admin' }, requests, profilesById, onDecided: vi.fn(),
    }));
    const approveBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Approve');
    await act(async () => { approveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('Override & Approve (blackout bypass): a refusal is surfaced AND the audit log is skipped -- nothing was actually overridden', async () => {
    decideTimeOffRequest.mockResolvedValue({ error: 'Insufficient pto balance: 0 available, 1 requested' });
    const alertSpy = window.alert;
    const blackoutRequests = [
      { id: 'r2', personId: 'p1', status: 'pending', bucket: 'pto', startDate: '2027-03-01', endDate: '2027-03-01', daysRequested: 1, loc: '3708' },
    ];
    const blackouts = [{ id: 'b1', loc: '3708', startDate: '2027-03-01', endDate: '2027-03-01', reason: 'Spring Break', overridePersonIds: ['approver'] }];
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver', role: 'admin' }, requests: blackoutRequests, profilesById, blackouts, onDecided: vi.fn(),
    }));
    expect(container.textContent).toContain('These dates are blacked out (Spring Break)');
    const overrideBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Override & Approve');
    expect(overrideBtn).toBeTruthy();
    await act(async () => { overrideBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(alertSpy).toHaveBeenCalledWith('Insufficient pto balance: 0 available, 1 requested');
    expect(writeTimeOffAuditLog).not.toHaveBeenCalled();
  });

  it('Override & Approve: a real success writes the override audit entry as before', async () => {
    decideTimeOffRequest.mockResolvedValue({ error: null });
    const blackoutRequests = [
      { id: 'r3', personId: 'p1', status: 'pending', bucket: 'pto', startDate: '2027-03-01', endDate: '2027-03-01', daysRequested: 1, loc: '3708' },
    ];
    const blackouts = [{ id: 'b1', loc: '3708', startDate: '2027-03-01', endDate: '2027-03-01', reason: 'Spring Break', overridePersonIds: ['approver'] }];
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver', role: 'admin' }, requests: blackoutRequests, profilesById, blackouts, onDecided: vi.fn(),
    }));
    const overrideBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Override & Approve');
    await act(async () => { overrideBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(writeTimeOffAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'request.override_approve', targetId: 'r3' }));
  });
});
