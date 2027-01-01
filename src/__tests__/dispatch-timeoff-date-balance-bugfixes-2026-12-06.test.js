// @vitest-environment happy-dom
// @ts-nocheck
// Two owner-reported bugs (live screenshot evidence), 2026-12-06.
//
// 1. Team Calendar date off-by-one: requested Dec 15, the day cell correctly showed the request
//    under "15", but clicking it opened a modal titled "Monday, December 14, 2026" and the
//    request row inside it read "Dec 14, 2026 - Dec 14, 2026". Root cause: both fmtDate() and the
//    day-click modal's title built a UTC-midnight Date from a date-only string
//    (`iso + 'T00:00:00Z'`) then formatted it with .toLocaleDateString() and NO `timeZone` option
//    -- which renders in the test runner's (and every US user's) LOCAL zone. For any zone west of
//    UTC, UTC midnight on the 15th is still the evening of the 14th locally. Forces
//    TZ='America/Chicago' (Oklahoma/Florida are both behind UTC) before any Date is constructed,
//    same established convention as dispatch-utc-date-sweep-2026-11-12.test.js and siblings --
//    without it, this exact bug is invisible in a UTC test environment.
// 2. No balance available for a bucket still let the request through: `afterApproval` was
//    already computed and shown in red when negative, but submit() never checked it.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => { process.env.TZ = 'America/Chicago'; });
afterAll(() => { process.env.TZ = ORIGINAL_TZ; });

const submitTimeOffRequest = vi.fn().mockResolvedValue({ error: null, id: 'r1' });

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
  submitTimeOffRequest: (...a) => submitTimeOffRequest(...a),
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
}));

import { TeamCalendarTab, RequestTab } from '../views/time-off.js';

const h = React.createElement;

// Both RequestTab's request modal and TeamCalendarTab's day modal portal to document.body (same
// reasoning as this repo's other portal-based modals -- see eom-count-notification-bell.test.js's
// own comment on why). Without unmounting between tests, a previous test's portaled DOM stays
// live and a later test's document-wide query can match ITS stale elements instead of the new
// test's own -- exactly the trap that comment documents.
let roots = [];
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  roots.push({ root, container });
  return { container, root };
}
afterEach(async () => {
  for (const { root, container } of roots) { await act(async () => { root.unmount(); }); container.remove(); }
  roots = [];
});

// The fixtures below are December 2026 dates, so the clock is pinned to the month they were written in.
// Without this the calendar opens on the real month and every one of these went red on 2027-01-01.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T18:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

describe('TeamCalendarTab -- date off-by-one fix (owner report)', () => {
  it('clicking the Dec 15 cell opens a modal titled Dec 15, not Dec 14, and shows the request as Dec 15', async () => {
    const requests = [{ id: 'r1', personId: 'p1', status: 'pending', bucket: 'vacation', startDate: '2026-12-15', endDate: '2026-12-15', createdAt: '2026-12-06T00:00:00Z' }];
    const profilesById = { p1: { name: 'fletcher.reaves', role: 'owner' } };
    const { container } = await mount(h(TeamCalendarTab, { me: { id: 'me' }, requests, blackouts: [], profilesById, onOpenPerson: () => {}, onDecided: async () => {} }));
    const cell15 = [...container.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('15') && b.textContent.includes('fletcher'));
    expect(cell15).toBeTruthy();
    await act(async () => { cell15.click(); });
    expect(document.body.textContent).toContain('December 15, 2026');
    expect(document.body.textContent).not.toContain('December 14, 2026');
    expect(document.body.textContent).toContain('Dec 15, 2026');
    expect(document.body.textContent).not.toContain('Dec 14, 2026');
  });
});

describe('RequestTab -- blocks submitting over an insufficient balance (owner report)', () => {
  const me = { id: 'me', name: 'Test Person', role: 'manager', accessible_locs: ['0003708'] };
  it('disables Submit and refuses to call submitTimeOffRequest when the request exceeds available balance', async () => {
    const balances = [{ personId: 'me', loc: '3708', bucket: 'vacation', year: new Date().getFullYear(), grantedDays: 0, carriedInDays: 0, adjustedDays: 0, usedDays: 0 }];
    const { container } = await mount(h(RequestTab, { me, balances, policies: null, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
    await act(async () => { openBtn.click(); });
    const dateInputs = [...document.querySelectorAll('input[type="date"]')];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(dateInputs[0], '2026-12-20'); dateInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(dateInputs[1], '2026-12-20'); dateInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Not enough balance') || b.textContent === 'Submit request');
    expect(submitBtn.textContent).toContain('Not enough balance');
    expect(submitBtn.disabled).toBe(true);
    await act(async () => { submitBtn.click(); });
    expect(submitTimeOffRequest).not.toHaveBeenCalled();
  });

  it('still allows submitting a request that fits within the available balance', async () => {
    const balances = [{ personId: 'me', loc: '3708', bucket: 'vacation', year: new Date().getFullYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 }];
    const { container } = await mount(h(RequestTab, { me, balances, policies: null, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
    await act(async () => { openBtn.click(); });
    const dateInputs = [...document.querySelectorAll('input[type="date"]')];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(dateInputs[0], '2026-12-20'); dateInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(dateInputs[1], '2026-12-20'); dateInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Submit request');
    expect(submitBtn).toBeTruthy();
    expect(submitBtn.disabled).toBe(false);
    await act(async () => { submitBtn.click(); });
    expect(submitTimeOffRequest).toHaveBeenCalled();
  });
});
