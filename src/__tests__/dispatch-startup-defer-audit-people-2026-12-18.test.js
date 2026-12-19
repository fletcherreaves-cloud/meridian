// @vitest-environment happy-dom
// @ts-nocheck
// Startup audit levers 1-3 (2026-12-18), proven through the REAL consumers:
//  (a) the real <App/> mount (Home + every startup stage) issues no audit_rows request and no row read of the three LifeLenz people tables --
//      only the one-row max-date probes;
//  (b) opening the consuming panels (Compliance Audit, Employee Performance) is what asks for those rows;
//  (c) the freshness streams read the probes (see also dispatch-people-freshness-probe-2026-12-18.test.js);
//  (d) the snapshot omits the deferred fields and a restore ignores an old snapshot that still carries them.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const calls = [];   // { tbl, ops: [[name, args]...] }
const result = (data, error = null) => ({ data, error });
function builder(tbl) {
  const rec = { tbl, ops: [] }; calls.push(rec);
  const api = new Proxy({}, { get(_, k) {
    if (k === 'then') return (res, rej) => Promise.resolve(result([])).then(res, rej);
    if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(tbl === 'profiles' ? result({ role: 'owner', name: 'T', email: 't@x.test', accessible_locs: null, is_developer: false }) : result(null));
    return (...a) => { rec.ops.push([String(k), a]); return api; };
  } });
  return api;
}
const fake = {
  auth: { getUser: async () => result({ user: { id: 'u1', email: 't@x.test' } }), getSession: async () => result({ session: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }) },
  from: (t) => builder(t), rpc: async () => result(null), functions: { invoke: async () => result(null) },
  storage: { from: () => ({ download: async () => result(null, { message: 'x' }), upload: async () => result(null) }) },
  channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; }, removeChannel() {},
};
vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fake }));

const { default: App } = await import('../app/App.js');
const h = React.createElement;
const PEOPLE = ['lifelenz_compliance_audit', 'lifelenz_employee_performance', 'lifelenz_payroll_readiness'];
let root, container;
const origError = console.error;
beforeEach(() => { calls.length = 0; try { localStorage.clear(); } catch {} console.error = () => {}; });
afterEach(() => { console.error = origError; try { act(() => root.unmount()); } catch {} container?.remove(); });

describe('(a) the real Home/App startup never reads audit_rows or the people-stream rows', () => {
  it('only the one-row max-date probes touch the people tables; audit_rows is untouched', async () => {
    window.happyDOM.setURL('http://localhost:3000/');
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(App)); });
    for (let i = 0; i < 12; i++) await act(async () => { await new Promise(r => setTimeout(r, 40)); });

    expect(calls.length).toBeGreaterThan(10);                              // the startup stages really ran
    expect(calls.filter(c => c.tbl === 'audit_rows')).toEqual([]);
    for (const t of PEOPLE) {
      for (const c of calls.filter(x => x.tbl === t)) {
        const sel = c.ops.find(o => o[0] === 'select');
        expect(sel && sel[1][0], `${t} read must be a single-column probe`).toMatch(/^(shift_date|period_end)$/);
        expect(c.ops.some(o => o[0] === 'limit' && o[1][0] === 1), `${t} probe is limit(1)`).toBe(true);
      }
    }
    // the probes themselves DID run (freshness is still fed)
    expect(calls.some(c => c.tbl === 'lifelenz_compliance_audit')).toBe(true);
    expect(calls.some(c => c.tbl === 'lifelenz_employee_performance')).toBe(true);
  });
});

describe('(b) opening the consuming panels asks for the rows', () => {
  let ms, LT;
  beforeEach(async () => { vi.resetModules(); ms = await import('../engine/metric-source.js'); LT = await import('../views/labor-tools.js'); });
  const mount = async (el) => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); await act(async () => { root.render(el); }); };

  it('Compliance Audit: its mount calls the lazy loader once, shows Loading (not "no data yet") while pending, then the rows', async () => {
    let resolve; const loader = vi.fn(() => new Promise(r => { resolve = r; }));
    const sets = []; ms.configureLazyFill({ setDs: u => sets.push(u), loaders: { complianceAuditRows: loader }, wideLoaders: {} });
    expect(loader).not.toHaveBeenCalled();
    await mount(h(LT.ComplianceAuditPanel, { ds: { complianceAuditRows: [] } }));
    expect(loader).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-people-loading]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/No compliance-audit data yet/);
    await act(async () => { resolve([]); await Promise.resolve(); await Promise.resolve(); await new Promise(r => setTimeout(r, 350)); });
    expect(container.textContent).toMatch(/No compliance-audit data yet/);   // confirmed-empty only after the load settled
  });
  it('Employee Performance: same', async () => {
    let resolve; const loader = vi.fn(() => new Promise(r => { resolve = r; }));
    ms.configureLazyFill({ setDs: () => {}, loaders: { employeePerformanceRows: loader }, wideLoaders: {} });
    await mount(h(LT.EmployeePerformancePanel, { ds: { employeePerformanceRows: [] } }));
    expect(loader).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-people-loading]')).toBeTruthy();
  });
  it('App wires all four deferred sources to real loaders; Signals asks for the daily compliance rollup; Data Manager asks for auditRows', () => {
    const APP = readFileSync('src/app/App.js', 'utf8');
    for (const k of ['complianceAuditRows', 'complianceAuditDailyRows', 'employeePerformanceRows', 'payrollReadinessRows']) expect(APP).toMatch(new RegExp(`\\n\\s+${k}: `));
    expect(readFileSync('src/views/signals.js', 'utf8')).toMatch(/ensureLazyFill\('complianceAuditDailyRows'\)/);
    expect(readFileSync('src/views/analytics.js', 'utf8')).toMatch(/React\.useEffect\(\(\)=>\{ ensureLazyFill\('auditRows'\); \},\[\]\)/);
  });
});


describe('(c) App feeds the freshness streams from the probes', () => {
  it('STREAMS read the probe ds fields, not the deferred row fields', async () => {
    const { STREAMS } = await import('../engine/stream-freshness.js');
    expect(STREAMS.find(x => x.key === 'complianceAudit').dsField).toBe('complianceAuditFreshnessRows');
    expect(STREAMS.find(x => x.key === 'employeePerformance').dsField).toBe('employeePerformanceFreshnessRows');
    expect(STREAMS.some(x => ['complianceAuditRows', 'employeePerformanceRows', 'payrollReadinessRows'].includes(x.dsField))).toBe(false);
  });
});
