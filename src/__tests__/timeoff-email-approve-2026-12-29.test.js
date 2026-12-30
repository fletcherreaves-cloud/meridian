// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-29: approve or deny (with a reason) from the approver's email. The buttons open the request in the app
// with a confirm popup; opening a link never decides anything.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildEmailContent } from '../../supabase/functions/send-push/push-targets.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const H = vi.hoisted(() => ({ keys: vi.fn(async () => new Set(['3708|p-a'])), decide: vi.fn(async () => ({ error: null })) }));
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), loadDecidableTimeOffKeys: (...a) => H.keys(...a), loadOverseenTimeOffKeys: async () => new Set(), decideTimeOffRequest: (...a) => H.decide(...a) }));
import { ApprovalsTab } from '../views/time-off.js';

describe('the email', () => {
  const row = { type: 'time_off', title: 'New time off request to review', detail: 'Dee', link: 'time-off', payload: { requestId: 'r 1' } };
  it('an approver gets Approve and Deny, each opening that request in the app', () => {
    const { html } = buildEmailContent(row, 'https://x.app');
    const hrefs = [...html.matchAll(/href="([^"]+)"[^>]*>(Approve|Deny)</g)].map(m => [m[2], m[1].replace(/&amp;/g, '&')]);
    expect(hrefs).toEqual([['Approve', 'https://x.app/?panel=time-off&req=r%201&act=approve'], ['Deny', 'https://x.app/?panel=time-off&req=r%201&act=deny']]);
    expect(html).toContain('You confirm on the next screen');
  });
  it('nobody else does: decisions, announcements and other notices have no buttons', () => {
    expect(buildEmailContent({ ...row, payload: null }, 'https://x.app').html).not.toContain('Approve');
    expect(buildEmailContent({ ...row, type: 'eom_count' }, 'https://x.app').html).not.toContain('act=');
  });
});

const base = { loc: '3708', status: 'pending', bucket: 'vacation', startDate: '2027-03-02', endDate: '2027-03-03', daysRequested: 2 };
const requests = [{ ...base, id: 'mine', personId: 'p-a' }, { ...base, id: 'theirs', personId: 'p-b' }, { ...base, id: 'done', personId: 'p-a', status: 'approved' }];
let root, host;
afterEach(() => { act(() => root?.unmount()); host?.remove(); H.decide.mockClear(); });
async function open(id, action, props = {}) {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  const Wrap = () => { const [a, setA] = React.useState({ act: action });
    return React.createElement(ApprovalsTab, { me: { id: 'gm-1', role: 'gm' }, requests, profilesById: { 'p-a': { name: 'Alpha Person' }, 'p-b': { name: 'Bravo Person' } }, onDecided: () => {}, routedOnly: true, highlightRequestId: id, emailAction: a, onEmailAction: setA, ...props }); };
  await act(async () => { root.render(React.createElement(Wrap)); });
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}
const popup = () => document.querySelector('[data-email-decision]');
const click = async el => { await act(async () => { el.click(); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };

describe('the popup', () => {
  it('Approve asks first, then approves and says so', async () => {
    await open('mine', 'approve');
    expect(popup().textContent).toContain('Alpha Person'); expect(H.decide).not.toHaveBeenCalled();
    await click(popup().querySelector('[data-email-approve]'));
    expect(H.decide).toHaveBeenCalledTimes(1); expect(H.decide.mock.calls[0][0]).toMatchObject({ id: 'mine', status: 'approved' });
    expect(popup().textContent).toContain('Approved. Alpha Person has been told.');
  });
  it('Deny needs a reason before it can be sent', async () => {
    await open('mine', 'deny');
    const send = document.querySelector('[data-deny-confirm]'); expect(send.disabled).toBe(true); expect(H.decide).not.toHaveBeenCalled();
    const ta = document.querySelector('textarea');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Short staffed'); ta.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(document.querySelector('[data-deny-confirm]'));
    expect(H.decide.mock.calls[0][0]).toMatchObject({ id: 'mine', status: 'denied', comment: 'Short staffed' });
    expect(popup().textContent).toContain('Denied. Alpha Person has been told.');
  });
  it('already decided, or not theirs: says so and offers nothing to press', async () => {
    await open('done', 'approve');
    expect(popup().textContent).toContain('already approved'); expect(popup().querySelector('[data-email-approve]')).toBeNull();
    act(() => root.unmount()); host.remove();
    await open('theirs', 'approve');
    expect(popup().textContent).toContain('not waiting on you'); expect(popup().textContent).not.toContain('Bravo');
  });
  it('a blackout date sends them to the request, where the override rules are', async () => {
    await open('mine', 'approve', { blackouts: [{ id: 'b', loc: '3708', startDate: '2027-03-01', endDate: '2027-03-05', reason: 'Inventory' }] });
    expect(popup().textContent).toContain('blacked out (Inventory)'); expect(popup().querySelector('[data-email-approve]')).toBeNull();
  });
  it('a refused decision is not reported as done', async () => {
    const a = vi.fn(); vi.stubGlobal('alert', a); window.alert = a; H.decide.mockResolvedValueOnce({ error: 'no' });
    await open('mine', 'approve'); await click(popup().querySelector('[data-email-approve]'));
    expect(a).toHaveBeenCalledWith('no'); expect(popup()).toBeNull(); vi.unstubAllGlobals();
  });
});
