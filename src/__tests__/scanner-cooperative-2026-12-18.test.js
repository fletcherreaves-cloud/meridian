// @ts-nocheck
// Home white-on-scroll, 2026-12-18. Measured (prod build, iPhone profile, owner-sized data): the Scanner Pulse sweep was ONE uninterrupted
// 2.3-3.9 s main-thread task (scanAllPairs, ~600 MB of garbage) that starts ~12 s after Home settles, i.e. while the owner scrolls.
// scanAllPairsAsync gives the same answer in short slices with a hand-back between them.
// The rendered Home call-site is guarded in dispatch-home-memory-gates-2026-12-17.test.js (it mocks scanAllPairsAsync only, so a revert of
// the call site to the synchronous sweep fails there).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { scanAllPairs, scanAllPairsAsync } from '../engine/signal-registry.js';
import { makeDs } from './dispatch-scan-pairs-memory-2026-12-17.test.js';

const OPTS = { granularity: 'daily', minAbsR: 0.2, alpha: 0.05 };
const strip = o => { const { yields, ...rest } = o; return JSON.parse(JSON.stringify(rest)); };

describe('scanAllPairsAsync', () => {
  it('returns exactly what the synchronous sweep returns (and the pre-change golden file)', async () => {
    const golden = JSON.parse(readFileSync('src/__tests__/fixtures/scan-golden-2026-12-17.json', 'utf8'));
    const a = await scanAllPairsAsync(makeDs(), OPTS, { sliceMs: 0, yieldFn: async () => {} });
    expect(strip(a)).toEqual(golden);
    expect(strip(a)).toEqual(strip(scanAllPairs(makeDs(), OPTS)));
    expect(a.results.length).toBeGreaterThan(0);
  });
  it('hands the main thread back many times during one sweep (a single-task sweep would yield 0)', async () => {
    let handBacks = 0;
    const a = await scanAllPairsAsync(makeDs(), OPTS, { sliceMs: 0, yieldFn: async () => { handBacks++; } });
    expect(handBacks).toBeGreaterThan(8);
    expect(a.yields).toBe(handBacks);
  });
  it('with a normal slice budget it still yields on a real macrotask, so timers and paints can run mid-sweep', async () => {
    let ticks = 0; const iv = setInterval(() => ticks++, 1);
    const a = await scanAllPairsAsync(makeDs(), OPTS, { sliceMs: 1 });
    clearInterval(iv);
    expect(a.results.length).toBeGreaterThan(0);
    expect(ticks).toBeGreaterThan(0);                         // a timer fired while the sweep was in flight
  });
  it('stops (returns null) when cancelled between slices', async () => {
    let n = 0;
    const a = await scanAllPairsAsync(makeDs(), OPTS, { sliceMs: 0, yieldFn: async () => { n++; }, isCancelled: () => n >= 3 });
    expect(a).toBeNull();
    expect(n).toBe(3);
  });
  it('no ds -> same empty shape, no hang', async () => {
    expect((await scanAllPairsAsync(null, OPTS)).results).toEqual([]);
  });
});
