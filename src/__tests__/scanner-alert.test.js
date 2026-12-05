// @ts-nocheck
// Tests for src/engine/scanner-alert.js — "Scanner from pull to push" (2026-12-05). Pins the
// diff rules (cold-start silence, newly-confirmed, shifted, healthy-is-silent) against synthetic
// scanAllPairs()-shaped rows, same discipline movers-alert.test.js uses for evaluateMoversAlert.
import { describe, it, expect } from 'vitest';
import {
  buildScannerPulseSnapshot, diffScannerPulse, describeScannerPulseRow, scannerPulseContent,
  SCANNER_PULSE_SHIFT_THRESHOLD, SCANNER_PULSE_MAX_NAMED,
} from '../engine/scanner-alert.js';

const row = (xKey, yKey, r, { n = 40, fdrSig = true, xLabel, yLabel } = {}) => ({
  xKey, yKey, xLabel: xLabel || xKey, yLabel: yLabel || yKey, r, n, fdrSig,
});

describe('buildScannerPulseSnapshot', () => {
  it('keeps only FDR-significant rows, keyed by xKey|yKey', () => {
    const results = [row('a', 'b', 0.5, { fdrSig: true }), row('c', 'd', 0.4, { fdrSig: false })];
    const snap = buildScannerPulseSnapshot(results, '2026-12-01');
    expect(snap.asOf).toBe('2026-12-01');
    expect(Object.keys(snap.pairs)).toEqual(['a|b']);
    expect(snap.pairs['a|b']).toEqual({ r: 0.5, n: 40 });
  });

  it('defaults asOf to today when omitted', () => {
    const snap = buildScannerPulseSnapshot([]);
    expect(snap.asOf).toBe(new Date().toISOString().slice(0, 10));
  });

  it('handles an empty/undefined results array', () => {
    expect(buildScannerPulseSnapshot(undefined).pairs).toEqual({});
    expect(buildScannerPulseSnapshot([]).pairs).toEqual({});
  });
});

describe('diffScannerPulse — cold start', () => {
  it('reports no baseline and surfaces nothing on a device\'s first-ever run, even with many confirmed pairs', () => {
    const results = [row('a', 'b', 0.6), row('c', 'd', -0.5), row('e', 'f', 0.45)];
    const diff = diffScannerPulse(results, null);
    expect(diff.hasBaseline).toBe(false);
    expect(diff.newly).toEqual([]);
    expect(diff.shifted).toEqual([]);
    expect(diff.confirmedCount).toBe(3);
  });

  it('treats a snapshot with no `.pairs` the same as no snapshot at all', () => {
    const diff = diffScannerPulse([row('a', 'b', 0.6)], { asOf: '2026-12-01' });
    expect(diff.hasBaseline).toBe(false);
  });
});

describe('diffScannerPulse — steady state (the "render nothing when healthy" contract)', () => {
  it('reports hasBaseline:true but empty newly/shifted when nothing material changed', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.5)]);
    const diff = diffScannerPulse([row('a', 'b', 0.5)], prev);
    expect(diff.hasBaseline).toBe(true);
    expect(diff.newly).toEqual([]);
    expect(diff.shifted).toEqual([]);
  });

  it('a sub-threshold wobble in r does not count as shifted', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.50)]);
    const diff = diffScannerPulse([row('a', 'b', 0.50 + SCANNER_PULSE_SHIFT_THRESHOLD - 0.01)], prev);
    expect(diff.shifted).toEqual([]);
  });

  it('a pair that drops below FDR significance disappears from `confirmed` but is not itself reported as a change (only additions/shifts are)', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.5, { fdrSig: true })]);
    const diff = diffScannerPulse([row('a', 'b', 0.5, { fdrSig: false })], prev);
    expect(diff.confirmedCount).toBe(0);
    expect(diff.newly).toEqual([]);
    expect(diff.shifted).toEqual([]);
  });
});

describe('diffScannerPulse — newly confirmed', () => {
  it('flags a pair confirmed now that was absent from the baseline', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.5)]);
    const diff = diffScannerPulse([row('a', 'b', 0.5), row('x', 'y', 0.42)], prev);
    expect(diff.newly).toHaveLength(1);
    expect(diff.newly[0].xKey).toBe('x');
  });

  it('sorts newly-confirmed strongest |r| first', () => {
    const prev = buildScannerPulseSnapshot([]);
    const diff = diffScannerPulse([row('a', 'b', -0.9), row('c', 'd', 0.4)], prev);
    expect(diff.newly.map(r => r.xKey)).toEqual(['a', 'c']);
  });
});

describe('diffScannerPulse — shifted', () => {
  it('flags a tracked pair whose r moved by at least the threshold', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.3)]);
    const diff = diffScannerPulse([row('a', 'b', 0.3 + SCANNER_PULSE_SHIFT_THRESHOLD)], prev);
    expect(diff.shifted).toHaveLength(1);
    expect(diff.shifted[0]).toMatchObject({ r: 0.3 + SCANNER_PULSE_SHIFT_THRESHOLD, prevR: 0.3 });
  });

  it('sorts shifted pairs by largest |delta r| first', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.2), row('c', 'd', 0.2)]);
    const diff = diffScannerPulse([row('a', 'b', 0.2 + 0.16), row('c', 'd', 0.2 + 0.4)], prev);
    expect(diff.shifted.map(r => r.xKey)).toEqual(['c', 'a']);
  });

  it('a sign flip past the threshold counts as shifted', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.2)]);
    const diff = diffScannerPulse([row('a', 'b', -0.2)], prev);
    expect(diff.shifted).toHaveLength(1);
  });
});

describe('describeScannerPulseRow', () => {
  it('names both metrics, the current r, and "move together" for a positive correlation', () => {
    const txt = describeScannerPulseRow(row('oepe', 'tpph', 0.42, { xLabel: 'OEPE (sec)', yLabel: 'TPPH' }));
    expect(txt).toContain('OEPE (sec)');
    expect(txt).toContain('TPPH');
    expect(txt).toContain('+0.42');
    expect(txt).toContain('move together');
    expect(txt).toContain('newly confirmed');
  });

  it('says "move opposite each other" for a negative r', () => {
    expect(describeScannerPulseRow(row('a', 'b', -0.5))).toContain('move opposite each other');
  });

  it('names both the old and new r for a shift', () => {
    const txt = describeScannerPulseRow({ ...row('a', 'b', 0.5), prevR: 0.2 }, { isShift: true });
    expect(txt).toContain('+0.50');
    expect(txt).toContain('+0.20');
    expect(txt).not.toContain('newly confirmed');
  });
});

describe('scannerPulseContent', () => {
  it('returns null with no baseline — never a first-run wall of "new" findings', () => {
    const diff = diffScannerPulse([row('a', 'b', 0.6), row('c', 'd', 0.5)], null);
    expect(scannerPulseContent(diff)).toBeNull();
  });

  it('returns null when healthy (baseline exists, nothing changed)', () => {
    const prev = buildScannerPulseSnapshot([row('a', 'b', 0.5)]);
    const diff = diffScannerPulse([row('a', 'b', 0.5)], prev);
    expect(scannerPulseContent(diff)).toBeNull();
  });

  it('singular title for exactly one finding', () => {
    const prev = buildScannerPulseSnapshot([]);
    const diff = diffScannerPulse([row('a', 'b', 0.5)], prev);
    const content = scannerPulseContent(diff);
    expect(content.title).toBe('1 unusual correlation detected');
    expect(content.total).toBe(1);
    expect(content.lines).toHaveLength(1);
  });

  it('plural title and correct total for several findings', () => {
    const prev = buildScannerPulseSnapshot([]);
    const diff = diffScannerPulse([row('a', 'b', 0.9), row('c', 'd', 0.6), row('e', 'f', 0.5)], prev);
    const content = scannerPulseContent(diff);
    expect(content.title).toBe('3 unusual correlations detected');
    expect(content.total).toBe(3);
  });

  it('caps named lines at SCANNER_PULSE_MAX_NAMED but keeps the real total', () => {
    const prev = buildScannerPulseSnapshot([]);
    const many = Array.from({ length: SCANNER_PULSE_MAX_NAMED + 4 }, (_, i) => row('x' + i, 'y' + i, 0.9 - i * 0.05));
    const diff = diffScannerPulse(many, prev);
    const content = scannerPulseContent(diff);
    expect(content.total).toBe(many.length);
    expect(content.lines).toHaveLength(SCANNER_PULSE_MAX_NAMED);
  });

  it('fills remaining named slots from `shifted` after `newly` is exhausted', () => {
    const prev = buildScannerPulseSnapshot([row('s1', 's2', 0.2)]);
    const diff = diffScannerPulse([row('n1', 'n2', 0.5), row('s1', 's2', 0.2 + SCANNER_PULSE_SHIFT_THRESHOLD)], prev);
    const content = scannerPulseContent(diff);
    expect(content.total).toBe(2);
    expect(content.lines).toHaveLength(2);
    expect(content.lines[0]).toContain('newly confirmed');
    expect(content.lines[1]).toContain('was');
  });
});
