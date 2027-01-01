// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: deny-reason prompt + Denied Requests report (owner ask, 2026-12-06: "need to add a
// text block to input a reason when denying a request please. needs to be logged and
// communicated to employee" + "also need to be able to see where i denied it in a report so it
// can be managed, undone or just reviewed").
//
// decideTimeOffRequest({id, status, comment}) in src/lib/supabase.js already wrote `comment`
// into the audit log and into the requester's notification detail -- no UI call site ever
// collected one. This covers the missing piece: all three places a request can be denied
// (ApprovalsTab, TeamCalendarTab's day drill-down, PersonDrilldownModal) now prompt for a reason
// via the shared DenyReasonModal before calling decide(), and the new Denied Requests report
// (AdminReportsTab's 'denials' section) surfaces who denied what and why, with an Undo action.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const decideTimeOffRequest = vi.fn().mockResolvedValue({ error: null });
const undoTimeOffDenial = vi.fn().mockResolvedValue({ error: null });
const loadTimeOffAuditLog = vi.fn().mockResolvedValue([]);

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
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
  undoTimeOffDenial: (...a) => undoTimeOffDenial(...a),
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
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAuditLog: (...a) => loadTimeOffAuditLog(...a),
  loadTimeOffDecisionLog: (...a) => loadTimeOffAuditLog(...a),
}));

import { ApprovalsTab, TeamCalendarTab, PersonDrilldownModal, AdminReportsTab } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

function typeInto(textarea, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  decideTimeOffRequest.mockClear();
  undoTimeOffDenial.mockClear();
  loadTimeOffAuditLog.mockClear();
  loadTimeOffAuditLog.mockResolvedValue([]);
});

describe('ApprovalsTab -- deny-reason prompt', () => {
  const requests = [
    { id: 'r1', personId: 'p1', status: 'pending', bucket: 'vacation', startDate: '2027-02-01', endDate: '2027-02-01', daysRequested: 1 },
  ];
  const profilesById = { p1: { name: 'Jamie Lee', role: 'gm' } };

  it('clicking Deny opens a reason prompt instead of denying immediately', async () => {
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver' }, requests, profilesById, onDecided: () => {},
    }));
    const denyBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
    await act(async () => { denyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Deny this request?');
    expect(container.querySelector('textarea')).toBeTruthy();
    expect(decideTimeOffRequest).not.toHaveBeenCalled();
  });

  it('typing a reason and confirming passes it through as comment', async () => {
    const onDecided = vi.fn();
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver' }, requests, profilesById, onDecided,
    }));
    const denyBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
    await act(async () => { denyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const textarea = container.querySelector('textarea');
    await act(async () => { typeInto(textarea, 'Blackout window conflict'); });
    const confirmBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Deny request');
    await act(async () => { confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).toHaveBeenCalledWith({ id: 'r1', status: 'denied', comment: 'Blackout window conflict' });
    expect(onDecided).toHaveBeenCalled();
  });

  it('a reason is required (owner, 2026-12-20): Deny request stays disabled until one is typed, and Cancel denies nothing', async () => {
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'approver' }, requests, profilesById, onDecided: () => {},
    }));
    const denyBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
    await act(async () => { denyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const cancelBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel');
    await act(async () => { cancelBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Deny this request?');

    const denyBtn2 = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
    await act(async () => { denyBtn2.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const confirmBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Deny request');
    expect(confirmBtn.disabled).toBe(true);
    await act(async () => { confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(decideTimeOffRequest).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Reason (required)');
    const ta = container.querySelector('textarea');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(ta, '   ');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...container.querySelectorAll('button')].find(b => b.textContent === 'Deny request').disabled).toBe(true);
  });
});

describe('TeamCalendarTab -- deny-reason prompt in day drill-down', () => {
  it('denying from the day modal opens the reason prompt and threads the comment to onDecided', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
      const requests = [
        { id: 'r9', personId: 'p9', status: 'pending', bucket: 'pto', startDate: '2026-12-10', endDate: '2026-12-10', daysRequested: 1 },
      ];
      const onDecided = vi.fn().mockResolvedValue(undefined);
      const { container } = await mount(h(TeamCalendarTab, {
        me: { id: 'approver' }, requests, blackouts: [], profilesById: { p9: { name: 'Taylor Ray', role: 'sm_am_dm' } },
        onOpenPerson: () => {}, onDecided,
      }));
      const day10 = [...container.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('10'));
      await act(async () => { day10.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const denyBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
      expect(denyBtn).toBeTruthy();
      await act(async () => { denyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const textarea = container.querySelector('textarea');
      await act(async () => { typeInto(textarea, 'Already short-staffed that day'); });
      const confirmBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Deny request');
      await act(async () => { confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(onDecided).toHaveBeenCalledWith('r9', 'denied', 'Already short-staffed that day');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PersonDrilldownModal -- deny-reason prompt', () => {
  const balances = [];
  const requests = [
    { id: 'r2', personId: 'p1', status: 'pending', bucket: 'vacation', startDate: '2027-01-05', endDate: '2027-01-05', daysRequested: 1 },
  ];

  it('denying from the request history opens the reason prompt and threads the comment to onDecide', async () => {
    const person = { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' };
    const onDecide = vi.fn().mockResolvedValue(undefined);
    const { container } = await mount(h(PersonDrilldownModal, {
      person, me: { id: 'approver' }, isAdmin: false, balances, requests, accountStatus: [], statusChanges: null,
      onClose: () => {}, onDecide,
    }));
    const denyBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Deny');
    await act(async () => { denyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Deny this request?');
    const textarea = container.querySelector('textarea');
    await act(async () => { typeInto(textarea, 'Not enough coverage'); });
    const confirmBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Deny request');
    await act(async () => { confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onDecide).toHaveBeenCalledWith('r2', 'denied', 'Not enough coverage');
  });
});

describe('AdminReportsTab -- Denied Requests report', () => {
  const roster = [
    { personId: 'p1', name: 'Jamie Lee', role: 'gm' },
    { personId: 'approver1', name: 'Morgan Admin', role: 'admin' },
  ];
  const requests = [
    { id: 'r3', personId: 'p1', status: 'denied', bucket: 'vacation', startDate: '2026-11-01', endDate: '2026-11-02', daysRequested: 2, decidedAt: '2026-11-01T12:00:00Z' },
    { id: 'r4', personId: 'p1', status: 'approved', bucket: 'pto', startDate: '2026-11-10', endDate: '2026-11-10', daysRequested: 1 },
  ];
  const balances = [];
  const policies = { carryoverRule: 'unlimited_carryover' };

  it('shows a live denied-count on the sub-nav and lists denied requests with their reason + who denied them', async () => {
    loadTimeOffAuditLog.mockResolvedValue([
      { id: 'a1', actorId: 'approver1', action: 'request.deny', targetType: 'time_off_requests', targetId: 'r3', before: { status: 'pending' }, after: { status: 'denied', comment: 'Blackout window' }, createdAt: '2026-11-01T12:00:00Z' },
    ]);
    const { container } = await mount(h(AdminReportsTab, {
      balances, policies, roster, me: { id: 'approver1', role: 'admin' }, requests, onChanged: () => {},
    }));
    expect(container.textContent).toContain('Denied Requests · 1');
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Denied Requests'));
    await act(async () => { tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Let the async loadTimeOffAuditLog() effect resolve.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('Jamie Lee');
    expect(container.textContent).toContain('Blackout window');
    expect(container.textContent).toContain('Morgan Admin');
    expect(container.textContent).not.toContain('No denied requests on file.');
  });

  it('shows "No reason was given." when the deny had no comment, and never shows the approved request', async () => {
    loadTimeOffAuditLog.mockResolvedValue([
      { id: 'a1', actorId: 'approver1', action: 'request.deny', targetType: 'time_off_requests', targetId: 'r3', before: { status: 'pending' }, after: { status: 'denied', comment: null }, createdAt: '2026-11-01T12:00:00Z' },
    ]);
    const { container } = await mount(h(AdminReportsTab, {
      balances, policies, roster, me: { id: 'approver1', role: 'admin' }, requests, onChanged: () => {},
    }));
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Denied Requests'));
    await act(async () => { tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('No reason was given.');
    // r4 (approved, bucket 'pto') never rendered here -- checked by the exact row text this
    // report would print for it ('Jamie Lee · PTO'), not a bare 'PTO' substring: the Reports
    // sub-nav's own "PTO Summary" tab label (added 2026-12-08, see
    // memory/finding-pto-comprehensive-report-2026-12-08.md) legitimately contains that
    // substring everywhere in this panel, regardless of which section is active.
    expect(container.textContent).not.toContain('Jamie Lee · PTO');
  });

  it('"Undo (reopen)" asks for confirmation, then calls undoTimeOffDenial and onChanged', async () => {
    loadTimeOffAuditLog.mockResolvedValue([]);
    const onChanged = vi.fn();
    const { container } = await mount(h(AdminReportsTab, {
      balances, policies, roster, me: { id: 'approver1', role: 'admin' }, requests, onChanged,
    }));
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Denied Requests'));
    await act(async () => { tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const undoBtn = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Undo'));
    expect(undoBtn).toBeTruthy();
    await act(async () => { undoBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Reopen this request?');
    const reopenBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Reopen request');
    await act(async () => { reopenBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(undoTimeOffDenial).toHaveBeenCalledWith({ id: 'r3', note: undefined });
    expect(onChanged).toHaveBeenCalled();
  });
});
