// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-28: the heads-up email to copy, and the person named on the invite's "Questions" line.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const db = { row: null, error: null, saved: null };
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), writeTimeOffAuditLog: vi.fn(),
  supabase: { from: () => { const c = { select: () => c, eq: () => c, limit: () => c, maybeSingle: async () => ({ data: db.row, error: null }), upsert: async r => { db.saved = r; return { error: db.error }; }, then: r => r({ data: [], error: null }) }; return c; } } }));
const { CopyEmailsModal, InviteContactSettings, InviteEmailPreview } = await import('../views/time-off-invite-tools.js');
const { magicLinkEmail } = await import('../../supabase/functions/_shared/invite-email.js');
const { defaultHeadsUp } = await import('../engine/time-off-heads-up.js');
const h = React.createElement, contact = { name: 'Pat Boss (Example)', email: 'pat@example.com' };
let root, box;
const mount = async el => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); await act(async () => root.render(el)); };
const button = t => [...document.querySelectorAll('button')].find(b => b.textContent === t);
const writeText = vi.fn();
beforeEach(() => { db.row = { data: contact }; db.error = null; db.saved = null; writeText.mockReset().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true }); });
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('invite email', () => {
  const html = o => magicLinkEmail({ timeOffOnly: true, code: '123456', ...o }).html;
  it('names the contact on the Questions line, and falls back when there is no usable address', () => {
    expect(html({ contact })).toMatch(/Contact Pat Boss \(Example\) at <a href="mailto:pat@example\.com"/);
    for (const c of [null, {}, { name: 'X', email: 'not an address' }]) expect(html({ contact: c })).toContain('Ask whoever sent you this invite.');
    expect(html({ contact: { name: '<b>x</b>', email: 'a@b.co' } })).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html({})).toContain('right from your phone or any browser');
  });
  it('the sender reads the same saved row the settings write', async () => {
    const src = readFileSync('supabase/functions/auth-send-email/index.ts', 'utf8');
    await mount(h(InviteContactSettings, {})); await act(async () => button('Save contact and email').click());
    expect(src).toContain(`.eq('key', '${db.saved.key}')`);
    expect(db.saved.data).toEqual({ ...contact, headsUp: null });
  });
  it('the preview shows the saved contact', async () => {
    await mount(h(InviteEmailPreview, {}));
    expect(box.querySelector('iframe').getAttribute('srcdoc')).toContain('pat@example.com');
  });
});

describe('heads-up email', () => {
  it('covers what people need to know, and quotes the real invite subject', () => {
    const t = defaultHeadsUp(contact);
    expect(t).toContain(magicLinkEmail({ timeOffOnly: true }).subject);
    for (const s of ['next couple of days', 'spam or junk', 'on file for you in LifeLenz', 'contact me at pat@example.com', 'Pat Boss (Example)']) expect(t).toContain(s);
  });
  it('Copy emails copies the message, using a saved one when there is one', async () => {
    await mount(h(CopyEmailsModal, { rows: [], onClose: () => {} }));
    await act(async () => button('Copy message').click());
    expect(writeText).toHaveBeenLastCalledWith(defaultHeadsUp(contact));
    await act(async () => root.unmount()); document.body.innerHTML = '';
    db.row = { data: { ...contact, headsUp: 'My own words' } };
    await mount(h(CopyEmailsModal, { rows: [], onClose: () => {} }));
    await act(async () => button('Copy message').click());
    expect(writeText).toHaveBeenLastCalledWith('My own words');
  });
  it('says so when the account may not save', async () => {
    db.error = { code: '42501', message: 'rls' };
    await mount(h(InviteContactSettings, {})); await act(async () => button('Save contact and email').click());
    expect(box.textContent).toContain('Only an owner or admin account can change this.');
  });
});
