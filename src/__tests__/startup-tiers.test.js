// @vitest-environment happy-dom
// @ts-nocheck
// Behaviour tests for src/app/startup-tiers.js -- the pieces of App.js's startup loader that the Duet third-check
// reviewer found unbounded or mis-sequenced (2026-12-15). Everything here DRIVES the real functions; the only
// source scan is the import-closure walk at the bottom, which is static analysis by nature.
//
//  1. a hung OPFS/IDB read must not wedge T1/T2/T3 (seed-gate deadline + empty shell)
//  2. qsrActCacheBehind must not force a full reload on an unknown/empty cache or across a normal weekend lull
//  3. the 150 s watchdog must clear its timer and must not re-enable partial-data alerts (AtAGlance half is in the
//     dispatch-duet test; here: the hook + the gate truth table)
//  4. T3 runs concurrent with T2, settles on its own, and does not hold up Sales/Labor/Digital
//  5. the 10 background T2 stages are not read anywhere on At-A-Glance's static import closure
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync, existsSync } from 'fs';
import { join, dirname, normalize } from 'path';
import {
  createSeedGate, DS_SEED_TIMEOUT_MS, makeEmptyDsShell, qsrActCacheBehind, QSR_ACT_CACHE_MAX_LAG_MS,
  runStartupTiers, computeAagGates, useLoadWatchdog, AAG_LOAD_WATCHDOG_MS,
  T2_BACKGROUND_STAGES, T2_BACKGROUND_STAGE_KEYS,
} from '../app/startup-tiers.js';
import { initialRosterSource, rosterSourceReduce, ROSTER_WATCHDOG_MS } from '../engine/roster-source.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const flushMicrotasks = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// A miniature of App.js's queued-setDs + committed-ds pair: stages push updaters, flush() applies them onto `ds`
// exactly as `_dsSetterReal(prev => fns.reduce(...))` does, and `ds` is null until something seeds it.
function makeDsHarness() {
  const h = { ds: null, queue: [], flushes: 0 };
  h.setDs = fn => { h.queue.push(fn); };
  h.seedDs = shell => { h.ds = typeof shell === 'function' ? shell(h.ds) : shell; };
  h.flush = () => {
    if (!h.queue.length) return;
    const fns = h.queue; h.queue = []; h.flushes++;
    h.ds = fns.reduce((acc, fn) => (typeof fn === 'function' ? fn(acc) : acc), h.ds);
  };
  return h;
}
const stageWriting = (h, key, value = true) => async () => { h.setDs(prev => (prev ? { ...prev, [key]: value } : prev)); };

describe('ds seed gate -- a hung OPFS/IDB read cannot wedge the loader (reviewer finding 1)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('with the restore never answering, the loader still flushes, starts T2/T3, and the data lands on a seeded shell', async () => {
    const h = makeDsHarness();
    const gate = createSeedGate();
    gate.start(() => h.seedDs(prev => prev || makeEmptyDsShell())); // the mount effect's onTimeout
    const started = [];
    const mk = (label, key) => async () => { started.push(label); await stageWriting(h, key)(); };
    let t1Flushed = false, t3Settled = false, t2Settled = false;
    const run = runStartupTiers({
      t1: [mk('t1', 'monthlyMarker')],
      t2: [['T2 a', mk('t2a', 'a')]],
      t3: [['T3 x', mk('t3x', 'x')]],
      flush: h.flush, seeded: () => gate.promise,
      on: { t1Flushed: () => { t1Flushed = true; }, t3Settled: () => { t3Settled = true; }, t2Settled: () => { t2Settled = true; } },
    });
    await vi.advanceTimersByTimeAsync(DS_SEED_TIMEOUT_MS - 1000);
    // BEFORE the deadline: T1's stage ran but nothing flushed and T2/T3 have not started (the wedge, bounded).
    expect(started).toEqual(['t1']);
    expect(t1Flushed).toBe(false);
    expect(h.ds).toBe(null);
    await vi.advanceTimersByTimeAsync(1500);
    await run;
    expect(gate.timedOut).toBe(true);
    expect(t1Flushed && t2Settled && t3Settled).toBe(true);
    // the shell was seeded BEFORE the flush, so every `if(!prev) return prev` updater applied instead of dropping
    expect(h.ds.monthlyMarker).toBe(true);
    expect(h.ds.a).toBe(true);
    expect(h.ds.x).toBe(true);
    expect(h.ds.laborRows).toEqual([]);
  });

  it('REVERT CHECK: the same run with an updater-dropping null ds (no timeout handler) loses every stage -- what the gate prevents', async () => {
    const h = makeDsHarness();
    const gate = createSeedGate();
    gate.start(() => { /* a handler that does NOT seed */ });
    const run = runStartupTiers({ t1: [stageWriting(h, 'm')], t2: [['T2 a', stageWriting(h, 'a')]], t3: [], flush: h.flush, seeded: () => gate.promise });
    await vi.advanceTimersByTimeAsync(DS_SEED_TIMEOUT_MS + 10);
    await run;
    expect(h.ds).toBe(null); // every update dropped onto null
  });

  it('a seed that commits in time cancels the deadline: no shell, no timeout flag, no leaked timer', async () => {
    const gate = createSeedGate();
    const onTimeout = vi.fn();
    gate.start(onTimeout);
    expect(vi.getTimerCount()).toBe(1);
    gate.resolve();
    await gate.promise;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(DS_SEED_TIMEOUT_MS * 2);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(gate.timedOut).toBe(false);
  });

  it('cancel() (unmount) clears the deadline; start() is idempotent (StrictMode double-mount) -- one live timer', () => {
    const gate = createSeedGate();
    gate.start(() => {}); gate.start(() => {});
    expect(vi.getTimerCount()).toBe(1);
    gate.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('every waiter shares ONE deadline from mount (a late waiter is not penalised by an early one)', async () => {
    const gate = createSeedGate();
    gate.start(() => {});
    let early = false, late = false;
    gate.promise.then(() => { early = true; });
    await vi.advanceTimersByTimeAsync(DS_SEED_TIMEOUT_MS - 2000);
    gate.promise.then(() => { late = true; });
    await vi.advanceTimersByTimeAsync(2100);
    expect(early && late).toBe(true);
  });
});

describe('runStartupTiers -- sequencing (reviewer findings 3/4)', () => {
  const deferred = () => { let res; const p = new Promise(r => { res = r; }); return { p, res }; };

  it('T3 starts right after T1 (concurrent with T2) and settles on its OWN completion, before a slow T2 stage finishes', async () => {
    const slowT2 = deferred();
    const order = [];
    const on = { t1Flushed: () => order.push('t1'), t2HomeSettled: () => order.push('t2home'), t2Settled: () => order.push('t2'), t3Settled: () => order.push('t3') };
    const run = runStartupTiers({
      t1: [async () => {}],
      t2: [['T2 fast', async () => {}], ['T2 slow', () => slowT2.p]],
      t3: [['T3 ctrlRows', async () => {}]],
      flush: () => {}, seeded: () => Promise.resolve(), on,
    });
    await flushMicrotasks();
    // T3 + T2's fast stage are done while T2's slowest is still pending -- old chaining (T3 after T2) would never get here
    expect(order).toContain('t3');
    expect(order).not.toContain('t2');       // cloudStreamsReady (every T2 stage) must NOT have flipped
    expect(order).not.toContain('t2home');   // slow stage is home-critical
    slowT2.res();
    await run;
    expect(order.slice(0, 2)).toEqual(['t1', 't3']);
    expect(order.slice(2).sort()).toEqual(['t2', 't2home']); // both resolve with the slowest (home-critical) stage
  });

  it('t2Settled (cloudStreamsReady) waits for EVERY T2 stage even background ones; t2HomeSettled does not', async () => {
    const bg = deferred();
    const events = [];
    const run = runStartupTiers({
      t1: [], t2: [['T2 lifelenzJobHours', () => bg.p], ['T2 lifelenz', async () => {}]], t3: [],
      flush: () => {}, seeded: () => Promise.resolve(),
      on: { t2HomeSettled: () => events.push('home'), t2Settled: () => events.push('all') },
    });
    await flushMicrotasks();
    expect(events).toEqual(['home']);       // the page is "home ready" while the background audit stage is still running
    bg.res();
    await run;
    expect(events).toEqual(['home', 'all']);
  });

  it('a T3 stage that rejects does not wedge T3Settled (allSettled), and the final sweep still flushes', async () => {
    const h = makeDsHarness(); h.ds = {};
    let t3 = false;
    await runStartupTiers({
      t1: [], t2: [], t3: [['T3 boom', async () => { throw new Error('boom'); }], ['T3 ok', stageWriting(h, 'ok')]],
      flush: h.flush, seeded: () => Promise.resolve(), on: { t3Settled: () => { t3 = true; } },
    });
    expect(t3).toBe(true);
    expect(h.ds.ok).toBe(true);
  });

  it('the T1 flush happens once, before any T2 stage starts', async () => {
    const log = [];
    await runStartupTiers({
      t1: [async () => log.push('t1stage')],
      t2: [['T2 a', async () => log.push('t2stage')]], t3: [['T3 a', async () => log.push('t3stage')]],
      flush: () => log.push('flush'), seeded: () => Promise.resolve(),
    });
    expect(log.slice(0, 3)).toEqual(['t1stage', 'flush', 't2stage']);
  });
});

describe('qsrActCacheBehind -- no forced full reload on unknown cache or a weekend lull (reviewer finding 2)', () => {
  const NOW = Date.parse('2026-12-15T18:00:00Z');
  const d = s => ({ date: new Date(s + 'T00:00:00Z') });

  it('null / undefined / empty cache and empty delta => NOT behind (age unknown; keep the cheap delta path)', () => {
    expect(qsrActCacheBehind(null, null, NOW)).toBe(false);
    expect(qsrActCacheBehind(undefined, undefined, NOW)).toBe(false);
    expect(qsrActCacheBehind([], [], NOW)).toBe(false);
    expect(qsrActCacheBehind([{ date: 'not-a-date' }, {}], [], NOW)).toBe(false);
  });

  it('a normal weekend/holiday lull is NOT behind: Friday data on Monday evening and on Tuesday morning', () => {
    const FRI = [d('2026-12-11')];
    expect(qsrActCacheBehind(FRI, [], Date.parse('2026-12-14T23:00:00Z'))).toBe(false); // Mon evening: ~3.9 d
    expect(qsrActCacheBehind(FRI, [], Date.parse('2026-12-15T10:00:00Z'))).toBe(false); // Tue morning (Mon holiday): ~4.4 d
    // ...and the old 2.5-day threshold WOULD have fired on both (what this guards)
    expect(qsrActCacheBehind(FRI, [], Date.parse('2026-12-14T23:00:00Z'), 2.5 * 86400000)).toBe(true);
  });

  it('the frozen-rollup case this heal exists for (cache + delta end 2026-11-17) IS behind', () => {
    expect(qsrActCacheBehind([d('2026-11-17'), d('2026-11-16')], [], NOW)).toBe(true);
  });

  it('a current cache, or a fresh delta on an old cache, is not behind', () => {
    expect(qsrActCacheBehind([d('2026-12-14')], [], NOW)).toBe(false);
    expect(qsrActCacheBehind([d('2026-11-17')], [d('2026-12-14')], NOW)).toBe(false);
  });

  it('threshold is exactly QSR_ACT_CACHE_MAX_LAG_MS (5 days)', () => {
    expect(QSR_ACT_CACHE_MAX_LAG_MS).toBe(5 * 86400000);
    const edge = [{ date: new Date(NOW - QSR_ACT_CACHE_MAX_LAG_MS) }];
    expect(qsrActCacheBehind(edge, [], NOW)).toBe(false);
    expect(qsrActCacheBehind(edge, [], NOW + 1)).toBe(true);
  });
});

describe('useLoadWatchdog -- fail-open timer is cleared (reviewer finding 3)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function Probe({ done, sink }) { sink.value = useLoadWatchdog(done, AAG_LOAD_WATCHDOG_MS); return null; }
  function mount(done) {
    const sink = { value: null };
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => { root.render(React.createElement(Probe, { done, sink })); });
    return { sink, root, rerender: d => act(() => { root.render(React.createElement(Probe, { done: d, sink })); }), unmount: () => act(() => { root.unmount(); }) };
  }

  it('stalls only after the watchdog interval, and only while not done', () => {
    const m = mount(false);
    expect(m.sink.value).toBe(false);
    act(() => { vi.advanceTimersByTime(AAG_LOAD_WATCHDOG_MS - 1); });
    expect(m.sink.value).toBe(false);
    act(() => { vi.advanceTimersByTime(2); });
    expect(m.sink.value).toBe(true);
    m.unmount();
  });
  it('finishing in time clears the timer (nothing left pending) and never stalls', () => {
    const m = mount(false);
    expect(vi.getTimerCount()).toBe(1);
    m.rerender(true);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(AAG_LOAD_WATCHDOG_MS * 2); });
    expect(m.sink.value).toBe(false);
    m.unmount();
  });
  it('unmount clears the timer', () => {
    const m = mount(false);
    m.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a stall that is later resolved reads as not-stalled again (banner goes away when the load finishes)', () => {
    const m = mount(false);
    act(() => { vi.advanceTimersByTime(AAG_LOAD_WATCHDOG_MS + 1); });
    expect(m.sink.value).toBe(true);
    m.rerender(true);
    expect(m.sink.value).toBe(false);
    m.unmount();
  });
});

describe('computeAagGates -- which tile waits on what (reviewer finding 4)', () => {
  const ALL = { rosterReady: true, homeCoreSettled: true, laborMergeSettled: true, standaloneSettled: true, t3Settled: true, homeT2Settled: true, cloudStreamsReady: true };
  it('everything settled -> every gate open, done', () => {
    expect(computeAagGates(ALL)).toEqual({ coreReady: true, controlsReady: true, homeReady: true, allStreamsReady: true, done: true });
  });
  it('T3 pending: Sales/Labor/Digital (coreReady) are NOT held up; Controls and home still are', () => {
    const g = computeAagGates({ ...ALL, t3Settled: false });
    expect(g.coreReady).toBe(true);
    expect(g.controlsReady).toBe(false);
    expect(g.homeReady).toBe(false);
  });
  it('T1 not yet flushed: nothing is ready regardless of T2/T3', () => {
    const g = computeAagGates({ ...ALL, homeCoreSettled: false });
    expect([g.coreReady, g.controlsReady, g.homeReady]).toEqual([false, false, false]);
  });
  it('a hung background T2 stage: home is ready but allStreamsReady (alerts) and done are not', () => {
    const g = computeAagGates({ ...ALL, cloudStreamsReady: false });
    expect(g.homeReady).toBe(true);
    expect(g.allStreamsReady).toBe(false);
    expect(g.done).toBe(false);
  });
  it('roster pending (no persisted storeLifecycle yet): nothing is ready even with every stream landed', () => {
    const g = computeAagGates({ ...ALL, rosterReady: false });
    expect(g).toEqual({ coreReady: false, controlsReady: false, homeReady: false, allStreamsReady: true, done: false });
  });
  it('rosterReady follows the real reducer: pending -> not ready; persisted/cloud/fallback (watchdog, noSupabase, cloudFailed) -> ready', () => {
    const ready = src => src !== 'pending';
    const open = src => computeAagGates({ ...ALL, rosterReady: ready(src) }).coreReady;
    expect(open(initialRosterSource({}))).toBe(false);
    expect(open(initialRosterSource({ storeLifecycle: { '18213': '2026-11-10' } }))).toBe(true);
    for (const ev of [{ type: 'watchdog' }, { type: 'noSupabase' }, { type: 'cloudFailed' }, { type: 'cloud', cfg: { app_settings: { storeLifecycle: {} } } }]) {
      expect(open(rosterSourceReduce('pending', ev)), JSON.stringify(ev)).toBe(true);
    }
    // a cloud row with no storeLifecycle key is NOT "known" but is still not pending -> falls back, page opens
    expect(open(rosterSourceReduce('pending', { type: 'cloud', cfg: { app_settings: {} } }))).toBe(true);
    expect(ROSTER_WATCHDOG_MS).toBeLessThanOrEqual(15000);
  });
  it('standalone labor/settings merges still gate core', () => {
    expect(computeAagGates({ ...ALL, laborMergeSettled: false }).coreReady).toBe(false);
    expect(computeAagGates({ ...ALL, standaloneSettled: false }).coreReady).toBe(false);
  });
});

// ── Static analysis (the one place a source scan is the right tool): a background T2 stage may only be listed if
// NONE of the ds keys it writes -- raw OR derived -- is read anywhere on the static import closure of At a Glance /
// Patch Heatmap, which includes imported components like attention-now.js. The first cut grep-guarded only the raw
// keys inside at-a-glance.js and patch-heatmap.js, and so missed `smgRows` (smgComments) read by attention-now.js.
describe('T2_BACKGROUND_STAGES -- not read by At a Glance, its imported components, or their engines', () => {
  const ROOT = join(process.cwd(), 'src');
  function closure(entries) {
    const seen = new Set(); const q = entries.map(e => join(ROOT, e));
    const re = /(?:import|export)\s[^'";]*?from\s*['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g;
    while (q.length) {
      const f = q.pop(); if (seen.has(f) || !existsSync(f)) continue; seen.add(f);
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(re)) {
        const rel = m[1] || m[2]; let p = normalize(join(dirname(f), rel));
        if (!existsSync(p) && existsSync(p + '.js')) p += '.js';
        q.push(p);
      }
    }
    return seen;
  }
  const FILES = closure(['views/at-a-glance.js', 'views/patch-heatmap.js']);
  const isSelf = f => f.endsWith('startup-tiers.js');
  // Comments mention keys without reading them (daypart-peaks.js documents ds.daypartActivityRows in a comment).
  const code = f => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  it('the closure is the real thing (includes the imported Attention component and the freshness engine)', () => {
    const rel = [...FILES].map(f => f.slice(ROOT.length + 1));
    expect(rel).toContain('views/attention-now.js');
    expect(rel).toContain('engine/stream-freshness.js');
    expect(rel).toContain('engine/metric-source.js');
    expect(FILES.size).toBeGreaterThan(40);
  });

  it('smgComments is NOT a background stage (Attention tile reads ds.smgRows through attention-now.js)', () => {
    expect(T2_BACKGROUND_STAGES.has('T2 smgComments')).toBe(false);
    const attn = readFileSync(join(ROOT, 'views/attention-now.js'), 'utf8');
    expect(attn).toMatch(/ds\?\.smgRows/);
  });

  for (const [stage, keys] of Object.entries(T2_BACKGROUND_STAGE_KEYS)) {
    it(`${stage}: none of ${keys.join(', ')} is read on the closure (stream-freshness.js excepted -- its alerts wait for allStreamsReady)`, () => {
      for (const k of keys) {
        const re = new RegExp('\\b' + k + '\\b');
        for (const f of FILES) {
          const rel = f.slice(ROOT.length + 1);
          if (isSelf(f) || rel === 'engine/stream-freshness.js' || rel === 'lib/supabase.js') continue; // loader defs / alert-only
          expect(re.test(code(f)), `${k} (written by ${stage}) is read in ${rel}`).toBe(false);
        }
      }
    });
  }
});
