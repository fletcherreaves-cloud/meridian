// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-24 (owner: "add a custom message for that email before sending in the settings or when a batch is setup" and "an
// easy way to copy all batched email addresses"). Renders the real Users tab and settings; only the database is faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const saveInviteMessage = vi.fn(), loadCommSettings = vi.fn(), sendStagedInvites = vi.fn(), sendStagedInvite = vi.fn();
vi.mock('../lib/time-off-comms-data.js', async (orig) => ({ ...(await orig()), saveInviteMessage: (...a) => saveInviteMessage(...a), loadCommSettings: (...a) => loadCommSettings(...a) }));
vi.mock('../lib/staged-invite-send.js', () => ({ sendStagedInvites: (...a) => sendStagedInvites(...a), sendStagedInvite: (...a) => sendStagedInvite(...a), inviteRedirectTo: () => 'http://x/' }));

const { AdminUsersTab } = await import('../views/time-off.js');
const { magicLinkEmail, inviteMessageFor, messageBlock, cleanInviteMessage, emailSenderName } = await import('../../supabase/functions/_shared/invite-email.js');
const { emailListGroups, joinEmails } = await import('../engine/time-off-email-list.js');
const h = React.createElement;

let root, container;
async function mount(el) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(el); });
  return container;
}
const button = (label, el = document.body) => [...el.querySelectorAll('button')].find(b => b.textContent === label);
const click = async (b) => { expect(b).toBeTruthy(); await act(async () => { b.click(); }); };
async function type(el, v) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
const props = () => ({ balances: [], admins: [], onChanged: vi.fn(), onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
  roster: [{ key: 'gm', personId: 'p-gm', name: 'Gina GM', role: 'gm', loc: '3708' }],
  profiles: [{ id: 'p-gm', name: 'Gina GM', email: 'gina@x.com', role: 'gm' }], lastLogins: { 'p-gm': '2026-12-20T00:00:00Z' },
  pendingInvites: [
    { email: 'a@x.com', role: 'sm_am_dm', stagedName: 'Ann A', stagedLoc: '3708', accessType: 'timeoff_only', consumedAt: null },
    { email: 'b@x.com', role: 'sm_am_dm', stagedName: 'Bob B', stagedLoc: '5183', accessType: 'timeoff_only', consumedAt: null },
    { email: 'c@x.com', role: 'sm_am_dm', stagedName: 'Cy C', stagedLoc: '5183', accessType: 'timeoff_only', consumedAt: null, invitedAt: '2026-12-19T00:00:00Z' },
    { email: 'mcdonalds12345@x.com', role: 'sm_am_dm', stagedName: 'Stu Store', stagedLoc: '5183', accessType: 'timeoff_only', consumedAt: null },
  ] });

beforeEach(() => {
  saveInviteMessage.mockReset().mockResolvedValue({ error: null });
  loadCommSettings.mockReset().mockResolvedValue({ settings: { inviteMessage: 'Standing hello' }, error: null });
  sendStagedInvites.mockReset().mockResolvedValue({ results: {}, sent: 2, failed: 0 });
});
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('the email itself', () => {
  it('puts the message right after the greeting, as text, and leaves the email alone without one', () => {
    const m = magicLinkEmail({ firstName: 'Dee', url: 'https://x/y', code: '123456', message: 'Line one\nLine two\n\n<b>Not bold</b>' }).html;
    expect(m.indexOf('Hi Dee,')).toBeLessThan(m.indexOf('Line one<br>Line two'));
    expect(m.indexOf('Line one')).toBeLessThan(m.indexOf('secure sign-in link'));
    expect(m).toContain('&lt;b&gt;Not bold&lt;/b&gt;');
    expect(m).not.toContain('<b>Not bold');
    expect(messageBlock('  \n ')).toBe('');
    expect(cleanInviteMessage('x'.repeat(5000))).toHaveLength(1500);
  });
  it('Time Off emails say just "Time Off" at the top (owner, 2026-12-24)', () => {
    for (const reminder of [false, true]) {
      const e = magicLinkEmail({ timeOffOnly: true, firstName: 'Dee', url: 'https://x/y', code: '123456', reminder });
      expect(e.html).toContain('Time Off'); expect(e.subject + e.html).not.toMatch(/meridian/i);
    }
  });

  it('Time Off people see "Time Off" as the sender, everyone else "Meridian" (owner, 2026-12-26)', () => {
    expect(emailSenderName(true)).toBe('Time Off');
    expect(emailSenderName(false)).toBe('Meridian');
    const src = readFileSync('supabase/functions/auth-send-email/index.ts', 'utf8');
    expect(src).toContain('from: `${fromName} <${RESEND_FROM_ADDRESS}>`');
    expect(src).toContain('sendViaResend(email, chosen.subject, chosen.html, emailSenderName(timeOffOnly))');
    // one timeOffOnly for the wording and the sender: a second `let` would shadow it and send every email as "Meridian"
    expect(src.match(/let timeOffOnly/g)).toHaveLength(1);
  });
  it('only invites and reminders carry it; the batch message beats the standing one, and an emptied one means none', () => {
    const d = 'Standing hello';
    expect(inviteMessageFor({ kind: 'sign_in', inviteMessage: 'Batch', defaultMessage: d })).toBe('');
    expect(inviteMessageFor({ kind: 'invite', inviteMessage: null, defaultMessage: d })).toBe(d);
    expect(inviteMessageFor({ kind: 'invite', inviteMessage: 'Batch', defaultMessage: d })).toBe('Batch');
    expect(inviteMessageFor({ kind: 'invite_reminder', inviteMessage: '', defaultMessage: d })).toBe('');
  });
  it('auth-send-email sends the shared email with the message for this kind', () => {
    const src = readFileSync('supabase/functions/auth-send-email/index.ts', 'utf8');
    expect(src).toMatch(/loadInviteMessage\(email, logCtx\.kind\)/);
    expect(src).toMatch(/magicLinkEmail\(\{ timeOffOnly, firstName: who, url, code, reminder, message, saveSteps: logCtx\.kind !== 'sign_in', contact \}\)/);
    expect(src.indexOf('logCtx.kind = classifyAuthEmail')).toBeLessThan(src.indexOf('loadInviteMessage(email, logCtx.kind)'));
    expect(src).not.toContain('<div style="font-family');
  });
});

describe('Users > Send invites', () => {
  const open = async () => { const c = await mount(h(AdminUsersTab, props())); const bar = c.querySelector('[data-invite-wave]'); await click(button('Send invites (2)', bar)); return bar; };
  it('starts with the standing message, previews the edited email, and saves it on the batch before sending', async () => {
    const bar = await open();
    const box = bar.querySelector('#wave-message');
    expect(box.value).toBe('Standing hello');
    await type(box, 'See you Monday');
    await click(button('See the email', bar));
    const html = bar.querySelector('iframe').getAttribute('srcdoc');
    expect(html).toContain('See you Monday');
    expect(html).toContain('Hi Ann,');
    await click(button('Yes, send 2', bar));
    expect(saveInviteMessage).toHaveBeenCalledWith(['a@x.com', 'b@x.com'], 'See you Monday');
    expect(saveInviteMessage.mock.invocationCallOrder[0]).toBeLessThan(sendStagedInvites.mock.invocationCallOrder[0]);
  });
  it('left alone, the batch uses the standing message (null); cleared, it sends none', async () => {
    let bar = await open();
    await click(button('Yes, send 2', bar));
    expect(saveInviteMessage).toHaveBeenLastCalledWith(expect.anything(), null);
    await act(async () => root.unmount());
    bar = await open();
    await type(bar.querySelector('#wave-message'), '');
    await click(button('Yes, send 2', bar));
    expect(saveInviteMessage).toHaveBeenLastCalledWith(expect.anything(), '');
  });
  it('sends nothing when the message cannot be saved', async () => {
    saveInviteMessage.mockResolvedValue({ error: 'offline' });
    const bar = await open();
    await type(bar.querySelector('#wave-message'), 'Hi');
    await click(button('Yes, send 2', bar));
    expect(sendStagedInvites).not.toHaveBeenCalled();
    expect(bar.textContent).toContain('Nothing was sent');
    expect(bar.querySelector('#wave-message').value).toBe('Hi');
  });
});

describe('Copy emails', () => {
  it('copies who the list shows, by group, and names the ones left out', async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const c = await mount(h(AdminUsersTab, props()));
    await click(button('Copy emails', c.querySelector('[data-invite-wave]')));
    const box = document.querySelector('[data-copy-emails]');
    expect(box.textContent).toContain('Left out, no usable email: Stu Store');
    await click(button('Copy 2 emails', box));
    expect(writeText).toHaveBeenLastCalledWith('a@x.com, b@x.com');
    await act(async () => { box.querySelectorAll('input[type=checkbox]').forEach(i => { if (!i.checked) i.click(); }); });
    await click([...box.querySelectorAll('button')].find(b => b.textContent.includes('Outlook')));
    await click(button('Copy 4 emails', box));
    expect(writeText).toHaveBeenLastCalledWith('a@x.com; b@x.com; c@x.com; gina@x.com');
  });
  it('an account that has never signed in counts as invited, and addresses are never repeated', () => {
    const { groups } = emailListGroups([{ personId: 'p1', email: 'One@x.com' }, { personId: 'p2', email: 'two@x.com' }, { staged: true, email: 'one@x.com' }], { lastLogins: { p1: null, p2: '2026-12-01' } });
    expect(groups.map(g => g.emails)).toEqual([[], ['one@x.com'], ['two@x.com']]);
    expect(joinEmails(['a', 'b'], 'line')).toBe('a\nb');
  });
});
