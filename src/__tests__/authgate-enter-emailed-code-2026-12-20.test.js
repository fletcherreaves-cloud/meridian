// @vitest-environment happy-dom
// @ts-nocheck
// Time Off go-live review, 2026-12-20: the invite / sign-in email says "Or enter this code on the
// sign-in screen", but the sign-in screen had no code box. The only one sat behind "Forgot
// password?", which sends a NEW code first and so replaces the one in the email. "Have a code from
// your email?" now goes straight to the code box. Measured live the same day: a magic-link email's
// 6-digit code verifies with verifyOtp({ type: 'email' }), the call the code box makes.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { mockSupabase } = vi.hoisted(() => ({
  mockSupabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: vi.fn((cb) => { cb('INITIAL_SESSION', null); return { data: { subscription: { unsubscribe: vi.fn() } } }; }),
      signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
      verifyOtp: vi.fn().mockResolvedValue({ error: null }),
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

let root, host;
afterEach(() => { act(() => root?.unmount()); host?.remove(); vi.clearAllMocks(); });

const flush = async () => { await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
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
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement('div', null, 'APP'))); });
  await flush();
}

describe('sign-in screen: enter the code from the email', () => {
  it('offers the link next to Forgot password?', async () => {
    await mount();
    expect(byText('Forgot password?')).toBeTruthy();
    expect(byText('Have a code from your email?')).toBeTruthy();
  });

  it('goes to the code box without sending a new code, then verifies the emailed code', async () => {
    await mount();
    await act(async () => { byText('Have a code from your email?').click(); });
    expect(host.textContent).toContain('Enter the email address the code was sent to');
    type(host.querySelector('input[type="email"]'), 'person@example.com');
    await act(async () => { byText('Next').click(); });
    await flush();
    expect(mockSupabase.auth.signInWithOtp).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Enter the 6-digit code from the email sent to');
    type(host.querySelector('input[inputmode="numeric"]'), '123456');
    await act(async () => { byText('Verify Code').click(); });
    await flush();
    expect(mockSupabase.auth.verifyOtp).toHaveBeenCalledWith({ email: 'person@example.com', token: '123456', type: 'email' });
  });

  it('Forgot password? still sends a fresh code, as before', async () => {
    await mount();
    await act(async () => { byText('Forgot password?').click(); });
    type(host.querySelector('input[type="email"]'), 'person@example.com');
    await act(async () => { byText('Send Code').click(); });
    await flush();
    expect(mockSupabase.auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('We sent a 6-digit code to');
  });
});
