// @vitest-environment happy-dom
// @ts-nocheck
// Stale-device memory pass (2026-12-17).  A snapshot write used to (a) copy every row with .map(strip) and build ONE giant JSON string,
// and (b) overlap with the next write (2.5 s coalescing timer vs multi-second writes): two full copies live at once, and whichever
// CLOSED last won the file -- an older ds could overwrite a newer one after the newer one's watermark had committed.
// Now: written in 1500-row chunks (same JSON), and strictly one write at a time with queued requests collapsed to the newest ds.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const files = []; let inflight = 0, maxInflight = 0, gate = null, chunkSizes = [];
function installOpfs() {
  files.length = 0; inflight = 0; maxInflight = 0; gate = null; chunkSizes = [];
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => ({
    getFileHandle: async () => ({ createWritable: async () => { let buf = ''; inflight++; maxInflight = Math.max(maxInflight, inflight);
      return { write: async (c) => { buf += c; chunkSizes.push(c.length); if (gate) await gate; }, close: async () => { files.push(JSON.parse(buf)); inflight--; }, abort: async () => { inflight--; } }; } }),
  }) } });
}
const base = n => ({ laborRows: [], opsRows: [], ctrlRows: [], fobRows: [], auditRows: [], peaksSvcRows: [], peaksSalesRows: [], darRows: [], schedRows: [], qsrActSummaryRows: [], smgVoicePerf: [], monthlyTargets: { n } });

describe('snapshot write: chunked + serialized', () => {
  let db;
  beforeEach(async () => { vi.useFakeTimers(); installOpfs(); vi.resetModules(); db = await import('../db/index.js'); });
  afterEach(() => { vi.useRealTimers(); });

  it('a 4000-row stream is written in chunks and parses back identical (dates stripped to _d, row order kept)', async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => ({ loc: 'L' + (i % 7), i, date: new Date(2026, 11, 1 + (i % 20)) }));
    const ds = { ...base(1), opsRows: rows, ctrlRows: [{ loc: 'x', date: new Date(2026, 0, 5) }], peaksSvcRows: rows.slice(0, 3), peaksSalesRows: rows.slice(3, 5) };
    await db.opfsSave(ds);
    const snap = files[0];
    expect(snap.ops.length).toBe(4000);
    expect(snap.ops[3999]).toEqual({ loc: 'L' + (3999 % 7), i: 3999, _d: '2026-12-' + String(1 + (3999 % 20)).padStart(2, '0') });
    expect(snap.ops.map(r => r.i)).toEqual(rows.map(r => r.i));
    expect(snap.ctrl).toEqual([{ loc: 'x', _d: '2026-01-05' }]);
    expect(snap.peaks.length).toBe(5);
    expect(snap.monthlyTargets).toEqual({ n: 1 });
    expect(snap.v).toBe(7);
    expect(Math.max(...chunkSizes)).toBeLessThan(JSON.stringify(rows).length / 2);   // never one giant string
  });

  it('writes never overlap, and the file ends up with the NEWEST ds', async () => {
    let release; gate = new Promise(r => { release = r; });
    const waits = [];
    for (let i = 1; i <= 4; i++) { waits.push(db.opfsSave(base(i))); await vi.advanceTimersByTimeAsync(10); }
    gate = null; release();
    await vi.advanceTimersByTimeAsync(50);
    const oks = await Promise.all(waits);
    expect(oks).toEqual([true, true, true, true]);
    expect(maxInflight).toBe(1);
    expect(files[files.length - 1].monthlyTargets).toEqual({ n: 4 });
    expect(files.length).toBeLessThanOrEqual(2);     // the running write + ONE collapsed follow-up, not four
  });

  it('a request that arrives during a running write settles only after a write that INCLUDES it', async () => {
    let release; gate = new Promise(r => { release = r; });
    const first = db.opfsSave(base(1)); await vi.advanceTimersByTimeAsync(10);
    let secondDone = false; const second = db.opfsSave(base(2)).then(v => { secondDone = true; return v; });
    gate = null; release(); await first; await vi.advanceTimersByTimeAsync(10);
    await second;
    expect(secondDone).toBe(true);
    expect(files[files.length - 1].monthlyTargets).toEqual({ n: 2 });
    expect(files[0].monthlyTargets).toEqual({ n: 1 });
  });
});
