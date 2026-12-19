// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://meridian.test/"}
// @ts-nocheck
// Shared-phone privacy gate for Time Off field invites (2026-12-19).  #2578 wiped the snapshot on sign-out, but the snapshot writer
// (db/index.js, v6.242) is a serialized queue: a write already in flight plus a follow-up queued behind it would land AFTER the wipe and
// resurrect the previous user's data.  These tests run the REAL writer/loader (db/index.js), the REAL wipe (device-cache.js) and the REAL
// AuthGate; only OPFS itself (an in-memory directory whose writes are slow and gated) and the Worker transport are faked.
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

import { AuthGate } from '../components/AuthGate.js';
import { opfsSave, opfsSaveSoon, loadDsFromIDB } from '../db/index.js';
import { clearDeviceDataCache, SNAPSHOT_OWNER_KEY } from '../lib/device-cache.js';
import { configureLazyFill, ensureLazyFill, isLazyFillPending, _resetLazyFillForTests } from '../engine/metric-source.js';

// ── fake OPFS: files are committed on close() (like the real swap-file writable); every write() waits on `gate` ──
const fs = { files: new Map(), gate: null, writes: 0 };
const releaseGate = () => { const g = fs.gate; fs.gate = null; g && g(); };
const holdGate = () => { fs.gate = null; fs.holdP = new Promise(r => { fs.gate = r; }); };
function installFakeOpfs() {
  fs.files = new Map(); fs.gate = null; fs.holdP = null; fs.writes = 0;
  const dir = {
    async getFileHandle(name, opts) {
      if (!fs.files.has(name)) { if (!opts?.create) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } fs.files.set(name, ''); }
      return { async createWritable() {
        let buf = '';
        return {
          async write(c) { fs.writes++; if (fs.holdP) await fs.holdP; buf += c; },
          async close() { fs.files.set(name, buf); },
          async abort() {},
        };
      } };
    },
    async removeEntry(name) { if (!fs.files.has(name)) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } fs.files.delete(name); },
  };
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => dir } });
  // opfsLoad() talks to a Worker; serve the same in-memory file through the same message shape.
  globalThis.Worker = class {
    constructor() { this.l = new Set(); }
    addEventListener(t, f) { if (t === 'message') this.l.add(f); }
    removeEventListener(t, f) { this.l.delete(f); }
    postMessage() {
      const raw = fs.files.get('meridian-data.json');
      const msg = raw ? { cmd: 'load', ok: true, buf: new TextEncoder().encode(raw).buffer } : { cmd: 'load', ok: false, notFound: true };
      setTimeout(() => this.l.forEach(f => f({ data: msg })), 0);
    }
  };
}
const dsOf = tag => ({ laborRows: [{ loc: '3708', date: new Date('2026-12-15T00:00:00'), tag }], jobHours: [{ tag }] });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };

beforeEach(() => { installFakeOpfs(); localStorage.clear(); sessionStorage.clear(); _resetLazyFillForTests(); });

describe('(a) user A signs out while snapshot writes are pending', () => {
  it('nothing of A survives: in-flight write aborted, queued write dropped, coalesced save dropped, late saves refused', async () => {
    localStorage.setItem(SNAPSHOT_OWNER_KEY, 'A');
    localStorage.setItem('mf_glimpse_watermark', '2026-12-18');
    sessionStorage.setItem('mf_fresh_login_v1', JSON.stringify({ userId: 'A', at: 1 }));
    holdGate();                                        // every OPFS write now blocks mid-flight
    const inflight = opfsSave(dsOf('A-inflight'));     // write #1 starts and parks on the gate
    await new Promise(r => setTimeout(r, 20));
    const queued = opfsSave(dsOf('A-queued'));         // queued behind it in _wq
    const soon = opfsSaveSoon(dsOf('A-soon'));         // coalescing timer pending
    const settled = [];
    [inflight, queued, soon].forEach((p, i) => p.then(v => settled.push([i, v])));

    const wipe = clearDeviceDataCache({ signOut: true });
    releaseGate();                                     // the in-flight write would now finish and commit
    await wipe;
    await new Promise(r => setTimeout(r, 50));         // give any resurrected write time to land

    expect(fs.files.has('meridian-data.json')).toBe(false);
    expect(await opfsSave(dsOf('A-late'))).toBe(false);         // late save from A's unwinding app
    expect(await opfsSaveSoon(dsOf('A-late2'))).toBe(false);
    expect(fs.files.has('meridian-data.json')).toBe(false);
    expect(settled.every(([, v]) => v === false)).toBe(true);   // no watermark may advance on a wiped write
    expect(settled.length).toBe(3);
    expect(localStorage.getItem('mf_glimpse_watermark')).toBeNull();
    expect(localStorage.getItem(SNAPSHOT_OWNER_KEY)).toBeNull();
    expect(sessionStorage.getItem('mf_fresh_login_v1')).toBeNull();
  });

  it('lazy-fill state from A is reset and A\'s in-flight lazy fetch cannot write into the next user\'s ds', async () => {
    let resolveA; const setDsA = vi.fn();
    configureLazyFill({ setDs: setDsA, loaders: { wasteRows: () => new Promise(r => { resolveA = r; }) } });
    ensureLazyFill('wasteRows');
    expect(isLazyFillPending('wasteRows')).toBe(true);
    await clearDeviceDataCache({ signOut: true });
    expect(isLazyFillPending('wasteRows')).toBe(false);
    const setDsB = vi.fn(); const loaderB = vi.fn(async () => [{ b: 1 }]);
    configureLazyFill({ setDs: setDsB, loaders: { wasteRows: loaderB } });
    ensureLazyFill('wasteRows');                       // B fetches for itself (was 'loaded'/'pending' from A before the reset)
    expect(loaderB).toHaveBeenCalledTimes(1);
    resolveA([{ a: 'SECRET' }]); await new Promise(r => setTimeout(r, 0));
    expect(setDsA).not.toHaveBeenCalled();
    expect(setDsB).toHaveBeenCalledTimes(1);           // only B's own result landed
  });
});

// ── (b)/(c): through the real AuthGate; the child stands in for App's first paint by calling the same boot loader App calls ──
let painted;
function FirstPaint() {
  const [n, setN] = React.useState(null);
  React.useEffect(() => { loadDsFromIDB().then(r => { painted = r; setN((r.labor || []).length); }); }, []);
  return React.createElement('div', { 'data-testid': 'paint' }, n === null ? 'loading' : 'rows:' + n);
}
async function mount(session) {
  authCb.initial = session;
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement(FirstPaint))); });
  await tick();
  return { container, root };
}
const authAs = async (event, user) => { await act(async () => { authCb.cb(event, user ? { user: { id: user } } : null); }); await tick(8); };

describe('(b) user B signs in on the same device after A', () => {
  let ctx;
  afterEach(() => { act(() => ctx?.root.unmount()); ctx?.container.remove(); });

  it('B sees none of A\'s data on first paint (A sign-out raced a pending write; B signs in immediately)', async () => {
    ctx = await mount({ user: { id: 'A' } });          // A boots; claim stamps A as owner
    expect(ctx.container.textContent).toContain('rows:0');
    // A's data gets saved (a pending write is still queued when A signs out)
    expect(await opfsSave(dsOf('A-data'))).toBe(true);
    localStorage.setItem('mf_sched_watermark', '2026-12-18');
    holdGate();
    const pendingA = opfsSave(dsOf('A-pending'));
    await new Promise(r => setTimeout(r, 10));
    opfsSaveSoon(dsOf('A-soon'));
    await authAs('SIGNED_OUT', null);
    await authAs('SIGNED_IN', 'B');                    // B signs in immediately on the same phone ...
    releaseGate(); await pendingA;                     // ... and only THEN does A's parked write get to finish
    await new Promise(r => setTimeout(r, 3000));       // outlive the 2.5 s coalescing timer A left behind
    // first paint for B: the real boot loader finds nothing of A's
    expect(fs.files.has('meridian-data.json')).toBe(false);
    expect(localStorage.getItem('mf_sched_watermark')).toBeNull();
    expect(localStorage.getItem(SNAPSHOT_OWNER_KEY)).toBe('B');
    expect(JSON.stringify(painted)).not.toContain('A-');
    act(() => ctx.root.unmount()); ctx.container.remove();
    ctx = await mount({ user: { id: 'B' } });          // B's own cold boot
    expect(ctx.container.textContent).toContain('rows:0');
    // B's own saves work again (saves were only locked, not disabled)
    expect(await opfsSave(dsOf('B-data'))).toBe(true);
    expect(fs.files.get('meridian-data.json')).toContain('B-data');
    expect(fs.files.get('meridian-data.json')).not.toContain('A-');
  }, 15000);
});

describe('(c) restricted Time Off-only shell and forced sign-out', () => {
  let ctx;
  afterEach(() => { act(() => ctx?.root.unmount()); ctx?.container.remove(); });

  it('the restricted shell\'s Sign Out (SignOutBtn -> supabase.auth.signOut -> SIGNED_OUT) wipes the same way', async () => {
    const { SignOutBtn } = await import('../components/AuthGate.js');
    // Same wiring shell-minimal.js uses: its menu renders the real SignOutBtn.  signOut() fires SIGNED_OUT to AuthGate's listener.
    mockSupabase.auth.signOut.mockImplementation(async () => { authCb.cb('SIGNED_OUT', null); return { error: null }; });
    function Shell() { return React.createElement('div', null, React.createElement(SignOutBtn), React.createElement(FirstPaint)); }
    authCb.initial = { user: { id: 'TO' } };
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container); ctx = { container, root };
    await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement(Shell))); });
    await tick();
    expect(await opfsSave(dsOf('TO-data'))).toBe(true);
    localStorage.setItem('mf_timeoff_notif_prefs_v1', '{"push":true}');
    holdGate(); const pend = opfsSave(dsOf('TO-pending')); await new Promise(r => setTimeout(r, 10));
    const btn = [...container.querySelectorAll('button')].find(b => /sign out/i.test(b.textContent));
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); });
    releaseGate(); await pend; await tick(8);
    expect(fs.files.has('meridian-data.json')).toBe(false);
    expect(localStorage.getItem('mf_timeoff_notif_prefs_v1')).toBeNull();
  });

  it('a forced sign-out (admin_force_relogin gate -> signOut) leaves nothing behind', async () => {
    // the REAL resolveSessionSecurityGate (AuthGate.js) reads profiles.force_relogin_at through this chain
    mockSupabase.from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'gm', force_relogin_at: '2026-12-19T00:00:00Z' } }) }) }) }));
    let parked;
    mockSupabase.auth.signOut.mockImplementation(async () => {
      holdGate(); parked = opfsSave(dsOf('X-inflight'));   // a startup stage's snapshot write is mid-flight when the gate signs the session out
      await new Promise(r => setTimeout(r, 10));
      authCb.cb('SIGNED_OUT', null);
      setTimeout(releaseGate, 30);                         // it would finish AFTER the wipe started
      return { error: null };
    });
    localStorage.setItem(SNAPSHOT_OWNER_KEY, 'X');
    fs.files.set('meridian-data.json', JSON.stringify({ v: 8, labor: [{ loc: '3708', _d: '2026-12-15', tag: 'X-old' }] }));
    ctx = await mount({ user: { id: 'X' } });          // session restored, then force-relogin gate signs it out
    await tick(8); await parked; await new Promise(r => setTimeout(r, 60));
    expect(mockSupabase.auth.signOut).toHaveBeenCalled();
    expect(fs.files.has('meridian-data.json')).toBe(false);
    expect(localStorage.getItem(SNAPSHOT_OWNER_KEY)).toBeNull();
    delete mockSupabase.from;
  });
});
