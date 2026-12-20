// @vitest-environment happy-dom
// @ts-nocheck
// Owner decision 2026-12-20: keep passwords, and add "get a code by email" as a second way in,
// next to Forgot password. "Sign in with an email code" sends a 6-digit code (or takes the one
// already in an invite email) and signs the person in WITHOUT resetting their password. Forgot
// password still ends on "choose a new password". A first-time person with no password yet is
// still made to set one (mustSetPasswordAfterSignIn, v6.269). Measured live the same day: a
// magic-link email's 6-digit code verifies with verifyOtp({ type: 'email' }).
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const H = vi.hoisted(() => ({ cb: null, next: null }));
const { mockSupabase } = vi.hoisted(() => ({
  mockSupabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: vi.fn((cb) => { H.cb = cb; cb('INITIAL_SESSION', null); return { data: { subscription: { unsubscribe: vi.fn() } } }; }),
      signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
      verifyOtp: vi.fn(async () => { await H.cb('SIGNED_IN', H.next); return { error: null }; }),
      signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}));
vi.mock('../lib/supabase.js', () => ({
  supabase: mockSupabase,
  logAppAccess: vi.fn().mockResolvedValue({ error: null }),
  setNotificationConsent: vi.fn().mockResolvedValue({ saved: true }),
}));
vi.mock('../lib/push-subscribe.js', () => ({
  detectPushCapability: vi.fn().mockResolvedValue('unsupported'),
  subscribeToPush: vi.fn().mockResolvedValue({ ok: true }),
}));

import { AuthGate } from '../components/AuthGate.js';

const b64url = (o) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sessionFor = (meta) => ({
  access_token: `${b64url({ alg: 'HS256' })}.${b64url({ sub: 'u1', amr: [{ method: 'otp', timestamp: 1 }] })}.sig`,
  user: { id: 'u1', user_metadata: meta },
});

let root, host;
afterEach(() => { act(() => root?.unmount()); host?.remove(); vi.clearAllMocks(); H.next = null; });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const byText = (t) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === t);
const type = (input, value) => act(() => {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true }));
});

async function mount() {
  // 'localhost' bypasses AuthGate entirely -- override so the real sign-in flow runs.
  Object.defineProperty(window, 'location', { value: { ...window.location, hostname: 'meridianbi.vercel.app' }, writable: true });
  host = document.createElement('div'); document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement('div', null, 'APP-OPEN'))); });
  await flush();
}
async function enterCode() {
  type(host.querySelector('input[inputmode="numeric"]'), '123456');
  await act(async () => { byText('Verify Code').click(); });
  await flush();
}

describe('sign-in screen: email code as a second way in', () => {
  it('shows Sign in with an email code next to Forgot password?', async () => {
    await mount();
    expect(byText('Forgot password?')).toBeTruthy();
    expect(byText('Sign in with an email code')).toBeTruthy();
  });

  it('emails a code and signs in without touching the password', async () => {
    H.next = sessionFor({ password_set: true });
    await mount();
    await act(async () => { byText('Sign in with an email code').click(); });
    type(host.querySelector('input[type="email"]'), 'person@example.com');
    await act(async () => { byText('Email me a code').click(); });
    await flush();
    expect(mockSupabase.auth.signInWithOtp).toHaveBeenCalledWith({ email: 'person@example.com', options: { shouldCreateUser: false } });
    expect(host.textContent).toContain('We sent a 6-digit code to');
    await enterCode();
    expect(mockSupabase.auth.verifyOtp).toHaveBeenCalledWith({ email: 'person@example.com', token: '123456', type: 'email' });
    expect(mockSupabase.auth.updateUser).not.toHaveBeenCalled();
    expect(host.querySelectorAll('input[type="password"]')).toHaveLength(0);
    expect(host.textContent).toContain('APP-OPEN');
  });

  it('"I already have a code" goes to the code box without sending a new one', async () => {
    H.next = sessionFor({ password_set: true });
    await mount();
    await act(async () => { byText('Sign in with an email code').click(); });
    type(host.querySelector('input[type="email"]'), 'person@example.com');
    await act(async () => { byText('I already have a code').click(); });
    await flush();
    expect(mockSupabase.auth.signInWithOtp).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Enter the 6-digit code from the email sent to');
    await enterCode();
    expect(host.textContent).toContain('APP-OPEN');
  });

  it('a first-time person with no password yet still has to set one', async () => {
    H.next = sessionFor({});
    await mount();
    await act(async () => { byText('Sign in with an email code').click(); });
    type(host.querySelector('input[type="email"]'), 'new@example.com');
    await act(async () => { byText('I already have a code').click(); });
    await flush();
    await enterCode();
    expect(host.querySelectorAll('input[type="password"]').length).toBeGreaterThanOrEqual(2);
    expect(host.textContent).not.toContain('APP-OPEN');
  });

  it('Forgot password? still sends a code and then asks for a new password', async () => {
    H.next = sessionFor({ password_set: true });
    await mount();
    await act(async () => { byText('Forgot password?').click(); });
    type(host.querySelector('input[type="email"]'), 'person@example.com');
    await act(async () => { byText('Send Code').click(); });
    await flush();
    expect(mockSupabase.auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(byText('I already have a code')).toBeFalsy();
    await enterCode();
    expect(host.querySelectorAll('input[type="password"]').length).toBeGreaterThanOrEqual(2);
  });
});

describe('password sign-in records the password marker for older accounts', () => {
  const pwSession = (meta) => ({
    access_token: `${b64url({ alg: 'HS256' })}.${b64url({ sub: 'u1', amr: [{ method: 'password', timestamp: 1 }] })}.sig`,
    user: { id: 'u1', user_metadata: meta },
  });
  it('sets password_set after a password sign-in when it is missing', async () => {
    await mount();
    await act(async () => { await H.cb('SIGNED_IN', pwSession({})); });
    await flush();
    expect(mockSupabase.auth.updateUser).toHaveBeenCalledWith({ data: { password_set: true } });
    expect(host.textContent).toContain('APP-OPEN');
  });
  it('leaves it alone when the marker is already there', async () => {
    await mount();
    await act(async () => { await H.cb('SIGNED_IN', pwSession({ password_set: true })); });
    await flush();
    expect(mockSupabase.auth.updateUser).not.toHaveBeenCalled();
  });
});
