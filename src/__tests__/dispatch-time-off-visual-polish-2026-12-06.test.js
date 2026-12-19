// @vitest-environment happy-dom
// @ts-nocheck
// Time Off visual-polish pass (2026-12-06) -- see memory/plan-visual-design-language-2026-12-06.md
// and memory/project-time-off-system.md for the full writeup of what got this treatment.
//
// Covers:
//   1. A REAL BUG found and fixed in this pass: `Banner` used to be written as a genuine React
//      component (destructuring `children` off its props object) but every call site in this file
//      invoked it as a plain (props, ...children) helper, same convention as `card()`/`div()` --
//      so `children` was always undefined and every banner in this panel rendered as an empty
//      colored box with no message. Measured directly in a running dev server before this fix
//      (the DOM had zero banner text anywhere in the panel). This is a straight regression test:
//      it would fail against the pre-fix signature.
//   2. blackoutOverrideInfo() -- the pure gating function behind ApprovalsTab's "Override &
//      Approve" treatment: whether a pending request's dates fall in a blackout window, whether
//      THIS viewer is senior enough to override it, and who else is off the same dates (read off
//      data already loaded, never a new query).
//   3. Render-level proof (not just the pure helper in isolation) that ApprovalsTab's KPI row and
//      blackout treatment actually reach the screen for a synthetic dataset -- same "would this
//      survive a revert of the wiring, not just the engine" bar this repo's Dev Rules ask for.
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

import { Banner, ApprovalsTab, RequestTab, blackoutOverrideInfo } from '../views/time-off.js';
import { thisWeek, dKey } from '../utils/date.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

describe('Banner (regression -- it used to render with no text at all)', () => {
  it('renders its message text, called the same (props, ...children) way every call site in this file uses', async () => {
    const { container } = await mount(Banner({ tone: 'warn' }, 'a real message that must appear'));
    expect(container.textContent).toContain('a real message that must appear');
  });

  it('still renders correctly when invoked the "proper" React way via h(Banner, ...)', async () => {
    const { container } = await mount(h(Banner, { tone: 'crit' }, 'critical text'));
    expect(container.textContent).toContain('critical text');
  });
});

describe('blackoutOverrideInfo', () => {
  const request = { id: 'req-1', loc: '3708', startDate: '2026-12-10', endDate: '2026-12-12' };

  it('returns null when the dates do not fall in any blackout window', () => {
    const out = blackoutOverrideInfo({ request, blackouts: [{ loc: '3708', startDate: '2026-01-01', endDate: '2026-01-05', requiresLevel: null }], requests: [], profilesById: {}, myLevel: 1 });
    expect(out).toBeNull();
  });

  it('requiresLevel===null (no override allowed, period) never offers an override regardless of seniority', () => {
    const out = blackoutOverrideInfo({ request, blackouts: [{ loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: null }], requests: [], profilesById: {}, myLevel: 1 });
    expect(out.canOverride).toBe(false);
  });

  it('a viewer senior enough (numerically at or below requiresLevel) CAN override', () => {
    // requiresLevel 3 ('do' and above); myLevel 3 ('do' itself) qualifies.
    const out = blackoutOverrideInfo({ request, blackouts: [{ loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: 3, reason: 'holiday lock' }], requests: [], profilesById: {}, myLevel: 3 });
    expect(out.canOverride).toBe(true);
    expect(out.conflicts[0].reason).toBe('holiday lock');
  });

  it('a viewer NOT senior enough (numerically above requiresLevel) cannot override', () => {
    // requiresLevel 3; myLevel 6 ('gm') is less senior (higher number) -- no override.
    const out = blackoutOverrideInfo({ request, blackouts: [{ loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: 3 }], requests: [], profilesById: {}, myLevel: 6 });
    expect(out.canOverride).toBe(false);
  });

  it('lists who else is off the same dates at the same store, excluding the request itself and other stores', () => {
    const requests = [
      request,
      { id: 'req-2', personId: 'p2', loc: '3708', startDate: '2026-12-11', endDate: '2026-12-11', status: 'approved' },
      { id: 'req-3', personId: 'p3', loc: '3708', startDate: '2026-01-01', endDate: '2026-01-02', status: 'approved' }, // no date overlap
      { id: 'req-4', personId: 'p4', loc: '9999', startDate: '2026-12-11', endDate: '2026-12-11', status: 'approved' }, // different store
      { id: 'req-5', personId: 'p5', loc: '3708', startDate: '2026-12-11', endDate: '2026-12-11', status: 'denied' }, // denied, excluded
    ];
    const profilesById = { p2: { name: 'Jordan Rivera' }, p3: { name: 'Should Not Appear' }, p4: { name: 'Also Should Not Appear' }, p5: { name: 'Denied Person' } };
    const out = blackoutOverrideInfo({ request, blackouts: [{ loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: null }], requests, profilesById, myLevel: 1 });
    expect(out.others).toEqual(['Jordan Rivera']);
  });
});

describe('ApprovalsTab render -- KPI row and blackout treatment actually reach the screen', () => {
  const week = thisWeek();
  const inWeekStart = dKey(week.s);

  it('shows real Pending approvals / Off this week counts computed from the requests already loaded', async () => {
    const requests = [
      { id: 'a', personId: 'p1', status: 'pending', loc: '3708', startDate: '2026-12-10', endDate: '2026-12-11', daysRequested: 2, bucket: 'vacation' },
      { id: 'b', personId: 'p2', status: 'approved', loc: '3708', startDate: inWeekStart, endDate: inWeekStart, daysRequested: 1, bucket: 'pto' },
    ];
    const { container } = await mount(h(ApprovalsTab, {
      me: { id: 'me', role: 'gm' }, requests, profilesById: { p1: { name: 'A Person' } }, blackouts: [], onDecided: () => {},
    }));
    expect(container.textContent).toContain('Pending approvals');
    expect(container.textContent).toContain('Off this week');
    // 1 pending (not the requester's own), 1 approved request overlapping this week.
    const numbers = [...container.querySelectorAll('div')].map(d => d.textContent).filter(t => /^\d+$/.test(t));
    expect(numbers).toContain('1');
  });

  it('shows the blackout banner + "Override & Approve" for a senior-enough viewer, and the "also off" names', async () => {
    const requests = [
      { id: 'req-1', personId: 'p1', status: 'pending', loc: '3708', startDate: '2026-12-10', endDate: '2026-12-12', daysRequested: 3, bucket: 'vacation' },
      { id: 'req-2', personId: 'p2', status: 'approved', loc: '3708', startDate: '2026-12-11', endDate: '2026-12-11', daysRequested: 1, bucket: 'pto' },
    ];
    const blackouts = [{ id: 'bo1', loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: 3, reason: 'Christmas blackout' }];
    const profilesById = { p1: { name: 'Requester One', role: 'gm' }, p2: { name: 'Teammate Two' } };
    const { container } = await mount(h(ApprovalsTab, { me: { id: 'me', role: 'do' }, requests, profilesById, blackouts, onDecided: () => {} }));
    expect(container.textContent).toContain('Christmas blackout');
    expect(container.textContent).toContain('Teammate Two');
    expect(container.textContent).toContain('Override & Approve');
  });

  it('shows "not senior enough" messaging instead of an override button for a junior viewer', async () => {
    const requests = [{ id: 'req-1', personId: 'p1', status: 'pending', loc: '3708', startDate: '2026-12-10', endDate: '2026-12-12', daysRequested: 3, bucket: 'vacation' }];
    const blackouts = [{ id: 'bo1', loc: '3708', startDate: '2026-12-01', endDate: '2026-12-31', requiresLevel: 3 }];
    const { container } = await mount(h(ApprovalsTab, { me: { id: 'me', role: 'gm' }, requests, profilesById: { p1: { name: 'Requester One' } }, blackouts, onDecided: () => {} }));
    expect(container.textContent).not.toContain('Override & Approve');
    expect(container.textContent).toContain('isn’t senior enough');
  });
});

describe('RequestTab render -- balance preview', () => {
  it('shows the current balance and the post-approval balance computed from availableDays()/daysRequested()', async () => {
    const balances = [{ personId: 'me', bucket: 'vacation', year: timeOffCurrentYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 }];
    const { container } = await mount(h(RequestTab, {
      me: { id: 'me', name: 'Test User', accessible_locs: ['0003708'] },
      balances, requests: [], blackouts: [], routing: [], profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    // availableDays = 10 - 2 = 8, shown on the Home balance card before any dates are picked.
    expect(container.textContent).toContain('8.0');
    // The request form now lives behind the "+ Request Time Off" button (mockup-parity Home
    // rebuild, 2026-12-06) rather than always being on screen.
    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
    await act(async () => { openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const startInput = container.querySelector('input[type=date]');
    const endInput = container.querySelectorAll('input[type=date]')[1];
    await act(async () => {
      startInput.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    // Simulate React controlled input change via native setter, same pattern this repo's other
    // rendering tests use for inputs it doesn't need to fully drive through user-event.
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(startInput, `${timeOffCurrentYear()}-12-10`);
      startInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(endInput, `${timeOffCurrentYear()}-12-11`);
      endInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // 2 days requested -> if-approved balance = 8 - 2 = 6
    expect(container.textContent).toContain('2 days requested');
    expect(container.textContent).toContain('8.0 days'); // "Current balance"
    expect(container.textContent).toContain('6.0 days'); // "If approved"
  });
});
