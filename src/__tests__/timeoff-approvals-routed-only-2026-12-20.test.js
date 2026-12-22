// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-20: approvers should see only requests routed to them. A GM/supervisor can READ
// every request at their stores (RLS), but may only decide the ones routing sends to them
// (is_active_time_off_approver, the same check the UPDATE policy uses). With `routedOnly`, the
// Approvals list asks loadDecidableTimeOffKeys() and shows only those; admins still see all.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const H = vi.hoisted(() => ({ keys: vi.fn(), over: vi.fn(async () => new Set()) }));
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), loadDecidableTimeOffKeys: (...a) => H.keys(...a), loadOverseenTimeOffKeys: (...a) => H.over(...a) }));

import { ApprovalsTab } from '../views/time-off.js';

const requests = [
  { id: 'mine', personId: 'p-a', loc: '3708', status: 'pending', bucket: 'pto', startDate: '2027-03-02', endDate: '2027-03-02', daysRequested: 1 },
  { id: 'theirs', personId: 'p-b', loc: '3708', status: 'pending', bucket: 'pto', startDate: '2027-03-03', endDate: '2027-03-03', daysRequested: 1 },
];
const profilesById = { 'p-a': { name: 'Alpha Person' }, 'p-b': { name: 'Bravo Person' } };

let root, host;
afterEach(() => { act(() => root?.unmount()); host?.remove(); H.keys.mockReset(); H.over.mockReset(); H.over.mockResolvedValue(new Set()); });
async function mount(props) {
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(React.createElement(ApprovalsTab, { me: { id: 'gm-1', role: 'gm' }, requests, profilesById, onDecided: () => {}, ...props })); });
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

describe('Approvals shows only requests routed to the approver', () => {
  it('routedOnly: keeps only the requests the database says this approver may decide', async () => {
    H.keys.mockResolvedValue(new Set(['3708|p-a']));
    await mount({ routedOnly: true });
    expect(H.keys).toHaveBeenCalledWith([{ loc: '3708', personId: 'p-a' }, { loc: '3708', personId: 'p-b' }]);
    expect(host.textContent).toContain('Alpha Person');
    expect(host.textContent).not.toContain('Bravo Person');
  });
  it('routedOnly: shows nothing if the check fails (never someone else\'s request)', async () => {
    H.keys.mockRejectedValue(new Error('network'));
    await mount({ routedOnly: true });
    expect(host.textContent).not.toContain('Alpha Person');
    expect(host.textContent).not.toContain('Bravo Person');
  });
  it('a leader over the store finds the others in their own section, and can act there (owner, 2026-12-22)', async () => {
    H.keys.mockResolvedValue(new Set(['3708|p-a']));
    H.over.mockResolvedValue(new Set(['3708|p-a', '3708|p-b']));
    await mount({ routedOnly: true });
    const sec = host.querySelector('[data-overseen-requests]');
    expect(sec.textContent).toContain('Waiting on another approver (1)');
    expect(host.textContent).not.toContain('Bravo Person'); // closed until opened
    await act(async () => { sec.querySelector('button').click(); });
    expect(sec.textContent).toContain('Bravo Person');
    expect(sec.textContent).not.toContain('Alpha Person'); // never listed twice
    expect(sec.querySelectorAll('[title="Approve"], [aria-label="Approve"]').length).toBeGreaterThan(0);
  });
  it('shows the section with nothing routed to them, and opens it for a linked request', async () => {
    H.keys.mockResolvedValue(new Set());
    H.over.mockResolvedValue(new Set(['3708|p-b']));
    await mount({ routedOnly: true, highlightRequestId: 'theirs' });
    expect(host.textContent).toContain('Nothing waiting on your decision');
    expect(host.textContent).toContain('Bravo Person');
  });
  it('a Time Off admin still sees every pending request and no check is made', async () => {
    await mount({ routedOnly: true, isAdmin: true });
    expect(H.keys).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Alpha Person');
    expect(host.textContent).toContain('Bravo Person');
  });
  it('without routedOnly (e.g. a View-as simulation) the list is unchanged', async () => {
    await mount({});
    expect(H.keys).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Bravo Person');
  });
});

// Owner, 2026-12-20: "gate its visibility to approver level roles" -- who gets the Approvals tab with nothing pending.
import { isApproverViewer } from '../engine/time-off.js';
describe('isApproverViewer: Approvals tab for approver-level roles and named approvers', () => {
  it('GM and above are approver level; crew roles are not', () => {
    for (const role of ['gm', 'area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']) expect(isApproverViewer({ role }), role).toBe(true);
    for (const role of ['sm_am_dm', 'manager', 'office_staff', undefined, 'not-a-role']) expect(isApproverViewer({ role }), String(role)).toBe(false);
  });
  it('a crew-role person named in routing or temporary coverage is an approver', () => {
    expect(isApproverViewer({ role: 'sm_am_dm', personId: 'p1', routingRows: [{ approverPersonId: 'p1' }] })).toBe(true);
    expect(isApproverViewer({ role: 'sm_am_dm', personId: 'p1', tempCoverageRows: [{ coveringPersonId: 'p1' }] })).toBe(true);
    expect(isApproverViewer({ role: 'sm_am_dm', personId: 'p1', routingRows: [{ approverPersonId: 'p2' }], tempCoverageRows: [{ coveringPersonId: 'p3' }] })).toBe(false);
  });
});
