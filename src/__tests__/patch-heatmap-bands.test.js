// @ts-nocheck
// Patch Heatmap colors come from the scoring rulebook (card req-1797474900005, 2026-12-17). This replaces
// the #219 badAt calibration test: the 0-100 gap scales (bandFromGap + 4 measured badAt constants) are
// gone, each dimension now asks scoreColor() for green/yellow/red. `band` is that color as a number the
// grid sorts by: 100 green, 65 yellow, 20 red.
import { describe, it, expect } from 'vitest';
import { storeDimensions } from '../views/patch-heatmap.js';

const dim = (dims, label) => dims.find(d => d.label === label);

describe('storeDimensions -- rulebook starting bands (D5 values) at their boundaries', () => {
  it('Sales: at LY or better green, within 3% behind LY yellow, beyond red', () => {
    const b = pct => dim(storeDimensions({ pSales: 100000 * (1 + pct), pLY: 100000, t: {} }, null), 'Sales').band;
    expect(b(0.02)).toBe(100);
    expect(b(-0.03)).toBe(65);
    expect(b(-0.031)).toBe(20);
  });
  it('FOB: within 0.25 point over target yellow, beyond red', () => {
    const b = over => dim(storeDimensions({ t: { tFOBTarget: 0.04 } }, { fobPct: 0.04 + over }), 'FOB').band;
    expect(b(0)).toBe(100);
    expect(b(0.0025)).toBe(65);
    expect(b(0.0026)).toBe(20);
  });
  it('Labor: within 0.5 point over target yellow, beyond red', () => {
    const b = over => dim(storeDimensions({ t: { tCrewLabor: 0.22 }, p: { laborPct: 0.22 + over } }, null), 'Labor').band;
    expect(b(-0.01)).toBe(100);
    expect(b(0.005)).toBe(65);
    expect(b(0.0051)).toBe(20);
  });
  it('Speed: within 10 seconds over target yellow, beyond red', () => {
    const b = over => dim(storeDimensions({ t: { tOepe: 120 }, p: { oepe: 120 + over } }, null), 'Speed').band;
    expect(b(0)).toBe(100);
    expect(b(10)).toBe(65);
    expect(b(10.5)).toBe(20);
  });
});

describe('storeDimensions -- uploaded Settings-tab cutoffs replace the starting bands', () => {
  it('a blank (null) cutoff means no yellow: just over target is red', () => {
    const d = dim(storeDimensions({ t: { tCrewLabor: 0.22 }, p: { laborPct: 0.2225 } }, null, { labor: null }), 'Labor');
    expect(d.band).toBe(20);
  });
  it('a filled cutoff sets the yellow width (1.0 point here, synthetic)', () => {
    const d = dim(storeDimensions({ t: { tCrewLabor: 0.22 }, p: { laborPct: 0.229 } }, null, { labor: 0.01 }), 'Labor');
    expect(d.band).toBe(65);
  });
});
