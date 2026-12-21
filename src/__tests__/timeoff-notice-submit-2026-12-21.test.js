// @vitest-environment happy-dom
// @ts-nocheck
// Submit wiring for the richer approver notice (owner, 2026-12-21). Harness copied from the Request Time Off dates test.
// Request Time Off dates (owner phone test, 2026-12-21): Start Jan 21 2027 sat next to an End of Dec 22 2026, and the End
// box ran past the card edge. End now follows Start when it is empty or earlier, carries min=Start, and both boxes can shrink.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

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
}));

import { RequestTab } from '../views/time-off.js';
import { notifyTimeOffEvent } from '../lib/supabase.js';
import { timeOffCurrentYear } from '../engine/time-off.js';
const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container); await act(async () => { root.render(el); }); return { container };
}
const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
async function type(el, v) { await act(async () => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); }
async function open() {
  const y = timeOffCurrentYear();
  const balances = [{ personId: 'me', bucket: 'vacation', year: y, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 }];
  const { container } = await mount(h(RequestTab, { me: { id: 'me', name: 'Test User', accessible_locs: ['0003708'] },
    balances, requests: [{ id: 'old', personId: 'me', bucket: 'vacation', startDate: `${y + 1}-11-02`, endDate: `${y + 1}-11-03`, status: 'approved' }], blackouts: [], routing: [{ id: 'r1', loc: null, personId: 'me', stepOrder: 1, approverPersonId: 'boss' }], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
  await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return { container, y, start: container.querySelector('[data-req-start]'), end: () => container.querySelector('[data-req-end]') };
}

describe('Submitting tells the approver the balance and other time off', () => {
  it('the notice detail carries type, balance now and after, and other upcoming time off', async () => {
    const { container, start, y } = await open();
    await type(start, `${y}-06-10`);
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Submit request');
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(notifyTimeOffEvent).toHaveBeenCalled();
    const arg = notifyTimeOffEvent.mock.calls.at(-1)[0];
    expect(arg.userId).toBe('boss');
    expect(arg.detail).toContain('Test User');
    expect(arg.detail).toContain('Vacation: Jun 10');
    expect(arg.detail).toContain('Vacation balance: 10.0 days now, 9.0 days if approved');
    expect(arg.detail).toContain('Also on file: Vacation Nov 2 – Nov 3');
  });
});
