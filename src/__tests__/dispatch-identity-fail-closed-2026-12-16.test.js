// @vitest-environment happy-dom
// @ts-nocheck
// v6.166 re-review: REAL App mount tests for the identity fail-closed behavior. supabase-js getUser() does not throw for an
// AuthError (missing/revoked session, a retryable network error) -- it resolves { data: { user: null }, error }. The mount effect
// used to leave userRole on its local-dev 'admin' default and flip identityResolved, painting the full admin shell + Home for a
// signed-in session. These tests render the real <App/> against a fake client and assert what is on screen.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let getUserResult, profileRow, profileError, pendingAnnouncements;
const result = (data, error = null) => ({ data, error });
function builder(tbl) {
  const q = { tbl };
  const api = new Proxy({}, { get(_, k) {
    if (k === 'then') return (res, rej) => Promise.resolve(result([])).then(res, rej);
    if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(tbl === 'profiles' ? result(profileError ? null : profileRow, profileError || null) : result(null));
    return () => api;
  } });
  return api;
}
const fake = {
  auth: {
    getUser: async () => getUserResult(),
    getSession: async () => result({ session: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
  },
  from: (t) => builder(t),
  rpc: async () => result(null),
  functions: { invoke: async () => result(null) },
  storage: { from: () => ({ download: async () => result(null, { message: 'x' }), upload: async () => result(null) }) },
  channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; },
  removeChannel() {},
};
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  get supabase() { return fake; },
  loadPendingTimeOffAnnouncements: async () => pendingAnnouncements,
}));

const { default: App } = await import('../app/App.js');
const { ACCOUNT_SETUP_HEADLINE } = await import('../views/account-setup.js');
const h = React.createElement;

let root, container;
const origError = console.error;
beforeEach(() => {
  pendingAnnouncements = [];
  profileRow = null; profileError = null;
  try { localStorage.clear(); } catch {}
  console.error = () => {};
});
afterEach(() => { console.error = origError; try { act(() => root.unmount()); } catch {} container?.remove(); });

async function mountApp(url) {
  window.happyDOM.setURL(url);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(App)); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 40)); });
  return container;
}
const PROD = 'https://meridianbi.vercel.app/';
const LOCAL = 'http://localhost:3000/';

describe('getUser resolves {user:null, error} (it does not throw) on a real host', () => {
  it('fails CLOSED: the splash, not the admin shell + Home', async () => {
    getUserResult = () => result({ user: null }, { message: 'AuthRetryableFetchError: network' });
    const c = await mountApp(PROD);
    expect(c.textContent).toContain(ACCOUNT_SETUP_HEADLINE);
  });
  it('...even with no error object at all (session cleared under us)', async () => {
    getUserResult = () => result({ user: null }, null);
    const c = await mountApp(PROD);
    expect(c.textContent).toContain(ACCOUNT_SETUP_HEADLINE);
  });
  it('localhost keeps the dev bypass: no splash', async () => {
    getUserResult = () => result({ user: null }, null);
    const c = await mountApp(LOCAL);
    expect(c.textContent).not.toContain(ACCOUNT_SETUP_HEADLINE);
  });
});

describe('a signed-in user whose profile read errors or whose getUser throws also fails closed on a real host', () => {
  it('profile read ERRORS (an outage): splash', async () => {
    getUserResult = () => result({ user: { id: 'u1', email: 'a@x.test' } });
    profileError = { message: '522' };
    expect((await mountApp(PROD)).textContent).toContain(ACCOUNT_SETUP_HEADLINE);
  });
  it('getUser THROWS: splash', async () => {
    getUserResult = () => { throw new Error('boom'); };
    expect((await mountApp(PROD)).textContent).toContain(ACCOUNT_SETUP_HEADLINE);
  });
});

describe('an adopted-but-unassigned sign-up with a pending Time Off announcement sees the splash, not the Time Off modal', () => {
  const user = { id: 'u-new', email: 'new@x.test' };
  beforeEach(() => {
    getUserResult = () => result({ user });
    profileRow = { role: 'manager', name: 'New Signup', email: 'new@x.test', accessible_locs: ['__none__'], is_developer: false };
  });
  it('splash wins over the announcement gate', async () => {
    pendingAnnouncements = [{ readId: 'r1', title: 'ANNOUNCEMENT-TITLE-XYZ', body: 'b' }];
    const c = await mountApp(PROD);
    expect(c.textContent).toContain(ACCOUNT_SETUP_HEADLINE);
    expect(c.textContent + document.body.textContent).not.toContain('ANNOUNCEMENT-TITLE-XYZ');
  });
  it('control: the same announcement DOES show for someone who is not setup-only (gate untouched for everyone else)', async () => {
    profileRow = { ...profileRow, role: 'gm', accessible_locs: ['0003708'] };
    pendingAnnouncements = [{ readId: 'r1', title: 'ANNOUNCEMENT-TITLE-XYZ', body: 'b' }];
    await mountApp(PROD);
    expect(document.body.textContent).toContain('ANNOUNCEMENT-TITLE-XYZ');
    expect(document.body.textContent).not.toContain(ACCOUNT_SETUP_HEADLINE);
  });
});
