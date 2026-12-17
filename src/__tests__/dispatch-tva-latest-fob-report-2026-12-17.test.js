// @ts-nocheck
// Targets vs Actual, Dec 1-14 (owner report 2026-12-17): Stat Loss and FOB % came from the Dec 16 Operations Report; the owner's
// figures are the Dec 17 report's, the first one after the inventory count posted the stat variance. Synthetic values, same row
// shape as the stored fob_rows (one upload came through with every field blank).
import { describe, it, expect } from 'vitest';
import { resolveMetricForRange } from '../engine/fob-reference.js';

const row = (date, o) => ({ loc: '5985', date: new Date(date + 'T00:00:00'), ...o });
const ds = () => ({
  fobRows: [
    row('2026-12-15', { statVar: null, fobPct: null, condiment: null, opsSupplies: null }),
    row('2026-12-16', { statVar: 0.004, fobPct: 0.03, condiment: 0.02 }),
    row('2026-12-17', { statVar: 0.012, fobPct: 0.038, condiment: 0.02 }),
  ],
});
const range = { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) };

describe('Targets vs Actual FOB legs take the latest Operations Report covering the window', () => {
  it('stat loss reads the report after the inventory count', () => {
    expect(resolveMetricForRange(ds(), '5985', 'statLossPct', range)).toBeCloseTo(0.012, 8);
  });
  it('FOB % follows it', () => {
    expect(resolveMetricForRange(ds(), '5985', 'fobTargetPct', range)).toBeCloseTo(0.038, 8);
  });
  it('a report more than two days past the window end is still ignored', () => {
    const d = ds(); d.fobRows.push(row('2026-12-18', { statVar: 0.02, fobPct: 0.04 }));
    expect(resolveMetricForRange(d, '5985', 'statLossPct', range)).toBeCloseTo(0.012, 8);
  });
});
