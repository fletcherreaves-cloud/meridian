// @ts-nocheck
// Daily Activity Feed on a day covered only by the manual DAR upload (owner report 2026-12-17:
// "not updating even after manual upload of dar"). withDarAutoFallback picked the manual tier
// correctly (dar_rows 2,592 rows vs LifeLenz 56 for that day), but aggregateByStore only read
// speed times from LifeLenz rows, so OEPE/R2P showed blank, and Labor % showed 0.00% because
// manual rows carry no labor dollars. Rows below use the real manual pipeline:
// darRowsToDailyActivityShape -> _collapseManualToHourly -> aggregateByStore.
import { describe, it, expect } from 'vitest';
import { darRowsToDailyActivityShape, _collapseManualToHourly } from '../lib/supabase.js';
import { aggregateByStore } from '../views/signals.js';

// Parsed dar_rows shape, as _loadManualDarShaped builds it (quarter-hour rows).
const q = (hour, sales, gc, oepe, oepePk, r2p) => ({
  loc: '3708', date: new Date('2026-12-17T00:00:00'), hour, sales, gc, oepe, oepePk, r2p, ctp: null,
});
const rows = () => _collapseManualToHourly(darRowsToDailyActivityShape([
  q('06:15', 100, 10, 130, 120, 90),
  q('06:30', 300, 30, 110, 100, 70),
  q('07:15', 200, 20, 150, 150, null),
]));

describe('Daily Activity Feed: manual-DAR-only day', () => {
  it('shows OEPE (W/O Parked basis), guest-weighted', () => {
    const [s] = aggregateByStore(rows());
    // (120*10 + 100*30 + 150*20) / 60
    expect(s.oepeSec).toBeCloseTo(7200 / 60, 6);
  });
  it('shows R2P from the rows that have it', () => {
    const [s] = aggregateByStore(rows());
    expect(s.r2pSec).toBeCloseTo((90 * 10 + 70 * 30) / 40, 6);
  });
  it('leaves KVS and Labor % blank instead of showing 0.00%', () => {
    const [s] = aggregateByStore(rows());
    expect(s.salesTotal).toBe(600);
    expect(s.kvsSec).toBeNull();
    expect(s.laborCostPct).toBeNull();
    expect(s.allFallback).toBe(true);
  });
  it('falls back to plain OEPE when the upload has no W/O Parked column', () => {
    const r = _collapseManualToHourly(darRowsToDailyActivityShape([q('06:15', 100, 10, 130, 0, 90)]));
    expect(aggregateByStore(r)[0].oepeSec).toBeCloseTo(130, 6);
  });
});
