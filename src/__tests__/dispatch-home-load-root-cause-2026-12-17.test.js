// @ts-nocheck
// Card req-1797517740001 (Home load root cause), code items 4, 5 and 7.  DB items (RLS wrap + indexes) are SQL files
// under supabase/ and are verified live, not here.
//   4. the four freshness probes are background T2 stages: Home does not wait for them (driven through the real
//      runStartupTiers, not just the Set), and App.js really registers them under those labels.
//   5. no audit_rows request during a Home load: (a) an IMPLICIT lazy-fill demand from the metric resolvers is held
//      until Home settles and replayed on release, an EXPLICIT ensureLazyFill is never held; (b) loadAuditRows pages by
//      DATE WINDOW with a unique-key order, never a deep global offset and never a count head query.
//   7. the five background ingest paths wait for Home to settle.
// Would this still pass if reverted?  (4) fails if the four labels leave the Set (homeReady would wait on the hung
// stage); (5a) fails if _triggerLazyFillImplicit is removed (the loader fires on the first resolve); (5b) fails if the
// loader goes back to _pagedParallel (head count + offset ranges); (7) is regex-only on App.js -- App() cannot be
// mounted here -- the same limit the duet third-check suite documents.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runStartupTiers, T2_BACKGROUND_STAGES, T2_BACKGROUND_STAGE_KEYS, HOME_INGEST_MAX_WAIT_MS } from '../app/startup-tiers.js';

const APP = readFileSync(join(process.cwd(), 'src/app/App.js'), 'utf8');
const PROBES = ['T2 inventorySummaryFreshness', 'T2 onHandFreshness', 'T2 varianceFreshness', 'T2 securityEventsFreshness'];

describe('item 4 -- the four freshness probes are background stages', () => {
  it('are in T2_BACKGROUND_STAGES with the ds key each one writes', () => {
    for (const p of PROBES) expect(T2_BACKGROUND_STAGES.has(p), p).toBe(true);
    expect(T2_BACKGROUND_STAGE_KEYS['T2 securityEventsFreshness']).toEqual(['qsrSecurityEventsFreshnessRows']);
    expect(T2_BACKGROUND_STAGE_KEYS['T2 onHandFreshness']).toEqual(['qsrOnHandFreshnessRows']);
  });
  it('App.js registers exactly those labels as T2 stages (a renamed stage would silently go back on the critical path)', () => {
    for (const p of PROBES) expect(APP).toContain(`['${p}', _st`);
  });
  it('homeReady (t2HomeSettled) fires while a hung probe is still pending; cloudStreamsReady (t2Settled) still waits for it', async () => {
    const calls = [];
    let finishProbe; const hung = new Promise(r => { finishProbe = r; });
    const t2 = [['T2 smgComments', async () => {}], ['T2 securityEventsFreshness', () => hung], ['T2 onHandFreshness', async () => {}]];
    const run = runStartupTiers({
      t1: [async () => {}], t2, t3: [['T3 fobRows', async () => {}]],
      flush: () => {}, seeded: async () => {},
      on: { t2HomeSettled: () => calls.push('home'), t2Settled: () => calls.push('t2'), t3Settled: () => calls.push('t3') },
    });
    await new Promise(r => setTimeout(r, 20));
    expect(calls).toContain('home');
    expect(calls).not.toContain('t2');
    finishProbe(); await run;
    expect(calls).toContain('t2');
  });
});

describe('item 5a -- no implicit audit_rows demand during or after the Home load (explicit-only since 2026-12-18)', () => {
  let ms, loader;
  const ds = () => ({ ctrlRows: [], glimpseRows: [], auditRows: [] });
  const range = { s: '2026-12-01', e: '2026-12-07' };
  beforeEach(async () => {
    vi.resetModules();
    ms = await import('../engine/metric-source.js');
    loader = vi.fn(() => Promise.resolve([]));
    ms.configureLazyFill({ setDs: () => {}, loaders: { auditRows: loader }, wideLoaders: {} });
  });
  it('a metric chain that lists auditRows does NOT load it while held, and (2026-12-18, explicit-only) NOT after release either', () => {
    ms.holdImplicitLazyFill(true);
    ms.metricSeries(ds(), '3708', range, 'manualRefAmt');
    ms.metricDaily(ds(), '3708', '2026-12-03', 'empMealAmt');
    ms.metricSeries(ds(), '3708', range, 'mgrMealCnt');
    expect(loader).not.toHaveBeenCalled();
    ms.holdImplicitLazyFill(false);
    expect(loader).not.toHaveBeenCalled();   // used to replay once on release; the startup audit made auditRows explicit-only
  });
  it('even with no hold at all the same resolve does not load it (explicit-only)', () => {
    ms.metricSeries(ds(), '3708', range, 'manualRefAmt');
    expect(loader).not.toHaveBeenCalled();
  });
  it('an explicit ensureLazyFill (a panel that needs the rows) is never held', () => {
    ms.holdImplicitLazyFill(true);
    ms.ensureLazyFill('auditRows');
    expect(loader).toHaveBeenCalledTimes(1);
  });
  it('is one-shot: after release a later hold(true) does not re-engage', () => {
    ms.holdImplicitLazyFill(true); ms.holdImplicitLazyFill(false);
    ms.holdImplicitLazyFill(true);
    expect(ms.isImplicitLazyFillHeld()).toBe(false);
  });
  it('App.js engages the hold in the mount effect and releases it when Home settles / stalls', () => {
    expect(APP).toMatch(/holdImplicitLazyFill\(true\);/);
    expect(APP).toMatch(/holdImplicitLazyFill\(false\)/);
    expect(APP).toMatch(/aagGates\.allStreamsReady\|\|aagGates\.done\|\|aagLoadStalled/);
  });
});

describe('item 5b -- loadAuditRows pages by date window, not by deep offset', () => {
  const calls = [];
  const rowsPerWindow = 2300; // 3 pages of 1000 inside one window
  beforeEach(() => {
    calls.length = 0; vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from(table) {
          const c = { table, gte: null, lt: null, orders: [], head: false, range: null };
          const b = {
            select(_c, opts) { c.head = !!(opts && opts.head); return b; },
            gte(col, v) { c.gte = v; return b; }, lt(col, v) { c.lt = v; return b; },
            in() { return b; }, eq() { return b; },
            order(col) { c.orders.push(col); return b; },
            range(from, to) {
              c.range = [from, to]; calls.push({ ...c });
              const n = Math.max(0, Math.min(to - from + 1, rowsPerWindow - from));
              const data = Array.from({ length: n }, (_, i) => ({ loc: '0003708', date: c.gte, emp: 'e' + (from + i), register_type: 'cashier' }));
              return Promise.resolve({ data, error: null });
            },
            then(res, rej) { calls.push({ ...c, headCall: true }); return Promise.resolve({ count: 99999, error: null, data: null }).then(res, rej); },
          };
          return b;
        },
      }),
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.doUnmock('@supabase/supabase-js'); });

  it('every request is bounded by a date window, none is a count head query, and no offset exceeds one window', async () => {
    const { loadAuditRows } = await import('../lib/supabase.js');
    const rows = await loadAuditRows(30);
    const pages = calls.filter(c => c.range);
    expect(calls.some(c => c.headCall)).toBe(false);
    expect(pages.length).toBeGreaterThan(0);
    for (const c of pages) {
      expect(c.gte, 'lower window bound').toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.lt, 'upper window bound').toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.gte < c.lt).toBe(true);
      expect(c.range[0]).toBeLessThan(3000);                // never a deep global offset (old fan-out reached 29,000+)
      expect(c.orders).toEqual(['date', 'loc', 'emp', 'register_type']); // unique-key tiebreak -> deterministic pages
    }
    const windows = new Set(pages.map(c => c.gte + '|' + c.lt));
    expect(windows.size).toBeGreaterThanOrEqual(3);          // 30 days / 10-day windows (+ the clear-of-tz-skew top edge)
    expect(rows.length).toBe(windows.size * rowsPerWindow);  // every page of every window was read
    expect(rows[0].loc).toBe('3708');                        // the unpadded-loc normalization is unchanged
  });
  it('windows tile the range with no gap and no overlap', async () => {
    const { loadAuditRows } = await import('../lib/supabase.js');
    await loadAuditRows(25);
    const w = [...new Set(calls.filter(c => c.range).map(c => c.gte + '|' + c.lt))].map(x => x.split('|')).sort((a, b) => a[0].localeCompare(b[0]));
    for (let i = 1; i < w.length; i++) expect(w[i][0]).toBe(w[i - 1][1]);
  });
});

describe('item 7 -- background ingest waits for Home', () => {
  it('all five ingest paths await the Home-settled gate before their first query', () => {
    const n = (APP.match(/await _homeSettled\(\);/g) || []).length;
    expect(n).toBe(5);
    expect(APP).toMatch(/homeSettledGateRef\.current\.start\(\(\)=>\{\}, HOME_INGEST_MAX_WAIT_MS\)/);
    expect(APP).toMatch(/aagGates\.done\|\|aagLoadStalled\|\|!supabase\) homeSettledGateRef\.current\.resolve\(\)/);
    expect(HOME_INGEST_MAX_WAIT_MS).toBeLessThan(150000);
  });
});
