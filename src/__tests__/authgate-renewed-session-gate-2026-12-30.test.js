// @vitest-environment happy-dom
// @ts-nocheck
// Reopening the app with a saved sign-in older than an hour: supabase-js renews it first and reports TOKEN_REFRESHED before
// INITIAL_SESSION. The app must not open on that renewal; the Time Off-only check runs on INITIAL_SESSION. Plus the password tips.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { state, clearPw, signOutMock, updateUserMock, mockSupabase } = vi.hoisted(() => {
  const state = { cb: null, overrides: [], role: 'gm', hold: null, askPw: null };
  const clearPw = vi.fn().mockResolvedValue({ error: null });
  const signOutMock = vi.fn().mockResolvedValue({ error: null });
  const updateUserMock = vi.fn().mockResolvedValue({ error: null });
  const mockSupabase = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { if (state.hold) await state.hold; return { data: { role: state.role, new_password_required_at: state.askPw }, error: null }; } }) }) }),
    auth: {
      signOut: (...a) => signOutMock(...a),
      updateUser: (...a) => updateUserMock(...a),
      getUser: async () => ({ data: { user: null } }),
      onAuthStateChange: cb => { state.cb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    },
  };
  return { state, clearPw, signOutMock, updateUserMock, mockSupabase };
});
vi.mock('../lib/supabase.js', () => ({
  supabase: mockSupabase,
  logAppAccess: vi.fn().mockResolvedValue({ error: null }),
  setNotificationConsent: vi.fn().mockResolvedValue({ saved: true }),
  loadPanelAccessOverrides: async () => state.overrides,
  clearForceRelogin: vi.fn().mockResolvedValue({ error: null, cleared: false }),
  clearNewPasswordRequired: () => clearPw(),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../lib/fresh-login.js', () => ({ isLinkLanding: () => false, askOtherTabs: async () => false, answerOtherTabs: () => () => {} }));

import { AuthGate, writeFreshLoginProof } from '../components/AuthGate.js';
import { friendlyAuthError } from '../lib/auth-errors.js';

const session = { user: { id: 'u1', user_metadata: { password_set: true } }, access_token: 'x' };
let appMounts = 0;
function App() { React.useEffect(() => { appMounts++; }, []); return React.createElement('div', null, 'THE APP'); }
let container, root;
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); });
const fire = async (event, s) => { await act(async () => { state.cb(event, s); }); await settle(); };

beforeEach(async () => {
  appMounts = 0; state.overrides = []; state.role = 'gm'; state.hold = null; state.askPw = null; clearPw.mockClear(); updateUserMock.mockClear(); sessionStorage.clear(); signOutMock.mockClear();
  Object.defineProperty(window, 'location', { value: { ...window.location, hostname: 'meridianbi.vercel.app' }, writable: true });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement(App))); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('a saved sign-in renewed on reopening', () => {
  it('Time Off-only: the app never opens, not even briefly, and the sign-in screen shows', async () => {
    state.overrides = buildTimeOffOnlyOverrideRows('u1');
    await fire('TOKEN_REFRESHED', session);
    expect(appMounts).toBe(0);
    expect(container.textContent).not.toContain('THE APP');
    await fire('INITIAL_SESSION', session);
    expect(appMounts).toBe(0);
    expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
    expect(container.textContent).toContain('Sign In');
  });
  it('Time Off-only: a renewal that lands while the check is still reading does not open the app either', async () => {
    state.overrides = buildTimeOffOnlyOverrideRows('u1');
    let release; state.hold = new Promise(r => { release = r; });
    await fire('INITIAL_SESSION', session);
    await fire('TOKEN_REFRESHED', session);
    expect(appMounts).toBe(0);
    release(); await settle();
    expect(appMounts).toBe(0);
    expect(container.textContent).toContain('Sign In');
  });
  it('full-app user: still opens straight in, once', async () => {
    state.role = 'owner';
    await fire('TOKEN_REFRESHED', session);
    await fire('INITIAL_SESSION', session);
    expect(container.textContent).toContain('THE APP');
    expect(appMounts).toBe(1);
    await fire('TOKEN_REFRESHED', session);   // the hourly renewal while using the app
    expect(container.textContent).toContain('THE APP');
    expect(appMounts).toBe(1);
  });
  it('Time Off-only, signed in on this tab: a refresh of the page keeps them in', async () => {
    state.overrides = buildTimeOffOnlyOverrideRows('u1'); writeFreshLoginProof('u1');
    await fire('TOKEN_REFRESHED', session);
    await fire('INITIAL_SESSION', session);
    expect(container.textContent).toContain('THE APP');
    expect(signOutMock).not.toHaveBeenCalled();
  });
});

describe('password tips', () => {
  const RAW = 'Password is known to be weak and easy to guess, please choose a different one.';
  it('the turned-down message says why and what to try', () => {
    expect(friendlyAuthError({ message: RAW })).toMatch(/too common.*three unrelated words and a number/i);
  });
  it('the set-password screen shows the tip before anyone types', async () => {
    const jwt = 'h.' + btoa(JSON.stringify({ amr: [{ method: 'magiclink' }] })) + '.s';
    await fire('SIGNED_IN', { user: { id: 'u2', user_metadata: {} }, access_token: jwt });
    expect(container.textContent).toContain('Set Password & Enter');
    expect(container.querySelector('[data-testid="password-tip"]').textContent).toBe('Use at least 8 characters, with at least one letter and one number.');
    updateUserMock.mockResolvedValueOnce({ error: { message: RAW } });
    const set = (i, v) => { const el = container.querySelectorAll('input[type="password"]')[i]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    await act(async () => { set(0, 'Summer2026'); set(1, 'Summer2026'); });
    await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    const box = container.querySelector('[role="alert"]');
    expect(box.textContent).toMatch(/too common/);
    expect(box.getAttribute('style')).not.toMatch(/1c0a0a|28, ?10, ?10/);   // readable on the light sign-in card
  });
});

describe('an admin asked for a new password', () => {
  const type = async v => { for (const i of [0, 1]) await act(async () => { const el = container.querySelectorAll('input[type="password"]')[i]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
  const send = async () => { await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
  for (const event of ['INITIAL_SESSION', 'SIGNED_IN']) it(`${event}: asked before the app opens, then straight in once it is saved`, async () => {
    state.role = 'owner'; state.askPw = '2026-12-30T00:00:00Z';
    await fire(event, session);
    expect(appMounts).toBe(0);
    expect(container.textContent).toContain('Please choose a password to continue');
    expect(container.textContent).not.toContain('skip');
    await type('lettersonly'); await send();
    expect(updateUserMock).not.toHaveBeenCalled(); expect(clearPw).not.toHaveBeenCalled();
    await type('mcflurry1'); await send();
    expect(updateUserMock).toHaveBeenCalledTimes(1); expect(clearPw).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('THE APP');
  });
  it('nobody asked: no password screen', async () => {
    state.role = 'owner'; await fire('INITIAL_SESSION', session);
    expect(container.textContent).toContain('THE APP'); expect(clearPw).not.toHaveBeenCalled();
  });
});
