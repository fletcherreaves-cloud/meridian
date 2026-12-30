// @vitest-environment happy-dom
// Owner, 2026-12-29: "should we also include a way for users to change password in app". The Time Off profile now has
// Change password next to Change email. It asks for the current password first, checked without touching the session.
import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';

const { updateUser, getSession, checkCurrentPassword } = vi.hoisted(() => ({ updateUser: vi.fn(), getSession: vi.fn(), checkCurrentPassword: vi.fn() }));
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), checkCurrentPassword,
  supabase: { auth: { updateUser, getSession, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
import { ChangePasswordBtn } from '../components/AuthGate.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root, el;
const btn = (t) => [...document.body.querySelectorAll('button')].find(b => b.textContent === t);
const type = async (i, v) => { const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => { set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }); };
const open = async () => { await act(async () => { root.render(React.createElement(ChangePasswordBtn)); }); await act(async () => { btn('Change password').click(); }); await act(async () => {}); };
const inputs = () => [...document.body.querySelectorAll('input[type=password]')];
const send = async () => { await act(async () => { document.body.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await act(async () => {}); };
const signedIn = (password_set) => getSession.mockResolvedValue({ data: { session: { user: { email: 'emp@example.test', user_metadata: password_set ? { password_set } : {} } } } });

beforeEach(() => { vi.clearAllMocks(); signedIn(true); updateUser.mockResolvedValue({ error: null }); checkCurrentPassword.mockResolvedValue({ ok: true, error: null });
  el = document.body.appendChild(document.createElement('div')); root = createRoot(el); });
afterEach(async () => { await act(async () => root.unmount()); el.remove(); });

describe('Change password', () => {
  it('checks the current password, then saves the new one', async () => {
    await open();
    expect(inputs().length).toBe(3);
    await type(inputs()[0], 'old-password'); await type(inputs()[1], 'new-passw0rd'); await type(inputs()[2], 'new-passw0rd');
    await send();
    expect(checkCurrentPassword).toHaveBeenCalledWith('emp@example.test', 'old-password');
    expect(updateUser).toHaveBeenCalledWith({ password: 'new-passw0rd', data: { password_set: true } });
    expect(document.body.textContent).toContain('Password changed');
  });

  it('changes nothing when the current password is wrong', async () => {
    checkCurrentPassword.mockResolvedValue({ ok: false, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } });
    await open();
    await type(inputs()[0], 'nope-nope'); await type(inputs()[1], 'new-passw0rd'); await type(inputs()[2], 'new-passw0rd');
    await send();
    expect(updateUser).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Your current password is not right');
  });

  it('says so when the new password breaks the rule or does not match', async () => {
    await open();
    for (const [a, b, msg] of [['sh0rt', 'sh0rt', 'at least 8'], ['lettersonly', 'lettersonly', 'one number'], ['1234567890', '1234567890', 'one letter'], ['new-passw0rd', 'new-passw1rd', 'do not match']]) {
      await type(inputs()[0], 'old-password'); await type(inputs()[1], a); await type(inputs()[2], b);
      await send();
      expect(document.body.querySelector('[role="alert"]').textContent).toContain(msg);
    }
    expect(checkCurrentPassword).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('allows the same password again, even if the sign-in service calls it a repeat', async () => {
    updateUser.mockResolvedValueOnce({ error: { code: 'same_password', message: 'New password should be different from the old password.' } });
    await open();
    for (const i of [0, 1, 2]) await type(inputs()[i], 'mcflurry1');
    await send();
    expect(document.body.textContent).toContain('Password changed');
  });

  it('does not ask for a current password on an account that never set one', async () => {
    signedIn(false);
    await open();
    expect(inputs().length).toBe(2);
    await type(inputs()[0], 'new-passw0rd'); await type(inputs()[1], 'new-passw0rd');
    await send();
    expect(checkCurrentPassword).not.toHaveBeenCalled();
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it('is on the Time Off profile and explained in Time Off Help', () => {
    const src = readFileSync('src/views/time-off.js', 'utf8');
    expect(src).toMatch(/h\(ChangeEmailBtn, \{ currentEmail: me\?\.email[^\n]*\n\s*h\(ChangePasswordBtn/);
    expect(src).toContain('How do I change my password or email?');
  });
});
