// @ts-nocheck
// Owner-directed 2026-12-10: Morning Brief's "Signal Watch" promoted-correlation list was auditing
// as 100% mechanically expected pairs (verified live via custom_signals, all 19 promoted rows).
// classifyObviousPair (src/engine/signal-registry.js) catches those pairs by metadata alone, no
// ds/data required, so Signal Watch can be reserved for genuine cross-domain findings.
import { describe, it, expect } from 'vitest';
import { classifyObviousPair, partitionByObviousness } from '../engine/signal-registry.js';

describe('classifyObviousPair -- every one of the 19 live-promoted pairs (measured 2026-12-10)', () => {
  const OBVIOUS_PAIRS = [
    ['glSales', 'glGC'],
    ['qaSales', 'qaNeedHrs'],
    ['otHrs', 'otDollar'],
    ['actVsSched', 'actVsSchedOpp'],
    ['actVsNeed', 'oppCostDollar'],
    ['glGC', 'glPromoAmt'],
    ['glSales', 'glPromoAmt'],
    ['crewHrs', 'schedHrs'],
    ['sales', 'variableNeeded'],
    ['projGC', 'projSales'],
    ['qaSales', 'qaGC'],
    ['gc', 'promoAmt'],
    ['qaGC', 'qaNeedHrs'],
    ['glGC', 'slSales'],
    ['qaActHrs', 'qaNeedHrs'],
  ];

  it.each(OBVIOUS_PAIRS)('flags %s <-> %s as obvious, order-independent', (x, y) => {
    expect(classifyObviousPair(x, y)).toBeTruthy();
    expect(classifyObviousPair(y, x)).toBeTruthy();
  });
});

describe('classifyObviousPair -- genuine candidates pass through as null', () => {
  it('does not flag weather vs sales', () => {
    expect(classifyObviousPair('wxTmax', 'sales')).toBeNull();
    expect(classifyObviousPair('wxRain', 'gc')).toBeNull();
  });

  it('does not flag day-of-week vs a service metric', () => {
    expect(classifyObviousPair('calFri', 'oepe')).toBeNull();
  });

  it('does not flag one normalized rate against another, or a rate against an unrelated domain', () => {
    expect(classifyObviousPair('discPct', 'laborPct')).toBeNull();
    expect(classifyObviousPair('cashOSPct', 'wxTavg')).toBeNull();
  });

  it('flags a metric paired with itself', () => {
    expect(classifyObviousPair('sales', 'sales')).toBeTruthy();
  });
});

describe('partitionByObviousness -- the Scanner "curated library of givens" split (owner-directed 2026-12-11)', () => {
  const rows = [
    { xKey: 'glSales', yKey: 'glGC', r: 0.99, n: 648 },        // given
    { xKey: 'wxTmax', yKey: 'sales', r: 0.42, n: 400 },         // noteworthy
    { xKey: 'otHrs', yKey: 'otDollar', r: 0.99, n: 2537 },      // given
    { xKey: 'calFri', yKey: 'oepe', r: 0.38, n: 300 },          // noteworthy
  ];

  it('keeps every row -- nothing is dropped by the split, only sorted', () => {
    const { noteworthy, givens } = partitionByObviousness(rows);
    expect(noteworthy.length + givens.length).toBe(rows.length);
  });

  it('puts the obvious pairs in givens, with their reason attached', () => {
    const { givens } = partitionByObviousness(rows);
    expect(givens.map(r => r.xKey + '|' + r.yKey).sort()).toEqual(['glSales|glGC', 'otHrs|otDollar'].sort());
    expect(givens.every(r => typeof r.obviousReason === 'string' && r.obviousReason.length > 0)).toBe(true);
  });

  it('puts the genuine candidates in noteworthy, untouched (no obviousReason field)', () => {
    const { noteworthy } = partitionByObviousness(rows);
    expect(noteworthy.map(r => r.xKey + '|' + r.yKey).sort()).toEqual(['calFri|oepe', 'wxTmax|sales'].sort());
    expect(noteworthy.every(r => !('obviousReason' in r))).toBe(true);
  });

  it('handles an empty or missing input without throwing', () => {
    expect(partitionByObviousness([])).toEqual({ noteworthy: [], givens: [] });
    expect(partitionByObviousness(undefined)).toEqual({ noteworthy: [], givens: [] });
  });
});
