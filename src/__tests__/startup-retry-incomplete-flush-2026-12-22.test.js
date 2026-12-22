// @ts-nocheck
// Fix 2026-12-22 (found by Osei during PR #2643): the Squadle / HME DT re-runs that fire 20/40/60 s after
// startup call App.js's shadowed, queueing setDs. runStartupTiers' final flush has already run by then, so
// the retried rows were queued and never committed. retryIncompleteStreams now flushes after each attempt.
// These tests drive the helper with a real queue + flush shaped exactly like App.js's `setDs`/`_flushDs`
// shadow, and the last group checks App.js's own call site passes that flush.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { retryIncompleteStreams, INCOMPLETE_RETRY_BASE_MS } from '../app/startup-tiers.js';

// Same shape as App.js's mount-effect shadow: setDs queues, _flushDs reduces the queue onto the real setter.
function makeDsShadow(initial) {
  let committed = initial;
  let queue = [];
  const setDs = updater => { queue.push(updater); };
  const flush = () => {
    if (!queue.length) return;
    const fns = queue; queue = [];
    committed = fns.reduce((acc, fn) => (typeof fn === 'function' ? fn(acc) : acc), committed);
  };
  return { setDs, flush, get ds() { return committed; }, get queued() { return queue.length; } };
}

describe('retryIncompleteStreams', () => {
  it('commits the re-run stage\'s rows (the bug: they stayed queued)', async () => {
    const sh = makeDsShadow({ squadleRows: ['partial'] });
    let registry = [{ label: 'squadle_checklist_records' }];
    const stSquadle = vi.fn(async () => { sh.setDs(prev => ({ ...prev, squadleRows: ['a', 'b', 'c'] })); registry = []; });
    const schedule = vi.fn();
    await retryIncompleteStreams({ attempt: 1, errors: () => registry, stages: { squadle_checklist_records: stSquadle, hme_dt_daily: vi.fn() }, flush: sh.flush, schedule });
    expect(stSquadle).toHaveBeenCalledTimes(1);
    expect(sh.ds.squadleRows).toEqual(['a', 'b', 'c']);
    expect(sh.queued).toBe(0);
  });

  it('REVERT CHECK: the same stage without a flush leaves ds unchanged (the pre-fix behaviour)', async () => {
    const sh = makeDsShadow({ squadleRows: ['partial'] });
    await (async () => { sh.setDs(prev => ({ ...prev, squadleRows: ['a'] })); })();
    expect(sh.ds.squadleRows).toEqual(['partial']);
    expect(sh.queued).toBe(1);
  });

  it('runs only the stages whose label is still incomplete', async () => {
    const sh = makeDsShadow({});
    const stSquadle = vi.fn(async () => {});
    const stHme = vi.fn(async () => { sh.setDs(prev => ({ ...prev, hmeDtRows: [1] })); });
    await retryIncompleteStreams({ attempt: 1, errors: () => [{ label: 'hme_dt_daily' }], stages: { squadle_checklist_records: stSquadle, hme_dt_daily: stHme }, flush: sh.flush, schedule: vi.fn() });
    expect(stSquadle).not.toHaveBeenCalled();
    expect(sh.ds.hmeDtRows).toEqual([1]);
  });

  it('a stage that throws still commits what the earlier stage queued, and the next attempt is scheduled', async () => {
    const sh = makeDsShadow({});
    const warn = vi.fn();
    const schedule = vi.fn();
    const stSquadle = vi.fn(async () => { sh.setDs(prev => ({ ...prev, squadleRows: ['x'] })); });
    const stHme = vi.fn(async () => { throw new Error('timeout'); });
    const ok = await retryIncompleteStreams({ attempt: 1, errors: () => [{ label: 'squadle_checklist_records' }, { label: 'hme_dt_daily' }], stages: { squadle_checklist_records: stSquadle, hme_dt_daily: stHme }, flush: sh.flush, schedule, warn });
    expect(ok).toBe(true);
    expect(sh.ds.squadleRows).toEqual(['x']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), INCOMPLETE_RETRY_BASE_MS * 2);
  });

  it('stops when nothing is incomplete, and after the third attempt', async () => {
    const run = vi.fn(async () => {});
    const schedule = vi.fn();
    const flush = vi.fn();
    expect(await retryIncompleteStreams({ attempt: 1, errors: () => [], stages: { hme_dt_daily: run }, flush, schedule })).toBe(false);
    expect(await retryIncompleteStreams({ attempt: 4, errors: () => [{ label: 'hme_dt_daily' }], stages: { hme_dt_daily: run }, flush, schedule })).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('chains attempts 20 s, 40 s, 60 s apart and flushes after each', async () => {
    const sh = makeDsShadow({ n: 0 });
    const delays = [];
    const pending = [];
    const schedule = (fn, ms) => { delays.push(ms); pending.push(fn); };
    const stHme = async () => { sh.setDs(prev => ({ ...prev, n: prev.n + 1 })); };
    await retryIncompleteStreams({ attempt: 1, errors: () => [{ label: 'hme_dt_daily' }], stages: { hme_dt_daily: stHme }, flush: sh.flush, schedule });
    while (pending.length) await pending.shift()();
    expect(sh.ds.n).toBe(3);
    expect(delays).toEqual([INCOMPLETE_RETRY_BASE_MS * 2, INCOMPLETE_RETRY_BASE_MS * 3, INCOMPLETE_RETRY_BASE_MS * 4]);
  });

  it('refuses to run without a flush', async () => {
    await expect(retryIncompleteStreams({ errors: () => [], stages: {} })).rejects.toThrow(/flush/);
  });
});

describe('App.js call site', () => {
  const src = readFileSync(new URL('../app/App.js', import.meta.url), 'utf8');
  it('passes the mount effect\'s _flushDs and both retried stages', () => {
    const at = src.indexOf('retryIncompleteStreams({');
    expect(at).toBeGreaterThan(0);
    const call = src.slice(at, at + 600);
    expect(call).toMatch(/flush:\s*_flushDs/);
    expect(call).toMatch(/squadle_checklist_records:\s*_stSquadle/);
    expect(call).toMatch(/hme_dt_daily:\s*_stHmeDt/);
    expect(call).toMatch(/errors:\s*dataLoadErrors/);
  });
  it('the old un-flushed _retryIncomplete loop is gone', () => {
    expect(src).not.toMatch(/_retryIncomplete/);
  });
});
