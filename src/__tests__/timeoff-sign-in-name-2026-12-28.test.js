// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-28, after the first real invite: the screens around sign-in said "Meridian, Operations Intelligence" to
// people who only have Time Off, and told someone already signed in to ask for access. Renders the real AuthGate.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const S = vi.hoisted(() => ({ cb: null, profile: null, overrides: [] }));
vi.mock('../lib/supabase.js', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: S.profile }) }) }) }),
    auth: {
      signOut: async () => ({ error: null }), updateUser: async () => ({ error: null }),
      onAuthStateChange: cb => { S.cb = cb; cb('INITIAL_SESSION', null); return { data: { subscription: { unsubscribe() {} } } }; },
    },
  },
  logAppAccess: async () => ({}), setNotificationConsent: async () => ({}), loadPanelAccessOverrides: async () => S.overrides,
  clearForceRelogin: async () => ({}), writeTimeOffAuditLog: async () => {},
}));
vi.mock('../lib/push-subscribe.js', () => ({ detectPushCapability: async () => 'off', subscribeToPush: async () => ({ ok: true }), IOS_INSTALL_HINT: '' }));
import { AuthGate } from '../components/AuthGate.js';
import { SIGN_IN_APP_KEY } from '../lib/sign-in-app.js';
import { isDeviceDataKey } from '../lib/device-cache.js';

const roots = [];
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); });
async function open() {
  const el = document.createElement('div'); document.body.appendChild(el); const r = createRoot(el); roots.push([r, el]);
  await act(async () => { r.render(React.createElement(AuthGate, null, React.createElement('div', null, 'THE APP'))); }); await settle(); return el;
}
const link = { access_token: `x.${btoa(JSON.stringify({ amr: [{ method: 'otp' }] }))}.y`, user: { id: 'u1', user_metadata: {} } };
const signIn = async () => { await act(async () => { S.cb('SIGNED_IN', link); }); await settle(); };
async function setPassword(el) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const i of el.querySelectorAll('input')) await act(async () => { set.call(i, 'password-1'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { el.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle();
}
const ACCESS_NOTE = 'Contact your supervisor if you need access';
const where = window.location;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); S.overrides = []; S.profile = { role: 'sm_am_dm' };
  document.title = 'Meridian — McDOK';
  Object.defineProperty(window, 'location', { value: { ...where, hostname: 'meridianbi.vercel.app' }, writable: true, configurable: true });
});
afterEach(async () => { for (const [r, el] of roots.splice(0)) { await act(async () => r.unmount()); el.remove(); } Object.defineProperty(window, 'location', { value: where, writable: true, configurable: true }); });

describe('someone with Time Off only', () => {
  it('sees Time Off on every screen from sign-in to alerts, and no access note once signed in', async () => {
    S.overrides = buildTimeOffOnlyOverrideRows('u1');
    const el = await open();
    expect(el.textContent).toContain('Time Off'); expect(el.textContent).toContain(ACCESS_NOTE); expect(el.textContent).not.toMatch(/meridian|operations/i);
    expect(document.title).toBe('Time Off');
    await signIn();
    expect(el.textContent).toContain('Set a password'); expect(el.textContent).toContain('Time Off');
    expect(el.textContent).not.toMatch(/meridian|operations/i); expect(el.textContent).not.toContain(ACCESS_NOTE);
    await setPassword(el);
    expect(el.textContent).toContain('Enable Alerts'); expect(el.textContent).toContain('Time Off');
    expect(el.textContent).not.toMatch(/meridian|operations/i); expect(el.textContent).not.toContain(ACCESS_NOTE);
  });
});
describe('someone with the full app', () => {
  it('gets Meridian back once they sign in, and next time on this device', async () => {
    S.profile = { role: 'admin' };
    const el = await open(); await signIn();
    expect(el.textContent).toContain('Meridian'); expect(el.textContent).toContain('Operations Intelligence');
    expect(document.title).toBe('Meridian — McDOK');
    expect(localStorage.getItem(SIGN_IN_APP_KEY)).toBe('full');
    expect(isDeviceDataKey(SIGN_IN_APP_KEY)).toBe(false); // sign-out leaves it alone
    expect((await open()).textContent).toContain('Meridian');
  });
});
