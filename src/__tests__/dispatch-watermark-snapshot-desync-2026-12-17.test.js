// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-17 incident: Fletcher's phone showed "LifeLenz labor/schedule is 26 days old (last good data Nov 21)" while the pull was healthy
// (lifelenz_schedule max(updated_at) = today).  Cause: a watermark delta-sync stage committed its localStorage watermark right after QUEUEING
// the OPFS snapshot save.  With opfsSaveSoon's 2.5 s coalescing window (v6.234), a page killed in that window (the white-screen crashes)
// leaves a NEW watermark over an OLD snapshot; every later load asks for `updated_at > watermark`, gets nothing, and the gap never refills.
//   (a) snapshot with old rows + newer watermark  -> snapshotBehindWatermark must flag it (self-heal)
//   (b) kill-before-flush with opfsSaveSoon       -> the watermark must NOT have advanced
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { snapshotBehindWatermark } from '../app/startup-tiers.js';

const KEY = 'mf_test_desync_watermark';
const NEW_WM = '2026-12-17T16:16:00.000Z';

const writes = [];
let failWrites = false;
function installOpfs() {
  writes.length = 0; failWrites = false;
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => ({
    getFileHandle: async () => ({ createWritable: async () => { let buf = ''; return {
      write: async (c) => { if (failWrites) throw new Error('quota'); buf += c; },
      close: async () => { writes.push(JSON.parse(buf)); },
      abort: async () => {},
    }; } }),
  }) } });
}
const mk = n => ({ laborRows: [], opsRows: [], ctrlRows: [], fobRows: [], auditRows: [], peaksSvcRows: [], peaksSalesRows: [], darRows: [], schedRows: [], qsrActSummaryRows: [], smgVoicePerf: [], monthlyTargets: { n } });

describe('(a) snapshot with old rows + newer watermark', () => {
  const oldRows = [{ loc: '0003708', updatedAt: '2026-11-21T10:00:00.000Z' }, { loc: '0003709', updatedAt: '2026-11-20T09:00:00.000Z' }];
  it('is flagged as behind (this is the stuck device)', () => {
    expect(snapshotBehindWatermark(oldRows, NEW_WM)).toBe(true);
  });
  it('a healthy cache (newest stamp == watermark) is not flagged', () => {
    expect(snapshotBehindWatermark([...oldRows, { updatedAt: NEW_WM }], NEW_WM)).toBe(false);
  });
  it('a few hours of slack (window-pruned newest row) is not flagged', () => {
    expect(snapshotBehindWatermark([{ updatedAt: '2026-12-17T10:00:00.000Z' }], NEW_WM)).toBe(false);
  });
  it('an EMPTY cache under a watermark is behind (stream missing from the snapshot, e.g. the QSR MCP tables)', () => {
    expect(snapshotBehindWatermark([], NEW_WM)).toBe(true);
  });
  it('no watermark, or a cache that is not committed yet (undefined/null), is never flagged -- no forced reloads on unknowns', () => {
    expect(snapshotBehindWatermark(oldRows, null)).toBe(false);
    expect(snapshotBehindWatermark(undefined, NEW_WM)).toBe(false);
    expect(snapshotBehindWatermark(null, NEW_WM)).toBe(false);
  });
  it('reads Date stamps (qsrAct refreshedAt) and the pulledAt key (attendance)', () => {
    expect(snapshotBehindWatermark([{ refreshedAt: new Date('2026-11-21T00:00:00Z') }], NEW_WM, 'refreshedAt')).toBe(true);
    expect(snapshotBehindWatermark([{ refreshedAt: new Date(NEW_WM) }], NEW_WM, 'refreshedAt')).toBe(false);
    expect(snapshotBehindWatermark([{ pulledAt: '2026-11-21T00:00:00Z' }], NEW_WM, 'pulledAt')).toBe(true);
  });
});

describe('(b) kill-before-flush: the watermark must not outrun the snapshot', () => {
  let db, App;
  beforeEach(async () => {
    vi.useFakeTimers(); installOpfs(); vi.resetModules();
    localStorage.removeItem(KEY);
    db = await import('../db/index.js');
    App = await import('../app/App.js');
  });
  afterEach(() => { vi.useRealTimers(); localStorage.removeItem(KEY); });

  it('page killed inside the 2.5 s coalescing window -> watermark NOT committed, snapshot still old', async () => {
    const saved = db.opfsSaveSoon(mk(1));          // what every stage's updater does
    App._commitWatermark(KEY, NEW_WM, saved);       // ...and then the commit
    await vi.advanceTimersByTimeAsync(1000);        // page dies here -- the timer never fires, no pagehide
    expect(writes.length).toBe(0);                  // snapshot never written
    expect(localStorage.getItem(KEY)).toBeNull();   // so the watermark must not have advanced either
  });
  it('save lands -> watermark commits only after the write completes', async () => {
    const saved = db.opfsSaveSoon(mk(2));
    App._commitWatermark(KEY, NEW_WM, saved);
    expect(localStorage.getItem(KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(writes.length).toBe(1);
    expect(localStorage.getItem(KEY)).toBe(NEW_WM);
  });
  it('page hidden (iOS backgrounding) flushes the save, then commits', async () => {
    const saved = db.opfsSaveSoon(mk(3));
    App._commitWatermark(KEY, NEW_WM, saved);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10);
    expect(localStorage.getItem(KEY)).toBe(NEW_WM);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  it('a FAILED snapshot write never commits the watermark', async () => {
    failWrites = true;
    const saved = db.opfsSaveSoon(mk(4));
    App._commitWatermark(KEY, NEW_WM, saved);
    await vi.advanceTimersByTimeAsync(3000);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
  it('a superseded soon-save settles with the superseding write, not early', async () => {
    const saved = db.opfsSaveSoon(mk(5));
    App._commitWatermark(KEY, NEW_WM, saved);
    const p = db.opfsSave(mk(6));                   // immediate save supersedes the pending one
    expect(localStorage.getItem(KEY)).toBeNull();   // not committed before that write finishes
    await p; await vi.advanceTimersByTimeAsync(5);
    expect(writes.map(w => w.monthlyTargets.n)).toEqual([6]);
    expect(localStorage.getItem(KEY)).toBe(NEW_WM);
  });
  it('no `saved` argument keeps the old immediate commit (callers with nothing to wait on)', () => {
    App._commitWatermark(KEY, NEW_WM);
    expect(localStorage.getItem(KEY)).toBe(NEW_WM);
  });
});

describe('call-site wiring (every watermark stream shares the guard)', () => {
  const SRC = readFileSync('src/app/App.js', 'utf8');
  it('every _commitWatermark(...) call passes the opfsSaveSoon promise', () => {
    const calls = SRC.match(/_commitWatermark\(\w+_KEY, [^)]*\)/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(14);
    expect(calls.filter(c => !/, _saved\)$/.test(c))).toEqual([]);
  });
  it('every updater that commits a watermark captures the save promise', () => {
    expect((SRC.match(/const _saved = opfsSaveSoon\(next\);/g) || []).length).toBe(11);
  });
  it('every delta stage self-heals against the snapshot before using its watermark', () => {
    const keys = ['schedRows', 'jobHours', 'lifelenzAttendanceRows', 'scheduleVarianceRows', // compliance/performance/payroll left the startup stages (lazy fill, 2026-12-18)
      'lifelenzDarRows', 'hmeDtRows', 'qsrMcpTimeSliceRows', 'qsrMcpServiceTimeStatsRows', 'squadleChecklistRows',
      'glimpseRows', 'cashRows', 'salesLedgerRows'];
    const missing = keys.filter(k => !new RegExp(`_snapshotBehind\\(\\w+, ?'${k}'`).test(SRC));
    expect(missing).toEqual([]);
    expect(SRC).toMatch(/snapshotBehindWatermark\(_cached, qsrActSince, 'refreshedAt'\)/);
  });
});
