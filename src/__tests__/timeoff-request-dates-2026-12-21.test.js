// @vitest-environment happy-dom
// @ts-nocheck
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
    balances, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} }));
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
  await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return { container, y, start: container.querySelector('[data-req-start]'), end: () => container.querySelector('[data-req-end]') };
}

describe('Request Time Off: End follows Start', () => {
  // Also the owner's second report: "If approved" only appeared after tapping Holiday and back, because End was empty
  // (iOS shows today's date in an empty date box) until Holiday pinned it to Start.
  it('an empty End takes the Start date, so the If approved preview appears straight away', async () => {
    const { container, start, end, y } = await open();
    await type(start, `${y}-01-21`);
    expect(end().value).toBe(`${y}-01-21`);
    expect(end().getAttribute('min')).toBe(`${y}-01-21`);
    expect(container.textContent).toMatch(/requested/);
  });
  it('an End earlier than a new Start moves up to it; a later End is kept', async () => {
    const { start, end, y } = await open();
    await type(start, `${y}-03-02`);
    await type(end(), `${y}-03-06`);
    await type(start, `${y}-03-04`);
    expect(end().value).toBe(`${y}-03-06`);
    await type(start, `${y}-03-10`);
    expect(end().value).toBe(`${y}-03-10`);
  });
  it('both date boxes can shrink inside the two-column row', async () => {
    const { start, end } = await open();
    for (const el of [start, end(), end().parentElement]) expect(el.style.minWidth).toMatch(/^0(px)?$/);
  });
});
