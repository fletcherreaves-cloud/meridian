// @vitest-environment happy-dom
// @ts-nocheck
// Owner report 2026-12-20 ~8:40 PM CT, fresh page load: the data health badge said "Meridian's own freshness check: 1 data stream
// behind (worst: LifeLenz DAR)" / DATA ISSUE while lifelenz_dar's max(updated_at) was 34 minutes old and every hourly pull had
// succeeded.  The table was fresh; the app was grading its own cached OPFS copy.  Two real paths, both reproduced here through
// the REAL <App/> mount (real startup loader, real _stLifelenzDar, real merge, real DataHealthBadge -> computeBadge), with only
// the network (fake Supabase client) and the OPFS read (loadDsFromIDB) faked:
//
//  (1) PERSISTENT: the device's snapshot trails its localStorage watermark by less than a day (any save of an older ds into the
//      shared snapshot after the watermark moved -- e.g. an upload in a second, older tab).  The delta `updated_at > watermark`
//      is then empty, the stage returns early, and the one-day snapshot-heal slack never fires: ds keeps the old rows for the
//      whole session.  Fix: the hourly stream's own slack (HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS).
//  (2) TRANSIENT, every fresh load after a few hours away: the badge graded the cached rows before the T2 delta landed (T3 now
//      settles before T2, so even ds.streamsLoading had already cleared).  Fix: ds.startupStreamsSettled + appCheckPending.
//
// The assertions read the LifeLenz DAR verdict from the exact ds each real computeBadge call graded, so the other streams this
// fake environment leaves empty do not matter.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { snapshotBehindWatermark, WATERMARK_SNAPSHOT_MAX_LAG_MS, HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS } from '../app/startup-tiers.js';
import { streamByKey } from '../engine/stream-freshness.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The owner's measured numbers: last write 02:06:19.181 UTC, screenshot ~02:40 UTC.
const NOW = new Date('2026-12-21T02:40:00.000Z');
const FRESH_STAMP = '2026-12-21T02:06:19.181+00:00';
const SNAP_STAMP = '2026-12-20T15:06:11.5+00:00';      // a device cache from mid-morning CT
const SCN = { watermark: null, delta: [], delayMs: 0 };
const dbRow = (hh, stamp) => ({ loc: '0003708', dt: '2026-12-20', start_time: `2026-12-20T${String(hh).padStart(2, '0')}:00:00+00:00`, net_sales: 100, transactions: 10, updated_at: stamp });
const FRESH_ROWS = [15, 16, 17, 18, 19, 20, 21, 22, 23].map(hh => dbRow(hh, FRESH_STAMP));
const SNAP_ROWS = [9, 10, 11, 12, 13, 14].map(hh => ({ loc: '3708', dt: '2026-12-20', startTime: `2026-12-20T${String(hh).padStart(2, '0')}:00:00+00:00`, netSales: 100, transactions: 10, updatedAt: SNAP_STAMP }));

const result = (data, error = null) => ({ data, error });
const ldQueries = [];
function builder(tbl) {
  const ops = [];
  const api = new Proxy({}, { get(_, k) {
    if (k === 'then') return (res, rej) => {
      let data = [];
      if (tbl === 'lifelenz_dar') {
        ldQueries.push(ops.slice());
        const rng = ops.find(o => o[0] === 'range');
        const gt = ops.find(o => o[0] === 'gt' && o[1][0] === 'updated_at');
        if (!rng || rng[1][0] === 0) data = gt ? SCN.delta.filter(r => r.updated_at > gt[1][1]) : SCN.delta;
        return new Promise(r => setTimeout(() => r(result(data)), SCN.delayMs)).then(res, rej);
      }
      return Promise.resolve(result(data)).then(res, rej);
    };
    if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(tbl === 'profiles' ? result({ role: 'owner', name: 'T', email: 't@x.test', accessible_locs: null, is_developer: false }) : result(null));
    return (...a) => { ops.push([String(k), a]); return api; };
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
// The device's OPFS snapshot: only the read is faked; saves report success so watermarks commit as in production.
vi.mock('../db/index.js', async (orig) => {
  const actual = await orig();
  return { ...actual,
    loadDsFromIDB: async () => ({ labor: [], ops: [], ctrl: [], fob: [], audit: [], peaks: [], dar: [], weather: [], pmix: {}, records: {}, lifelenzDar: SNAP_ROWS.map(r => ({ ...r })) }),
    opfsSaveSoon: async () => true, opfsSave: async () => true };
});
// Record every badge decision the real component makes, with the LifeLenz DAR verdict on the exact ds it graded.
const decisions = [];
vi.mock('../engine/data-health-badge.js', async (orig) => {
  const actual = await orig();
  return { ...actual, computeBadge: (args) => {
    const b = actual.computeBadge(args);
    const ld = streamByKey(args.ds, 'lifelenzDar', new Date());
    decisions.push({ shown: !!b, status: b ? b.status : null, appLine: b ? b.appLine : null, ldSeverity: ld ? ld.severity : null, ldLatest: ld && ld.latestDate ? ld.latestDate.toISOString() : null });
    return b;
  } };
});

const { default: App, LIFELENZ_DAR_WATERMARK_KEY } = await import('../app/App.js');
const h = React.createElement;
let root, container;
const origError = console.error;
beforeEach(() => {
  ldQueries.length = 0; decisions.length = 0; SCN.delayMs = 0;
  try { localStorage.clear(); } catch {}
  console.error = () => {};
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); console.error = origError; try { act(() => root.unmount()); } catch {} container?.remove(); });

async function freshLoad() {
  window.happyDOM.setURL('http://localhost:3000/');
  if (SCN.watermark) localStorage.setItem(LIFELENZ_DAR_WATERMARK_KEY, SCN.watermark);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(h(App)); });
  for (let i = 0; i < 40; i++) await act(async () => { await new Promise(r => setTimeout(r, 40)); });
  const shown = decisions.filter(d => d.shown);
  return { shown, last: shown[shown.length - 1] };
}

describe('(1) snapshot behind its watermark by hours, empty delta (the persistent case)', () => {
  it('the real load refetches the stream and the badge grades LifeLenz DAR from the fresh table, not the stale cache', async () => {
    SCN.watermark = FRESH_STAMP; SCN.delta = FRESH_ROWS;
    const { shown, last } = await freshLoad();
    // the stage first asked for the delta past the watermark (empty), then -- the fix -- redid it as a full load
    const gts = ldQueries.map(q => q.find(o => o[0] === 'gt'));
    expect(gts.some(g => g && g[1][1] === FRESH_STAMP)).toBe(true);
    expect(gts.some(g => !g)).toBe(true);
    expect(shown.length).toBeGreaterThan(0);
    expect(last.ldLatest).toBe(new Date(FRESH_STAMP).toISOString());
    expect(last.ldSeverity).toBe('ok');
    expect(shown.every(d => !/LifeLenz DAR/.test(d.appLine || ''))).toBe(true);
  }, 30000);
});

describe('(2) fresh load after hours away: the badge waits for the startup streams', () => {
  it('never grades the cached copy -- every decision it shows sees the delta, and the stream is ok', async () => {
    SCN.watermark = SNAP_STAMP; SCN.delta = FRESH_ROWS; SCN.delayMs = 800;   // T2's LifeLenz DAR delta lands after T3
    const { shown, last } = await freshLoad();
    expect(ldQueries.some(q => q.some(o => o[0] === 'gt' && o[1][1] === SNAP_STAMP))).toBe(true);
    expect(decisions.some(d => !d.shown)).toBe(true);                       // the badge was held while loading
    expect(shown.length).toBeGreaterThan(0);                                // ...and does appear once it is settled
    expect(shown.every(d => d.ldSeverity === 'ok')).toBe(true);
    expect(shown.every(d => !/LifeLenz DAR/.test(d.appLine || ''))).toBe(true);
    expect(last.ldLatest).toBe(new Date(FRESH_STAMP).toISOString());
    expect(localStorage.getItem(LIFELENZ_DAR_WATERMARK_KEY)).toBe(FRESH_STAMP);
  }, 30000);
});

describe('pure pieces', () => {
  const rows = [{ updatedAt: SNAP_STAMP }];
  it('the hourly slack flags a cache hours behind; the default one-day slack (every other stream) still does not', () => {
    expect(snapshotBehindWatermark(rows, FRESH_STAMP)).toBe(false);
    expect(snapshotBehindWatermark(rows, FRESH_STAMP, 'updatedAt', WATERMARK_SNAPSHOT_MAX_LAG_MS)).toBe(false);
    expect(snapshotBehindWatermark(rows, FRESH_STAMP, 'updatedAt', HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS)).toBe(true);
  });
  it('the hourly slack leaves a healthy cache alone (newest stamp == watermark, any timestamp spelling)', () => {
    expect(snapshotBehindWatermark([{ updatedAt: FRESH_STAMP }], FRESH_STAMP, 'updatedAt', HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS)).toBe(false);
    expect(snapshotBehindWatermark([{ updatedAt: '2026-12-21T02:06:19.181Z' }], FRESH_STAMP, 'updatedAt', HOURLY_WATERMARK_SNAPSHOT_MAX_LAG_MS)).toBe(false);
  });
  it('appCheckPending only for the flags App.js sets; computeBadge holds while pending and is unchanged otherwise', async () => {
    const eng = await vi.importActual('../engine/data-health-badge.js');
    expect(eng.appCheckPending({ streamsLoading: true })).toBe(true);
    expect(eng.appCheckPending({ streamsLoading: false, startupStreamsSettled: false })).toBe(true);
    expect(eng.appCheckPending({ streamsLoading: false, startupStreamsSettled: true })).toBe(false);
    expect(eng.appCheckPending({})).toBe(false);
    expect(eng.appCheckPending(null)).toBe(false);
    const ds = { lifelenzDarRows: SNAP_ROWS };
    expect(eng.computeBadge({ ds: { ...ds, startupStreamsSettled: false }, rows: [], now: NOW })).toBeNull();
    const settled = eng.computeBadge({ ds: { ...ds, startupStreamsSettled: true }, rows: [], now: NOW });
    const plain = eng.computeBadge({ ds, rows: [], now: NOW });
    expect(settled).toEqual(plain);
    expect(plain.status).toBe('red');                                          // a genuinely stale stream still shows red once settled
    expect(plain.appLine).toMatch(/LifeLenz DAR/);
  });
});
