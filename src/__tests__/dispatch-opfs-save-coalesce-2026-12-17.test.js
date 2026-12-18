// @vitest-environment happy-dom
// @ts-nocheck
// White-screen incident 2026-12-17, round 2: ~15 startup stages each ran opfsSave(next) = a full strip + JSON.stringify of ds
// (hundreds of MB of short-lived strings per call).  opfsSaveSoon coalesces them: the LATEST ds is written once after a quiet
// period, flushed at once when the page is hidden/closed, and an immediate opfsSave supersedes a pending one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';

const writes = [];
function installOpfs() {
  writes.length = 0;
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => ({
    getFileHandle: async () => ({ createWritable: async () => { let buf = ''; return { write: async (c) => { buf += c; }, close: async () => { writes.push(JSON.parse(buf)); } }; } }),
  }) } });
}
const mk = n => ({ laborRows: [], opsRows: [], ctrlRows: [], fobRows: [], auditRows: [], peaksSvcRows: [], peaksSalesRows: [], darRows: [], schedRows: [], qsrActSummaryRows: [], smgVoicePerf: [], marker: n, monthlyTargets: { n } });

describe('opfsSaveSoon', () => {
  let db;
  beforeEach(async () => { vi.useFakeTimers(); installOpfs(); vi.resetModules(); db = await import('../db/index.js'); });
  afterEach(() => { vi.useRealTimers(); });

  it('many stage saves in a burst -> ONE write, of the latest ds', async () => {
    for (let i = 1; i <= 15; i++) db.opfsSaveSoon(mk(i));
    await vi.advanceTimersByTimeAsync(100);
    expect(writes.length).toBe(0);                       // nothing written yet (quiet period not over)
    await vi.advanceTimersByTimeAsync(3000);
    expect(writes.length).toBe(1);
    expect(writes[0].monthlyTargets).toEqual({ n: 15 });  // the last one wins
  });
  it('a hidden page flushes the pending save immediately', async () => {
    db.opfsSaveSoon(mk(7));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10);
    expect(writes.length).toBe(1); expect(writes[0].monthlyTargets).toEqual({ n: 7 });
  });
  it('an immediate opfsSave supersedes a pending soon-save (newer data keeps winning, as before)', async () => {
    db.opfsSaveSoon(mk(1));
    await db.opfsSave(mk(2));
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes.map(w => w.monthlyTargets.n)).toEqual([2]);
  });
  it('the returned promise settles once the write has happened', async () => {
    let done = false; db.opfsSaveSoon(mk(3)).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toBe(true);
  });
});

describe('App wiring', () => {
  it('startup stages use opfsSaveSoon, not a per-stage immediate opfsSave', () => {
    const APP = readFileSync('src/app/App.js', 'utf8');
    expect((APP.match(/opfsSaveSoon\(next\);/g) || []).length).toBeGreaterThanOrEqual(14);
    expect(APP).not.toMatch(/opfsSave\(next\)\.catch/);
  });
});
