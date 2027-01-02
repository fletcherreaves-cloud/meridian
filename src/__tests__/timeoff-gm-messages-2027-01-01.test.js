// @vitest-environment happy-dom
// @ts-nocheck
// GM Messages (owner go-ahead 2027-01-01). Time Off is live, so half of this file checks that nothing shows while it's off.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const rpc = vi.fn(); const notify = vi.fn(async () => ({ saved: 1 })); const confirm = vi.fn(async () => true);
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), supabase: { rpc: (...a) => rpc(...a) }, notifyTimeOffEvent: (...a) => notify(...a), writeTimeOffAuditLog: vi.fn() }));
vi.mock('../components/ConfirmDialog.js', () => ({ confirmAction: (...a) => confirm(...a) }));
const { GmMessagesTab, messageStatus } = await import('../views/time-off-gm-messages.js');
const { visibleTimeOffTabs } = await import('../views/time-off.js');

const PEOPLE = [{ id: 'p1', name: 'Ana A', title: 'Certified Shift Manager' }, { id: 'p2', name: 'Ben B', title: null }, { id: 'p3', name: 'Cal C', title: null }];
let sent, list, sendError, box, root;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); });
const mount = async (props = {}) => { root = createRoot(box); act(() => root.render(React.createElement(GmMessagesTab, props))); await settle(); };
const button = (t) => [...box.querySelectorAll('button')].find(b => b.textContent.startsWith(t));
const click = async (el) => { await act(async () => { el.click(); }); await settle(); };
const type = async (sel, v) => { const el = box.querySelector(sel); const P = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(el, v); el.dispatchEvent(new window.Event('input', { bubbles: true })); }); };

beforeEach(() => {
  sent = []; list = []; sendError = null; notify.mockClear(); confirm.mockClear(); rpc.mockReset();
  rpc.mockImplementation(async (fn, a) => {
    if (fn === 'time_off_my_managers') return { data: PEOPLE, error: null };
    if (fn === 'time_off_my_manager_messages') return { data: list, error: null };
    if (fn === 'time_off_send_manager_message') { if (sendError) return { data: null, error: sendError }; sent.push(a); return { data: a.p_person_ids.map(id => ({ announcement_id: 'm1', person_id: id, loc: '3708', from_name: 'Gail GM' })), error: null }; }
    if (fn === 'time_off_stop_manager_message') return { data: true, error: null };
  });
  box = document.createElement('div'); document.body.appendChild(box);
});
afterEach(() => { act(() => root?.unmount()); root = null; box.remove(); });

describe('the tab', () => {
  const shapes = [{ isAdmin: true, iOversee: true }, { iOversee: true, iManageDirectReports: true }, { iOversee: true, iManageHierarchy: true, scopedReports: true }, {}];
  it('is absent for everyone unless it is switched on', () => {
    for (const s of shapes) expect(visibleTimeOffTabs(s).some(t => t.id === 'messages')).toBe(false);
  });
  it('adds exactly one tab and moves none when on', () => {
    for (const s of shapes) {
      const on = visibleTimeOffTabs({ ...s, gmMessages: true });
      expect(on.filter(t => t.id !== 'messages')).toEqual(visibleTimeOffTabs(s));
      expect(on.filter(t => t.id === 'messages')).toHaveLength(1);
    }
  });
});

describe('sending', () => {
  it('sends to everyone, both ways, and rings each person once', async () => {
    await mount(); await click(button('New message'));
    expect(box.querySelector('[data-gm-send]').disabled).toBe(true);
    await type('#gm-msg-subject', ' Meeting '); await type('#gm-msg-body', 'Tuesday at 2');
    await click(box.querySelector('[data-gm-send]'));
    expect(sent).toEqual([{ p_title: 'Meeting', p_body: 'Tuesday at 2', p_channels: ['alert', 'email'], p_person_ids: ['p1', 'p2', 'p3'] }]);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[0][0]).toMatchObject({ userId: 'p1', title: 'Message from Gail GM: Meeting', detail: 'Tuesday at 2', loc: '3708', inApp: true, email: true, extraPayload: { announcementId: 'm1' } });
    expect(box.textContent).toContain('Sent to 3 managers.');
    expect(box.querySelector('#gm-msg-body')).toBeNull();
  });
  it('sends to only the people picked, and only the way picked', async () => {
    await mount(); await click(button('New message'));
    await type('#gm-msg-subject', 'a'); await type('#gm-msg-body', 'b');
    await click(button('Pick people'));
    expect(box.querySelector('[data-gm-send]').disabled).toBe(true);
    await click(box.querySelectorAll('input[type=checkbox]')[1]); await click(button('Email'));
    await click(box.querySelector('[data-gm-send]'));
    expect(sent[0]).toMatchObject({ p_person_ids: ['p2'], p_channels: ['alert'] });
    expect(notify.mock.calls.map(c => [c[0].userId, c[0].email])).toEqual([['p2', false]]);
  });
  it('keeps what was written and rings nobody when the database says no', async () => {
    sendError = { message: 'You can only message managers at your own store.' };
    await mount(); await click(button('New message'));
    await type('#gm-msg-subject', 'a'); await type('#gm-msg-body', 'keep me');
    await click(box.querySelector('[data-gm-send]'));
    expect(box.textContent).toContain('own store'); expect(box.querySelector('#gm-msg-body').value).toBe('keep me'); expect(notify).not.toHaveBeenCalled();
  });
  it('says so when some bells or emails did not go', async () => {
    notify.mockResolvedValueOnce({ saved: 0, error: 'x' });
    await mount(); await click(button('New message')); await type('#gm-msg-subject', 'a'); await type('#gm-msg-body', 'b');
    await click(box.querySelector('[data-gm-send]'));
    expect(box.textContent).toContain('1 may not have gotten the email');
  });
  it('a preview reads nothing and cannot send', async () => {
    await mount({ preview: { on: false, people: PEOPLE } });
    await click(button('New message')); await type('#gm-msg-subject', 'a'); await type('#gm-msg-body', 'b');
    expect(box.querySelector('[data-gm-send]').disabled).toBe(true);
    await click(box.querySelector('[data-gm-send]'));
    expect(rpc).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
    expect(box.textContent).toContain('Nothing can be sent from here');
  });
});

describe('the list', () => {
  const row = (o = {}) => ({ id: 'm1', title: 'T', body: 'B', channels: ['alert'], created_at: '2027-01-01T12:00:00Z', active: true, sent_to: 3, seen: 1, waiting_on: ['Ben B', 'Cal C'], ...o });
  it('names who has not read it, and stops only after a yes', async () => {
    list = [row()]; await mount();
    expect(box.textContent).toContain('1 of 3 has read it. Still waiting on Ben B and Cal C.');
    confirm.mockResolvedValueOnce(false); await click(button('Stop showing it'));
    expect(rpc.mock.calls.some(c => c[0] === 'time_off_stop_manager_message')).toBe(false);
    await click(button('Stop showing it'));
    expect(rpc).toHaveBeenCalledWith('time_off_stop_manager_message', { p_id: 'm1' });
  });
  it('never claims an email was read', () => {
    expect(messageStatus({ channels: ['email'], sentTo: 3, seen: 3, waitingOn: [], active: true })).toBe('Emailed to 3 managers.');
    expect(messageStatus({ channels: ['alert', 'email'], sentTo: 3, seen: 3, waitingOn: [], active: true })).toBe('All 3 have read it.');
    expect(messageStatus({ channels: ['alert'], sentTo: 9, seen: 2, waitingOn: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], active: true })).toContain('a, b, c, d and 3 more');
  });
});

describe('the database rules', () => {
  const sql = readFileSync('supabase/schema-timeoff-gm-messages-2027-01-01.sql', 'utf8');
  it('starts off, adds no row policy, and is closed to people who are not signed in', () => {
    expect(sql).toMatch(/gm_messages boolean not null default false/);
    expect(sql).not.toMatch(/create policy|alter policy|drop policy/i);
    expect(sql).toMatch(/revoke all on function[\s\S]*from public, anon;/);
    expect((sql.match(/security definer set search_path = public, pg_temp/g) || [])).toHaveLength(4);
  });
});

describe('a GM message in the Audit Log', () => {
  it('reads in words', async () => {
    const t = await import('../engine/time-off.js');
    const e = { id: 1, action: 'announcement.gm_send', after: { title: 'Meeting Friday', loc: '3708', channels: ['alert', 'email'], targetCount: 5 } };
    const x = { storeLabelOf: l => `${l} Ardmore-Broadway` };
    expect(t.timeOffAuditEntrySummary(e, x)).toBe('Sent "Meeting Friday" to 5 managers at 3708 Ardmore-Broadway');
    expect(t.timeOffAuditDetails(e, x).map(d => `${d.label}: ${d.text}`)).toEqual(
      ['Title: Meeting Friday', 'Store: 3708 Ardmore-Broadway', 'Sent by: Alert and Email', 'Sent to: 5 managers']);
  });
});
