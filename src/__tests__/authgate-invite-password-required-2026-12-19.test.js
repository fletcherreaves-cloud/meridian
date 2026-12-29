// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-19: an invite / magic link signs the person straight in with no password.
// The first such sign-in must go to "set a password" (no skip) before the app opens; a password
// sign-in is never stopped. Mocked-supabase shape mirrors authgate-notification-consent.test.js.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { mockSupabase, getAuthStateCallback } = vi.hoisted(() => {
  let authStateCallback = null;
  const mockSupabase = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: vi.fn((cb) => {
        authStateCallback = cb;
        cb('INITIAL_SESSION', null);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
    },
  };
  return { mockSupabase, getAuthStateCallback: () => authStateCallback };
});

vi.mock('../lib/supabase.js', () => ({
  supabase: mockSupabase,
  logAppAccess: vi.fn().mockResolvedValue({ error: null }),
  setNotificationConsent: vi.fn().mockResolvedValue({ saved: true }),
}));
vi.mock('../lib/push-subscribe.js', () => ({
  detectPushCapability: vi.fn().mockResolvedValue('unsupported'),
  subscribeToPush: vi.fn().mockResolvedValue({ ok: true }),
}));

import { AuthGate, mustSetPasswordAfterSignIn, sessionAuthMethods } from '../components/AuthGate.js';

const b64url = (o) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = (methods) => `${b64url({ alg: 'HS256' })}.${b64url({ sub: 'u1', amr: methods.map(method => ({ method, timestamp: 1 })) })}.sig`;
const session = (methods, meta = {}) => ({ access_token: token(methods), user: { id: 'u1', user_metadata: meta } });

describe('mustSetPasswordAfterSignIn', () => {
  it('reads the sign-in methods from the access token', () => {
    expect(sessionAuthMethods(session(['otp']))).toEqual(['otp']);
    expect(sessionAuthMethods(session(['password']))).toEqual(['password']);
    expect(sessionAuthMethods({ access_token: 'not-a-jwt' })).toEqual([]);
    expect(sessionAuthMethods(null)).toEqual([]);
  });
  it('requires a password after a link or code sign-in with no password set', () => {
    for (const m of ['otp', 'magiclink', 'invite', 'recovery']) expect(mustSetPasswordAfterSignIn(session([m]))).toBe(true);
  });
  it('never stops a password sign-in, even for an account without the marker', () => {
    expect(mustSetPasswordAfterSignIn(session(['password']))).toBe(false);
    expect(mustSetPasswordAfterSignIn(session(['otp', 'password']))).toBe(false);
  });
  it('does not ask again once a password has been set through the app', () => {
    expect(mustSetPasswordAfterSignIn(session(['magiclink'], { password_set: true }))).toBe(false);
  });
  it('lets through a session whose method it cannot read', () => {
    expect(mustSetPasswordAfterSignIn({ user: { id: 'u1' } })).toBe(false);
    expect(mustSetPasswordAfterSignIn(null)).toBe(false);
  });
});

async function mount() {
  Object.defineProperty(window, 'location', {
    value: { ...window.location, hostname: 'meridianbi.vercel.app' }, writable: true,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement('div', null, 'APP-CONTENT'))); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}
async function signIn(event, s) {
  await act(async () => { getAuthStateCallback()(event, s); });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
}
function setValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const findBtn = (c, text) => Array.from(c.querySelectorAll('button')).find(b => b.textContent.includes(text));

describe('AuthGate: first sign-in from an invite link', () => {
  let container, root;
  beforeEach(() => { mockSupabase.auth.updateUser.mockClear(); });
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('shows the set-password screen with no skip, and marks the account once set', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['magiclink']));
    expect(container.textContent).not.toContain('APP-CONTENT');
    expect(container.textContent).toContain('Set a password to continue');
    expect(container.textContent).not.toContain('skip');

    const pw = container.querySelectorAll('input[type="password"]');
    await act(async () => { setValue(pw[0], 'correct-horse-9'); setValue(pw[1], 'correct-horse-9'); });
    await act(async () => { findBtn(container, 'Set Password & Enter').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(mockSupabase.auth.updateUser).toHaveBeenCalledWith({ password: 'correct-horse-9', data: { password_set: true } });
    expect(container.textContent).not.toContain('Set a password to continue');
  });

  it('also catches a restored link session that never set a password', async () => {
    ({ container, root } = await mount());
    await signIn('INITIAL_SESSION', session(['otp']));
    expect(container.textContent).toContain('Set a password to continue');
    expect(container.textContent).not.toContain('APP-CONTENT');
  });

  it('opens the app directly after a password sign-in', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['password']));
    expect(container.textContent).toContain('APP-CONTENT');
  });

  it('opens the app directly for a link sign-in once a password has been set', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['magiclink'], { password_set: true }));
    expect(container.textContent).toContain('APP-CONTENT');
  });

  const fill = async (value) => {
    const pw = container.querySelectorAll('input[type="password"]');
    await act(async () => { setValue(pw[0], value); setValue(pw[1], value); });
    await act(async () => { findBtn(container, 'Set Password & Enter').click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  };

  // Fletcher, 2026-12-29: a password that is set stays set unless the person or an admin changes it.
  it('stops asking in this tab once the password was set in another one', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['otp']));
    expect(container.textContent).toContain('Set a password to continue');
    await signIn('USER_UPDATED', session(['otp'], { password_set: true }));
    expect(container.textContent).not.toContain('Set a password to continue');
    expect(container.textContent).toContain('APP-CONTENT');
  });

  it('accepts the password the account already has', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['otp']));
    mockSupabase.auth.updateUser.mockResolvedValueOnce({ error: { code: 'same_password', message: 'New password should be different from the old password.' } });
    await fill('correct-horse-9');
    expect(container.textContent).not.toContain('Set a password to continue');
    expect(mockSupabase.auth.updateUser).toHaveBeenLastCalledWith({ data: { password_set: true } });
  });

  it('still shows any other error and stays on the screen', async () => {
    ({ container, root } = await mount());
    await signIn('SIGNED_IN', session(['otp']));
    mockSupabase.auth.updateUser.mockResolvedValueOnce({ error: { message: 'Password is too weak' } });
    await fill('correct-horse-9');
    expect(container.textContent).toContain('Set a password to continue');
  });

  it('asks the server first: an account whose password was set on another device is let in', async () => {
    mockSupabase.auth.getUser = vi.fn(async () => ({ data: { user: { id: 'u1', user_metadata: { password_set: true } } } }));
    ({ container, root } = await mount());
    await signIn('INITIAL_SESSION', session(['otp']));
    expect(container.textContent).toContain('APP-CONTENT');
    delete mockSupabase.auth.getUser;
  });
});
