// @ts-nocheck
// Owner ask 2026-12-10 ("build the drive-thru lane next") -- Speed of Service's alternate
// Store-Ranking view. laneXFrac is the one piece of new math (everything else reuses the
// existing stationBands()/dtColor()/scopeBands() this panel already ships and already tests),
// so it's the one thing worth a dedicated pure-function test.
import { describe, it, expect } from 'vitest';
import { laneXFrac } from '../views/dt-speedofservice.js';

describe('laneXFrac -- maps a station avg onto the 0..1 lane position', () => {
  it('returns null for a null avg (no data -- never plotted)', () => {
    expect(laneXFrac(null, 200, 240)).toBeNull();
  });

  it('places the scale floor (half the green target) at exactly 0', () => {
    expect(laneXFrac(100, 200, 240)).toBe(0); // 200*0.5 = 100
  });

  it('places the scale ceiling (amber + one more green-amber buffer) at exactly 1', () => {
    expect(laneXFrac(280, 200, 240)).toBe(1); // 240 + (240-200) = 280
  });

  it('clamps a value below the floor to 0, not a negative fraction', () => {
    expect(laneXFrac(50, 200, 240)).toBe(0);
  });

  it('clamps a value above the ceiling to 1, not something past the track', () => {
    expect(laneXFrac(500, 200, 240)).toBe(1);
  });

  it('places green (the real target) and amber (the caution threshold) at consistent interior points', () => {
    const scaleMin = 100, scaleMax = 280; // same constants as the floor/ceiling tests above
    expect(laneXFrac(200, 200, 240)).toBeCloseTo((200 - scaleMin) / (scaleMax - scaleMin), 10);
    expect(laneXFrac(240, 200, 240)).toBeCloseTo((240 - scaleMin) / (scaleMax - scaleMin), 10);
  });

  it('is monotonic -- a slower avg never maps to a smaller fraction than a faster one', () => {
    const green = 180, amber = 220;
    const fracs = [120, 160, 180, 200, 220, 260].map(v => laneXFrac(v, green, amber));
    for (let i = 1; i < fracs.length; i++) expect(fracs[i]).toBeGreaterThanOrEqual(fracs[i - 1]);
  });
});
