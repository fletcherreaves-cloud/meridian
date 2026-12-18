// @vitest-environment happy-dom
// @ts-nocheck
// Home keeps its Manual Pull Needed "Security Events" flags WITHOUT the full audit_rows (2026-12-18).  The flags are computed in the database by
// register_audit_flag_summary (supabase/schema-register-audit-flag-summary-2026-12-18.sql) and shaped back into the SAME rollup the full path uses.
//  (1) light vs full: the REAL SQL (run in PGlite) over random rows gives exactly the flags/counts/severities the JS full path gives;
//  (2) the real Home tile shows those flags from the light query, with no audit_rows read;
//  (3) full rows loaded -> the tile uses them and never adds the light rows (no double count).
// Optional dev-only engine (not in package.json). The specifier is built at runtime so Vite's import analysis
// does not try to resolve it in CI; the SQL-vs-JS cases skip there and run where PGlite is installed.
const PGLITE_PKG = ['@electric-sql', 'pglite'].join('/');
import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const calls = { from: [], rpc: [] };
let rpcRows = [];
vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
vi.mock('@supabase/supabase-js', () => {
  const b = () => { const api = new Proxy({}, { get(_, k) { if (k === 'then') return (res) => Promise.resolve({ data: [], error: null }).then(res); return () => api; } }); return api; };
  return { createClient: () => ({
    from: (t) => { calls.from.push(t); return b(); },
    rpc: async (name, args) => { calls.rpc.push([name, args]); return { data: rpcRows, error: null }; },
    auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; }, removeChannel() {},
  }) };
});

const MPT = await import('../engine/manual-pull-triggers.js');
const { DEFAULT_TARGETS } = await import('../constants.js');
const LOCS = Object.keys(DEFAULT_TARGETS).slice(0, 6);

// deterministic RNG
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const iso = (d) => d.toISOString().slice(0, 10);
function makeRows(seed) {
  const r = rng(seed), rows = [];
  const end = new Date('2026-12-15T12:00:00Z');
  for (const loc of LOCS) {
    const nEmp = 8 + Math.floor(r() * 10);
    for (let e = 0; e < nEmp; e++) {
      const emp = `Emp ${loc}-${e}`;
      const mode = r();                                  // 0-.55 clean, .55-.8 repetitive offender, .8-.92 one-off blowout, rest mixed
      for (let dback = 0; dback < 60; dback++) {
        if (r() < 0.35) continue;
        const day = new Date(end.getTime() - dback * 864e5);
        const nReg = 1 + Math.floor(r() * 2);
        for (let k = 0; k < nReg; k++) {
          const sales = r() < 0.05 ? 0 : 150 + r() * 900;
          const bad = (mode > 0.55 && mode < 0.8 && r() < 0.7) || (mode >= 0.8 && mode < 0.92 && dback === 5 && k === 0) || (mode >= 0.92 && r() < 0.3);
          const f = bad ? 0.012 + r() * 0.05 : r() * 0.004;
          rows.push({ loc, date: new Date(iso(day) + 'T00:00:00'), emp,
            drawerSales: +sales.toFixed(2),
            cashOSDollar: r() < 0.5 ? null : +((r() - 0.5) * sales * (bad ? 0.04 : 0.006)).toFixed(2),
            tRedBDollar: +(sales * f * r()).toFixed(2), tRedADollar: +(sales * f * r()).toFixed(2),
            posOverAmt: +(sales * f * r()).toFixed(2), refundCash: +(sales * f * r()).toFixed(2), refundCashless: +(sales * f * r() * 0.5).toFixed(2) });
        }
      }
    }
  }
  return rows;
}
const secOnly = (arr) => arr.filter(t => t.metricId === 'register_audit_flags').map(t => [t.loc, t.severity, t.reason]).sort();

describe('(1) the real SQL equals the JS full path', () => {
  let db, available = true;
  beforeAll(async () => {
    try {
      const { PGlite } = await import(/* @vite-ignore */ PGLITE_PKG);
      db = new PGlite();
      await db.exec(`create table audit_rows (loc text, date date, emp text, drawer_sales numeric, cash_os_dollar numeric, t_red_b_dollar numeric, t_red_a_dollar numeric, pos_over_amt numeric, refund_cash numeric, refund_cashless numeric);`);
      const sql = readFileSync('supabase/schema-register-audit-flag-summary-2026-12-18.sql', 'utf8').split('revoke all')[0];
      await db.exec(sql);
    } catch (e) { available = false; }
  });
  const load = async (rows) => {
    await db.exec('truncate audit_rows');
    for (let i = 0; i < rows.length; i += 400) {
      const chunk = rows.slice(i, i + 400);
      const vals = chunk.map(r => `('${(Math.random() < 0.5 ? '000' : '') + r.loc}','${iso(r.date)}','${r.emp.replace(/'/g, "''")}',${r.drawerSales},${r.cashOSDollar ?? 'null'},${r.tRedBDollar},${r.tRedADollar},${r.posOverAmt},${r.refundCash},${r.refundCashless})`).join(',');
      await db.exec(`insert into audit_rows values ${vals}`);
    }
  };
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`seed ${seed}: identical per-store flags, counts, severities and reason text (padded and unpadded loc mixed)`, async (ctx) => {
      if (!available) return ctx.skip();
      const rows = makeRows(seed);
      await load(rows);
      const ds = { loaded: true };
      const full = secOnly(MPT.computeManualPullTriggers({ ...ds, auditRows: rows }, { locs: LOCS }));
      const args = MPT.registerFlagSummaryArgs(ds, LOCS);
      const res = await db.query('select loc, risk, flags from register_audit_flag_summary($1::jsonb, $2, $3, $4, $5, $6)', [JSON.stringify(args.p_targets), args.p_window_days, args.p_floor, args.p_egregious_multiple, args.p_rep_min_days, args.p_rep_share]);
      const light = secOnly(MPT.computeManualPullTriggers(ds, { locs: LOCS, registerFlagSummary: res.rows }));
      expect(full.length).toBeGreaterThan(0);               // the fixture really flags something
      expect(light).toEqual(full);
    });
  }
});

describe('(2)+(3) the real Home tile', () => {
  const h = React.createElement;
  let AtAGlance;
  const HOME_ROWS = () => [{ loc: LOCS[0], date: new Date(Date.now() - 864e5), sales: 1000 }];
  const FLAG_ROWS = [
    { loc: LOCS[0], risk: 50, flags: [{ m: 'tRedB', k: 'egregious' }, { m: 'refund', k: 'egregious' }] },
    { loc: LOCS[0], risk: 15, flags: [{ m: 'posOver', k: 'repetitive' }] },
    { loc: LOCS[1], risk: 15, flags: [{ m: 'tRedA', k: 'repetitive' }] },
  ];
  async function mount(ds) {
    ({ AtAGlance } = await import('../views/at-a-glance.js'));
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container); const NOOP = () => {};
    await act(async () => { root.render(h(AtAGlance, { stores: LOCS.map(loc => ({ loc })), settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: new Date(Date.now() - 9 * 864e5), e: new Date(Date.now() - 864e5) },
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP, viewAsAltitude: 'district',
      ds, coreReady: true, controlsReady: true, homeReady: true, allStreamsReady: true })); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
  }
  it('(2) with no auditRows: ONE rpc, no audit_rows read, and the tile shows the security flags (store count, severities, merged labels)', async () => {
    calls.from.length = 0; calls.rpc.length = 0; rpcRows = FLAG_ROWS;
    const m = await mount({ loaded: true, streamsLoading: false, auditRows: [], qsrActSummaryRows: HOME_ROWS(), laborRows: [], ctrlRows: [{ loc: LOCS[0], date: new Date(Date.now() - 864e5) }] });
    expect(calls.rpc.length).toBe(1);
    expect(calls.rpc[0][0]).toBe('register_audit_flag_summary');
    expect(Object.keys(calls.rpc[0][1].p_targets)).toEqual(LOCS);
    expect(calls.from.filter(t => t === 'audit_rows')).toEqual([]);
    const txt = m.container.textContent;
    expect(txt).toMatch(/Manual Pull Needed/);
    expect(txt).toMatch(/Security Events/);
    expect(txt).toMatch(/2 employee\(s\) with an egregious or repetitive Register Audit flag/);   // store 0: two flagged employees
    expect(txt).toMatch(/T-Red Before \(egregious\)/);
    m.unmount();
  });
  it('does not start before the streams settle (never competes with the Home load)', async () => {
    calls.rpc.length = 0; rpcRows = FLAG_ROWS;
    const m = await mount({ loaded: true, streamsLoading: true, auditRows: [], qsrActSummaryRows: HOME_ROWS(), laborRows: [], ctrlRows: [{ loc: LOCS[0], date: new Date(Date.now() - 864e5) }] });
    expect(calls.rpc.length).toBe(0);
    m.unmount();
  });
  it('(3) once the FULL auditRows are loaded the tile uses them and never asks for or adds the light rows', async () => {
    calls.rpc.length = 0; rpcRows = FLAG_ROWS;
    const rows = makeRows(2);
    const ds = { loaded: true, streamsLoading: false, auditRows: rows, qsrActSummaryRows: HOME_ROWS(), laborRows: [], ctrlRows: [{ loc: LOCS[0], date: new Date(Date.now() - 864e5) }] };
    const m = await mount(ds);
    expect(calls.rpc.length).toBe(0);
    const expected = MPT.computeManualPullTriggers(ds, { locs: LOCS, registerFlagSummary: FLAG_ROWS }).filter(t => t.metricId === 'register_audit_flags');
    const onlyFull = MPT.computeManualPullTriggers(ds, { locs: LOCS }).filter(t => t.metricId === 'register_audit_flags');
    expect(expected).toEqual(onlyFull);                      // the light rows are ignored entirely when the full ones exist
    m.unmount();
  });
});

describe('call sites', () => {
  it('the rpc is on the preview guard read-only list; the light rows never reach ds', () => {
    expect(readFileSync('src/lib/preview-guard.js', 'utf8')).toMatch(/'register_audit_flag_summary'/);
    const aag = readFileSync('src/views/at-a-glance.js', 'utf8');
    expect(aag).toMatch(/loadRegisterAuditFlagSummary\(JSON\.parse\(_targetsKey\)\)/);
    expect(aag).not.toMatch(/setDs\([^)]*registerFlagSummary/);
  });
});
