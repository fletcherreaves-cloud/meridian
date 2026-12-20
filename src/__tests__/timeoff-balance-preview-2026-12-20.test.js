// @vitest-environment happy-dom
// @ts-nocheck
// Balance previews (owner, 2026-12-20): "once the dates are entered can we show the removal from allotment prior to
// hitting record vacation? ... lets do this on all the screens like it". Renders the real screens: Approvals cards
// show "X -> Y if approved", Log Partial Day shows Current balance -> After you log it, and the Users tab Adjust
// editor shows Remaining X -> Y while typing. Record Vacation's own preview is in timeoff-record-vacation-2026-12-20.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => {
  const ok = () => vi.fn().mockResolvedValue({ error: null });
  return {
    // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
    // useCustomLocationGroups() hook now reaches through here from any mounted
    // panel that uses LocationSelector's checklist variant.
    loadCustomLocationGroups: async () => [],
    supabase: { auth: { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) }, from: vi.fn() },
    dismissTimeOffException: ok(), saveTimeOffApprovalRoutingRow: ok(), deleteTimeOffApprovalRoutingRow: ok(),
    saveTimeOffBalance: ok(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
    loadTimeOffPolicies: vi.fn(), saveTimeOffPolicies: ok(), loadTimeOffAdmins: vi.fn(), loadTimeOffBalances: vi.fn(),
    loadTimeOffRequests: vi.fn(), submitTimeOffRequest: ok(), decideTimeOffRequest: ok(), cancelTimeOffRequest: ok(),
    awardTimeOff: ok(), getTimeOffOverlapCount: vi.fn(), loadTimeOffApprovalRouting: vi.fn(), loadTimeOffBlackoutDates: vi.fn(),
    loadTimeOffRequestDraft: vi.fn(), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(), loadTimeOffAccountStatus: vi.fn(),
    setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: vi.fn(), undoTimeOffExceptionDismissal: ok(),
    loadTimeOffEligibleProfiles: vi.fn(), loadLifelenzEmployeeRoster: vi.fn(), loadLifelenzEmployeeContact: vi.fn(),
    loadStaffAssignments: vi.fn(), loadLifelenzRosterStatusChanges: vi.fn(), saveTimeOffApprovalSteps: ok(),
    writeTimeOffAuditLog: ok(), saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(),
    savePanelAccessOverridesBatch: ok(), notifyTimeOffEvent: ok(), loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  };
});

import { AdminUsersTab, ApprovalsTab, BalancePreview, setTimeOffEnabledStates } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js';

beforeEach(() => { setTimeOffEnabledStates(['OK', 'FL']); document.body.innerHTML = ''; });
const Y = timeOffCurrentYear();
const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}
async function setInput(el, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = async el => { await act(async () => { el.click(); }); };
const bal = (personId, bucket, granted, used = 0) => ({ personId, loc: '3708', bucket, year: Y, grantedDays: granted, carriedInDays: 0, usedDays: used, adjustedDays: 0 });

describe('BalancePreview', () => {
  it('shows current -> after with the change, red when it would go below zero, and a note when no allotment is on file', async () => {
    const { container } = await mount(h('div', null,
      h(BalancePreview, { before: 12, after: 7, days: 5, bucket: 'vacation', label: 'If approved' }),
      h(BalancePreview, { before: 2, after: -1, days: 3, bucket: 'pto', label: 'If approved', compact: true }),
      h(BalancePreview, { before: null, after: null, days: 1, bucket: 'holiday', missing: 'No Holiday allotment is on file.' })));
    const vac = container.querySelector('[data-balance-preview="vacation"]');
    expect(vac.textContent).toContain('12.0 days');
    expect(vac.querySelector('[data-balance-after]').textContent).toBe('7.0 days');
    expect(vac.textContent).toContain('If approved');
    expect(container.querySelector('[data-balance-preview="pto"]').innerHTML).toContain('var(--crit)');
    expect(container.querySelector('[data-balance-preview="missing"]').textContent).toBe('No Holiday allotment is on file.');
  });
});

describe('Approvals: each pending card shows what approving takes off', () => {
  const requests = [
    { id: 'r1', personId: 'p1', status: 'pending', loc: '3708', startDate: `${Y}-03-01`, endDate: `${Y}-03-05`, daysRequested: 5, bucket: 'vacation' },
    { id: 'r2', personId: 'p2', status: 'pending', loc: '3708', startDate: `${Y}-03-02`, endDate: `${Y}-03-02`, daysRequested: 1, bucket: 'pto' },
  ];
  it('"12.0 days -> 7.0 days if approved" when the balance is visible; nothing when it is not', async () => {
    const { container } = await mount(h(ApprovalsTab, { me: { id: 'me', role: 'gm' }, requests, balances: [bal('p1', 'vacation', 12)],
      profilesById: { p1: { name: 'One' }, p2: { name: 'Two' } }, blackouts: [], onDecided: () => {} }));
    const previews = [...container.querySelectorAll('[data-balance-preview]')];
    expect(previews).toHaveLength(1);
    expect(previews[0].textContent).toBe('Vacation: 12.0 days \u2192 7.0 days if approved');
  });
});

describe('Users tab: Log Partial Day and Adjust', () => {
  const roster = [{ key: 'gm1', personId: 'p-gm1', personKey: 'geid-gm1', name: 'Gina GM', role: 'gm', loc: '3708' }];
  const base = { admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {}, roster };

  it('Log Partial Day shows Current balance -> After you log it for the date\'s year', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...base, balances: [bal('p-gm1', 'vacation', 10, 2)] }));
    await click([...container.querySelectorAll('button')].find(b => (b.getAttribute('title') || '').includes('fractional-day')));
    await setInput(document.querySelector('input[type="date"]'), `${Y}-03-01`);
    const p = document.querySelector('[data-balance-preview="vacation"]');
    expect(p.textContent).toContain('8.0 days');
    expect(p.querySelector('[data-balance-after]').textContent).toBe('7.5 days');
    expect(p.textContent).toContain('After you log it');
  });

  it('Adjust shows Remaining before -> after while typing, and nothing until the number changes', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...base, balances: [bal('p-gm1', 'vacation', 10, 2), bal('p-gm1', 'pto', 5, 1)] }));
    await click(container.querySelector('[data-adjust="pto"]'));
    expect(container.querySelector('[data-adjust-preview]')).toBeNull();
    const inputs = [...container.querySelectorAll('input[type="number"]')];
    await setInput(inputs[1], '8'); // PTO granted 5 -> 8, used 1: Remaining 4 -> 7
    expect(container.querySelector('[data-adjust-preview="pto"]').textContent).toBe('Remaining 4.0 \u2192 7.0');
    await setInput(inputs[0], '6'); // Vacation granted 10 -> 6, used 2: Remaining 8 -> 4
    expect(container.querySelector('[data-adjust-preview="vacation"]').textContent).toBe('Remaining 8.0 \u2192 4.0');
  });
});
