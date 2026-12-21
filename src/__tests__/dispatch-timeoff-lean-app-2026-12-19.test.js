// @vitest-environment happy-dom
// @ts-nocheck
// S1 (2026-12-19): the REAL <App/> for a Time-Off-only user (lean flag set by AuthGate) requests only Time Off tables -- no operational stream, no snapshot restore,
// no storage fetch -- and still renders the Time Off shell (header, notification bell, Help, avatar/sign-out).  A full user (flag unset) still starts the
// operational stages, i.e. this gate is the only difference.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildTimeOffOnlyOverrideRows, TIMEOFF_ONLY_SENTINEL } from '../engine/permissions.js';
import { setLeanTimeOffStartup, _resetLeanStartupForTests } from '../lib/lean-startup.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const calls = [];      // { tbl }
const storage = [];    // storage.from(...) calls
const result = (data, error = null) => ({ data, error });
let overrides = [];
function builder(tbl) {
  calls.push({ tbl });
  const api = new Proxy({}, { get(_, k) {
    if (k === 'then') return (res, rej) => Promise.resolve(result(tbl === 'panel_access_overrides' ? overrides : [])).then(res, rej);
    if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(tbl === 'profiles' ? result({ role: 'sm_am_dm', name: 'T', email: 't@x.test', accessible_locs: ['3708'], is_developer: false }) : result(null));
    return () => api;
  } });
  return api;
}
const fake = {
  auth: { getUser: async () => result({ user: { id: 'u1', email: 't@x.test' } }), getSession: async () => result({ session: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }) },
  from: (t) => builder(t), rpc: async (n) => { calls.push({ tbl: 'rpc:' + n }); return result(null); }, functions: { invoke: async () => result(null) },
  storage: { from: (b) => { storage.push(b); return { download: async () => result(null, { message: 'x' }), upload: async () => result(null) }; } },
  channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; }, removeChannel() {},
};
vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fake }));

const { default: App } = await import('../app/App.js');
const h = React.createElement;
let root, container;
const origError = console.error;
beforeEach(() => { calls.length = 0; storage.length = 0; try { localStorage.clear(); } catch {} console.error = () => {}; overrides = buildTimeOffOnlyOverrideRows('u1'); _resetLeanStartupForTests(); });
afterEach(() => { console.error = origError; try { act(() => root.unmount()); } catch {} container?.remove(); });

async function mount() {
  window.happyDOM.setURL('https://meridian.test/');
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(App)); });
  for (let i = 0; i < 14; i++) await act(async () => { await new Promise(r => setTimeout(r, 40)); });
}
const OPERATIONAL = ['qsr_daily_activity', 'qsr_daily_activity_rollup', 'labor_rows', 'ops_rows', 'ctrl_rows', 'dar_rows', 'qsr_fob', 'pending_reports', 'lifelenz_dar', 'lifelenz_schedule',
  'audit_rows', 'peaks_rows', 'pay_events', 'employee_pay_rate_changes', 'lifelenz_employee_performance', 'qsr_security_events', 'smg_comments', 'daily_glimpse_daily', 'sales_ledger_daily', 'forecast_week_cache'];

describe('Time-Off-only lean startup (real App, recording client)', () => {
  it('requests only Time Off / identity / notification tables, no storage, and renders the Time Off shell', async () => {
    setLeanTimeOffStartup('u1', true);
    await mount();
    // The Time Off panel is a lazy chunk. mount() waits a fixed ~0.6s, which is not always enough
    // under a loaded full-suite run (seen 2026-12-21: the shell still said "Loading…"). Wait for
    // the panel itself (up to ~6s more) instead of a fixed time, then check everything as before.
    for (let i = 0; i < 150 && !/Help/.test(container.textContent); i++) await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    const tables = [...new Set(calls.map(c => c.tbl))];
    expect(tables.filter(t => OPERATIONAL.includes(t)), 'operational tables requested').toEqual([]);
    expect(storage, 'storage fetches').toEqual([]);
    expect(calls.length).toBeLessThanOrEqual(40);
    expect(tables).toContain('profiles'); expect(tables).toContain('panel_access_overrides');
    expect(tables.some(t => t.startsWith('time_off'))).toBe(true);
    const txt = container.textContent;
    expect(txt).toMatch(/TIME OFF/); expect(txt).toMatch(/Help/); expect(container.querySelector('.mf-app-root-minimal')).toBeTruthy();
  });
  it('with ONLY the saved __timeoff_only__ sentinel row (no per-panel rows) the lean App still renders the Time Off shell and requests no operational table', async () => {
    overrides = [{ scope_type: 'user', scope_id: 'u1', panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny' }];
    setLeanTimeOffStartup('u1', true);
    await mount();
    const tables = [...new Set(calls.map(c => c.tbl))];
    expect(tables.filter(t => OPERATIONAL.includes(t))).toEqual([]);
    expect(container.querySelector('.mf-app-root-minimal')).toBeTruthy();
    expect(container.textContent).toMatch(/TIME OFF/);
  });
  it('usage logging still starts (the usage gate resolves at once; the profile is_test read runs without waiting for a Home that never loads)', async () => {
    setLeanTimeOffStartup('u1', true);
    await mount();
    expect(calls.filter(c => c.tbl === 'profiles').length).toBeGreaterThanOrEqual(2);   // identity read + usage is_test read
  });
  it('a full user (flag unset) still starts the operational stages -- the gate is the only difference', async () => {
    overrides = [];
    await mount();
    const tables = new Set(calls.map(c => c.tbl));
    expect(OPERATIONAL.filter(t => tables.has(t)).length).toBeGreaterThan(5);
    expect(calls.length).toBeGreaterThan(100);
  });
});
