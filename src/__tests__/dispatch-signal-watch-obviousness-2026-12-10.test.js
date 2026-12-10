// @ts-nocheck
// Owner-directed 2026-12-10: Morning Brief's "Signal Watch" promoted-correlation list was auditing
// as 100% mechanically expected pairs (verified live via custom_signals, all 19 promoted rows).
// classifyObviousPair (src/engine/signal-registry.js) catches those pairs by metadata alone, no
// ds/data required, so Signal Watch can be reserved for genuine cross-domain findings.
import { describe, it, expect } from 'vitest';
import { classifyObviousPair } from '../engine/signal-registry.js';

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
