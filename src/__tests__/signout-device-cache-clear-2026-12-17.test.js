// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://meridian.test/"}
// @ts-nocheck
// Shared-device privacy (2026-12-17): sign-out clears the saved data cache; a snapshot owned by a different user is discarded
// before App can seed from it; the SAME user keeps the fast path.  Rendered through the real AuthGate (the consumer), with OPFS
// observed through navigator.storage.getDirectory().removeEntry.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { mockSupabase, authCb } = vi.hoisted(() => {
  const ref = { cb: null, initial: null };
  const mockSupabase = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: vi.fn((cb) => { ref.cb = cb; cb('INITIAL_SESSION', ref.initial); return { data: { subscription: { unsubscribe: vi.fn() } } }; }),
    },
  };
  return { mockSupabase, authCb: ref };
});
vi.mock('../lib/supabase.js', () => ({
  supabase: mockSupabase,
  logAppAccess: vi.fn().mockResolvedValue({ error: null }),
  resolveSessionSecurityGate: vi.fn(),
}));
vi.mock('../lib/session-security.js', async (orig) => ({ ...(await orig()), resolveSessionSecurityGate: vi.fn(async () => ({ reason: 'ok', mustReauth: false })) }));

import { AuthGate } from '../components/AuthGate.js';

const removed = [];
let appMountedRemovedCount = null;
function Probe() { React.useEffect(() => { appMountedRemovedCount = removed.length; }, []); return React.createElement('div', null, 'app'); }

async function mount(session) {
  authCb.initial = session;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement(Probe))); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return { container, root };
}

const PREFS = { mf_settings: '{"theme":"command","colorMode":"dark"}', mf_app_open_v1: '{"u":"2026-12-17"}', mf_kpi_secs: '["a"]' };
const DATA = { mf_sched_watermark: '2026-12-16', mf_glimpse_watermark: '2026-12-16', mf_events: '[1]', mf_home_cache_v2: '{}', mf_sage_thread_v1: '{}' };
const seed = owner => {
  localStorage.clear();
  for (const [k, v] of Object.entries({ ...PREFS, ...DATA })) localStorage.setItem(k, v);
  localStorage.setItem('sb-abc-auth-token', 'AUTH');
  if (owner) localStorage.setItem('mf_snapshot_owner_v1', owner);
};

describe('device data cache vs sign-out / user change (through AuthGate)', () => {
  let ctx;
  beforeEach(() => {
    removed.length = 0; appMountedRemovedCount = null;
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => ({ removeEntry: async (n) => { removed.push(n); } }) } });
  });
  afterEach(() => { act(() => ctx?.root.unmount()); ctx?.container.remove(); });

  it('sign-out clears the snapshot and every data watermark, keeps preferences and Supabase auth', async () => {
    seed('u1');
    ctx = await mount({ user: { id: 'u1' } });
    expect(removed).toEqual([]);                       // same user booting: nothing cleared
    await act(async () => { authCb.cb('SIGNED_OUT', null); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(removed).toContain('meridian-data.json');
    for (const k of Object.keys(DATA)) expect(localStorage.getItem(k), k).toBeNull();
    expect(localStorage.getItem('mf_snapshot_owner_v1')).toBeNull();
    for (const [k, v] of Object.entries(PREFS)) expect(localStorage.getItem(k), k).toBe(v);
    expect(localStorage.getItem('sb-abc-auth-token')).toBe('AUTH');
  });

  it('a different user on boot (sign-out never ran) discards the snapshot BEFORE the app mounts, then stamps the new owner', async () => {
    seed('someone-else');
    ctx = await mount({ user: { id: 'u2' } });
    expect(removed).toContain('meridian-data.json');
    expect(appMountedRemovedCount).toBeGreaterThan(0); // already cleared when the app first rendered
    expect(localStorage.getItem('mf_sched_watermark')).toBeNull();
    expect(localStorage.getItem('mf_snapshot_owner_v1')).toBe('u2');
    expect(localStorage.getItem('mf_settings')).toBe(PREFS.mf_settings);
  });

  it('a device whose snapshot has no owner stamp is treated as unknown and cleared once', async () => {
    seed(null);
    ctx = await mount({ user: { id: 'u1' } });
    expect(removed).toContain('meridian-data.json');
    expect(localStorage.getItem('mf_snapshot_owner_v1')).toBe('u1');
  });

  it('the SAME user keeps the cached-first fast path (nothing cleared, watermarks intact)', async () => {
    seed('u1');
    ctx = await mount({ user: { id: 'u1' } });
    await act(async () => { authCb.cb('SIGNED_IN', { user: { id: 'u1' } }); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(removed).toEqual([]);
    for (const [k, v] of Object.entries(DATA)) expect(localStorage.getItem(k), k).toBe(v);
  });
});
