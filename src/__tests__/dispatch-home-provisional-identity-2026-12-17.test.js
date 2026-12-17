// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://meridian.test/"}
// @ts-nocheck
// Provisional identity (card follow-up, Fletcher-approved 2026-12-17): a second open paints the REMEMBERED role's Home from the cached ds
// while AuthGate's profile + overrides reads are in flight.  Guardrails under test:
//  1 stamp + local stored session agree, <36 h, not cleared   2 writes blocked until confirmed   3 every mismatch kind drops it
//  4 Time-Off-only / force-relogin never get it               5 overrides come from the stamp and reconciliation replaces them
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const H = vi.hoisted(() => ({ profile: null, authCb: null, writes: [] }));
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  const builder = () => { const b = { select() { return b; }, eq() { return b; }, maybeSingle: () => Promise.resolve({ data: H.profile, error: null }) }; return b; };
  return { ...actual,
    supabase: { auth: { onAuthStateChange: cb => { H.authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; }, signOut: () => Promise.resolve(), getSession: () => Promise.resolve({ data: { session: null } }) },
      from: () => builder() },
    loadPanelAccessOverrides: () => Promise.resolve([{ panelId: 'x' }]),
    logAppAccess: () => Promise.resolve(), setNotificationConsent: () => Promise.resolve(), clearForceRelogin: () => Promise.resolve({ cleared: false }), writeTimeOffAuditLog: () => Promise.resolve() };
});

const HC = await import('../engine/home-cache.js');
const PG = await import('../lib/provisional-guard.js');
const PI = await import('../lib/provisional-identity.js');
const { AuthGate } = await import('../components/AuthGate.js');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.now();
const SESSION_KEY = 'sb-abc-auth-token';
const storeSession = id => localStorage.setItem(SESSION_KEY, JSON.stringify({ access_token: 't', user: { id } }));
const stamp = (over = {}) => HC.writeHomeCacheStamp('u1', { role: 'gm', accessibleLocs: ['3708'], isDeveloper: false, timeOffOnly: false, overrides: [{ panelId: 'cached' }], ...over });
const real = (over = {}) => ({ role: 'gm', accessibleLocs: ['3708'], isDeveloper: false, timeOffOnly: false, ...over });

beforeEach(() => { localStorage.clear(); PI.abandonProvisional(); PG.setProvisionalMode(false); H.profile = null; H.authCb = null; });

describe('guardrail 1 -- when a provisional identity is allowed (pure)', () => {
  it('stored session id == stamp id, fresh, with role/scope/overrides captured in the stamp', () => {
    storeSession('u1'); stamp();
    const p = HC.provisionalIdentityFromStamp();
    expect(p).toMatchObject({ userId: 'u1', role: 'gm', accessibleLocs: ['3708'], isDeveloper: false, overrides: [{ panelId: 'cached' }] });
  });
  it('refused: no stored session, another user\'s session, stale (>36 h), cleared by claimHomeCache, no role', () => {
    stamp();
    expect(HC.provisionalIdentityFromStamp()).toBeNull();                       // nothing stored locally
    storeSession('someone-else'); expect(HC.provisionalIdentityFromStamp()).toBeNull();
    storeSession('u1'); expect(HC.provisionalIdentityFromStamp({ now: NOW + 37 * 3600e3 })).toBeNull();
    HC.claimHomeCache('u2'); expect(HC.provisionalIdentityFromStamp()).toBeNull();   // another user identified -> stamp gone
    HC.writeHomeCacheStamp('u1', { accessibleLocs: ['3708'] }); expect(HC.provisionalIdentityFromStamp()).toBeNull(); // no role recorded
  });
  it('reads the stored session LOCALLY: no network (no fetch is touched)', () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f); storeSession('u1'); stamp();
    HC.provisionalIdentityFromStamp(); expect(f).not.toHaveBeenCalled(); vi.unstubAllGlobals();
  });
});

describe('guardrail 4 -- Time-Off-only restricted users never get provisional paint', () => {
  it('a stamp recorded for a restricted user yields no provisional identity (outline only)', () => {
    storeSession('u1'); stamp({ role: 'manager', timeOffOnly: true });
    expect(HC.provisionalIdentityFromStamp()).toBeNull();
  });
});

describe('guardrail 3 -- reconcile: one test per mismatch kind (pure)', () => {
  const prov = { role: 'gm', accessibleLocs: ['3708'], isDeveloper: false };
  it('agreement -> no mismatch', () => expect(HC.reconcileIdentity(prov, real())).toEqual([]));
  it('role changed', () => expect(HC.reconcileIdentity(prov, real({ role: 'admin' }))).toContain('role'));
  it('scope changed', () => expect(HC.reconcileIdentity(prov, real({ accessibleLocs: ['3708', '5183'] }))).toContain('scope'));
  it('scope widened to all stores', () => expect(HC.reconcileIdentity(prov, real({ accessibleLocs: null }))).toContain('scope'));
  it('now Time-Off-only restricted', () => expect(HC.reconcileIdentity(prov, real({ timeOffOnly: true }))).toContain('restriction'));
  it('disabled or merged', () => expect(HC.reconcileIdentity(prov, { disabledOrMerged: true })).toContain('disabled-or-merged'));
  it('force re-login requested after the stamp', () => expect(HC.reconcileIdentity(prov, { forceRelogin: true })).toContain('force-relogin'));
  it('developer flag changed', () => expect(HC.reconcileIdentity(prov, real({ isDeveloper: true }))).toContain('developer'));
  it('no server answer at all is a mismatch, never a pass', () => expect(HC.reconcileIdentity(prov, null)).toEqual(['no-identity']));
});

describe('guardrail 2 -- no writes while provisional (the twin of the View-as preview guard)', () => {
  function client() {
    const calls = [];
    const b = t => ({ select() { return Promise.resolve({ data: [1] }); }, insert() { calls.push(t + '.insert'); return Promise.resolve({ data: 'w' }); },
      update() { calls.push(t + '.update'); return Promise.resolve({ data: 'w' }); }, upsert() { calls.push(t + '.upsert'); return Promise.resolve({ data: 'w' }); }, delete() { calls.push(t + '.delete'); return Promise.resolve({ data: 'w' }); } });
    return { calls, c: PG.wrapProvisionalClient({ from: t => b(t), rpc: n => { calls.push('rpc.' + n); return Promise.resolve({ data: 'w' }); },
      storage: { from: () => ({ upload() { calls.push('upload'); return Promise.resolve({ data: 'w' }); }, download() { return Promise.resolve({ data: 'r' }); } }) }, auth: { x: 1 } }) };
  }
  it('while on: insert/update/upsert/delete, mutating RPC and storage upload are refused; reads, read-only RPC-less paths and auth pass', async () => {
    const { calls, c } = client(); PG.setProvisionalMode(true);
    for (const m of ['insert', 'update', 'upsert', 'delete']) { const r = await c.from('t')[m]({}); expect(r.error.code).toBe('PROVISIONAL_READONLY'); }
    expect((await c.rpc('some_mutation')).error.code).toBe('PROVISIONAL_READONLY');
    expect((await c.storage.from('b').upload('p', 'x')).error.code).toBe('PROVISIONAL_READONLY');
    expect((await c.from('t').select()).data).toEqual([1]);
    expect((await c.storage.from('b').download('p')).data).toBe('r');
    expect(c.auth.x).toBe(1);
    expect(calls).toEqual([]);                                                   // nothing reached the underlying client
  });
  it('once confirmed the same calls go through', async () => {
    const { calls, c } = client(); PG.setProvisionalMode(true); PG.setProvisionalMode(false);
    await c.from('t').upsert({}); await c.rpc('some_mutation');
    expect(calls).toEqual(['t.upsert', 'rpc.some_mutation']);
  });
  it('the shared app client is wrapped (a revert of the supabase.js wiring would let writes through)', async () => {
    const src = (await import('node:fs')).readFileSync('src/lib/supabase.js', 'utf8');
    expect(src).toMatch(/wrapProvisionalClient\(createClient\(URL, KEY\)\)/);
  });
});

describe('resolveProvisional -- confirm lifts the guard, mismatch keeps it and reloads under the real identity', () => {
  const prov = { userId: 'u1', role: 'gm', accessibleLocs: ['3708'], isDeveloper: false, overrides: [] };
  it('agreement: guard lifted, stamp kept, no reload', () => {
    stamp(); PI.beginProvisional(prov); expect(PG.isProvisionalMode()).toBe(true);
    const reload = vi.fn(); const r = PI.resolveProvisional(real(), { reload });
    expect(r.ok).toBe(true); expect(PG.isProvisionalMode()).toBe(false); expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(HC.HOME_CACHE_KEY)).not.toBeNull();
  });
  for (const [name, r] of [['role', real({ role: 'admin' })], ['scope', real({ accessibleLocs: ['5183'] })], ['restriction', real({ timeOffOnly: true })],
    ['disabled/merged', { disabledOrMerged: true }], ['force_relogin', { forceRelogin: true }]]) {
    it(`mismatch (${name}): stamp cleared, guard stays on, page reloads to render the real identity`, () => {
      stamp(); PI.beginProvisional(prov); const reload = vi.fn();
      const res = PI.resolveProvisional(r, { reload });
      expect(res.ok).toBe(false); expect(res.kinds.length).toBeGreaterThan(0);
      expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull();
      expect(PG.isProvisionalMode()).toBe(true); expect(reload).toHaveBeenCalledTimes(1);
    });
  }
  it('a server read that never answers: the watchdog clears the stamp and reloads; it never lifts the guard', () => {
    vi.useFakeTimers(); stamp(); const reload = vi.fn();
    PI.beginProvisional(prov, { reload, maxWaitMs: 1000 }); vi.advanceTimersByTime(1001);
    expect(reload).toHaveBeenCalledTimes(1); expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull(); expect(PG.isProvisionalMode()).toBe(true);
    vi.useRealTimers();
  });
});

describe('AuthGate -- the real consumer (would still pass if the wiring were reverted? no: these render it)', () => {
  const Child = () => React.createElement('div', { 'data-app': '1' }, 'APP');
  function mountGate() {
    const c = document.createElement('div'); document.body.appendChild(c); const root = createRoot(c);
    act(() => root.render(React.createElement(AuthGate, null, React.createElement(Child))));
    return { c, unmount: () => { act(() => root.unmount()); c.remove(); } };
  }
  const profile = (over = {}) => ({ role: 'gm', force_relogin_at: null, merged_into: null, disabled_at: null, name: 'M', email: 'm@x', accessible_locs: ['3708'], is_developer: false, ...over });
  const fireInitial = async () => { await act(async () => { H.authCb('INITIAL_SESSION', { user: { id: 'u1' } }); await new Promise(r => setTimeout(r, 30)); }); };

  it('stamp + stored session: the APP mounts immediately (not the outline) and writes are blocked until the server answers', () => {
    storeSession('u1'); stamp(); const { c, unmount } = mountGate();
    expect(c.querySelector('[data-app]')).toBeTruthy(); expect(c.querySelector('[data-home-outline]')).toBeNull();
    expect(PG.isProvisionalMode()).toBe(true); unmount();
  });
  it('no stamp (first-ever open): the outline, nothing provisional', () => {
    storeSession('u1'); const { c, unmount } = mountGate();
    expect(c.querySelector('[data-home-outline]')).toBeTruthy(); expect(c.querySelector('[data-app]')).toBeNull(); expect(PG.isProvisionalMode()).toBe(false); unmount();
  });
  it('Time-Off-only stamp: outline only', () => {
    storeSession('u1'); stamp({ timeOffOnly: true }); const { c, unmount } = mountGate();
    expect(c.querySelector('[data-app]')).toBeNull(); expect(c.querySelector('[data-home-outline]')).toBeTruthy(); unmount();
  });
  it('server agrees: guard lifted, app stays mounted, stamp kept', async () => {
    storeSession('u1'); stamp(); H.profile = profile(); const { c, unmount } = mountGate();
    await fireInitial();
    expect(PG.isProvisionalMode()).toBe(false); expect(c.querySelector('[data-app]')).toBeTruthy(); expect(localStorage.getItem(HC.HOME_CACHE_KEY)).not.toBeNull(); unmount();
  });
  it('server says the role changed: stamp cleared, guard stays on until the reload', async () => {
    storeSession('u1'); stamp(); H.profile = profile({ role: 'admin', accessible_locs: null });
    const reload = vi.fn(); const orig = window.location; Object.defineProperty(window, 'location', { value: { ...orig, hostname: 'meridian.test', reload }, configurable: true });
    const { unmount } = mountGate(); await fireInitial();
    expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull(); expect(PG.isProvisionalMode()).toBe(true); expect(reload).toHaveBeenCalled();
    unmount(); Object.defineProperty(window, 'location', { value: orig, configurable: true });
  });
  it('server says merged: stamp cleared and the existing blocked screen takes over (no app)', async () => {
    storeSession('u1'); stamp(); H.profile = profile({ merged_into: 'other' }); const { c, unmount } = mountGate();
    await fireInitial();
    expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull(); expect(c.querySelector('[data-app]')).toBeNull(); unmount();
  });
  it('no session after all (expired/signed out elsewhere): provisional dropped, login screen', async () => {
    storeSession('u1'); stamp(); const { c, unmount } = mountGate();
    await act(async () => { H.authCb('INITIAL_SESSION', null); await new Promise(r => setTimeout(r, 20)); });
    expect(c.querySelector('[data-app]')).toBeNull(); expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull(); unmount();
  });
});
