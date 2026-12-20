// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-20: when a store has no approver set up, the request goes to the Time Off admins,
// so they should get the notice ("notifications should probably be sent here as well"). Before,
// nobody was notified. With an approver set up, only that approver is notified, as before.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const H = vi.hoisted(() => ({
  notify: vi.fn().mockResolvedValue({ saved: 1 }),
  admins: vi.fn().mockResolvedValue([]),
  submit: vi.fn().mockResolvedValue({ error: null, id: 'req-new' }),
}));
vi.mock('../lib/supabase.js', async (orig) => ({
  ...(await orig()),
  notifyTimeOffEvent: (...a) => H.notify(...a),
  loadTimeOffAdmins: (...a) => H.admins(...a),
  submitTimeOffRequest: (...a) => H.submit(...a),
  saveTimeOffApprovalSteps: vi.fn().mockResolvedValue({ error: null }),
  clearTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null),
  saveTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
}));

import { RequestTab } from '../views/time-off.js';

const me = { id: 'me', name: 'Test Person', role: 'manager', accessible_locs: ['0003708'] };
const balances = ['vacation', 'pto'].map(bucket => ({ personId: 'me', loc: '3708', bucket, year: new Date().getFullYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 }));
let root, host;
beforeEach(() => { H.notify.mockClear(); H.admins.mockReset(); H.submit.mockClear(); });
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); document.body.innerHTML = ''; });

async function submitWith(routing) {
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(React.createElement(RequestTab, { me, balances, policies: null, requests: [], blackouts: [], routing, profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} })); });
  const openBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
  if (!openBtn) throw new Error('no open button; buttons: ' + [...host.querySelectorAll('button')].map(b => b.textContent).join(' / ') + ' :: ' + host.textContent.slice(0, 300));
  await act(async () => { openBtn.click(); });
  const d = [...document.querySelectorAll('input[type="date"]')];
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const day = `${new Date().getFullYear()}-12-28`;
  await act(async () => {
    set.call(d[0], day); d[0].dispatchEvent(new Event('input', { bubbles: true }));
    set.call(d[1], day); d[1].dispatchEvent(new Event('input', { bubbles: true }));
  });
  const sub = [...document.querySelectorAll('button')].find(b => b.textContent === 'Submit request');
  if (!sub) throw new Error('no submit; buttons: ' + [...document.querySelectorAll('button')].map(b => b.textContent).join(' / '));
  await act(async () => { sub.click(); });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

describe('no approver set up -> the Time Off admins get the notice', () => {
  it('notifies every Time Off admin except the requester', async () => {
    H.admins.mockResolvedValue([{ personId: 'admin-1' }, { personId: 'admin-2' }, { personId: 'me' }]);
    await submitWith([]);
    expect(H.submit).toHaveBeenCalled();
    const targets = H.notify.mock.calls.map(c => c[0].userId).sort();
    expect(targets).toEqual(['admin-1', 'admin-2']);
    expect(H.notify.mock.calls[0][0].title).toMatch(/no approver/i);
    expect(H.notify.mock.calls[0][0].requestId).toBe('req-new');
  });
  it('with an approver set up, only that approver is notified and admins are not looked up', async () => {
    H.admins.mockResolvedValue([{ personId: 'admin-1' }]);
    await submitWith([{ loc: '3708', stepOrder: 1, approverPersonId: 'approver-1' }]);
    expect(H.submit).toHaveBeenCalled();
    expect(H.notify.mock.calls.map(c => c[0].userId)).toEqual(['approver-1']);
    expect(H.admins).not.toHaveBeenCalled();
  });
});
