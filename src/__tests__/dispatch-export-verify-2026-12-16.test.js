// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { diffExportAgainstStored, exportSpan, withinSpan, verdictLine, rowsToApply, dateKey } from '../engine/export-verify.js';

const d = (s) => new Date(s + 'T00:00:00');

describe('export verify: diffExportAgainstStored', () => {
  it('matches identical store-days, ignoring loc padding and Date vs string dates', () => {
    const exp = [{ loc: '3708', date: d('2026-12-10'), cashOSAmt: -12.5, tRedAPct: 0.4 }];
    const sto = [{ loc: '0003708', date: '2026-12-10', cashOSAmt: -12.5, tRedAPct: 0.4 }];
    const r = diffExportAgainstStored('ctrl_rows', exp, sto);
    expect(r.compared).toBe(1);
    expect(r.matched).toBe(1);
    expect(r.mismatches).toEqual([]);
  });

  it('catches an in-progress capture the export later corrected (the 5985 Dec 13 shape)', () => {
    const exp = [{ loc: '5985', date: d('2026-12-13'), cashOSAmt: 7.63 }];
    const sto = [{ loc: '5985', date: d('2026-12-13'), cashOSAmt: -4030 }];
    const r = diffExportAgainstStored('ctrl_rows', exp, sto);
    expect(r.matched).toBe(0);
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ loc: '5985', date: '2026-12-13', field: 'cashOSAmt', exportValue: 7.63, storedValue: -4030 });
    expect(r.mismatches[0].delta).toBeCloseTo(-4037.63, 2);
  });

  it('treats a stored null as a mismatch when the export carries a number', () => {
    const r = diffExportAgainstStored('ctrl_rows', [{ loc: '1', date: d('2026-12-01'), promoAmt: 5 }], [{ loc: '1', date: d('2026-12-01'), promoAmt: null }]);
    expect(r.mismatches[0]).toMatchObject({ field: 'promoAmt', storedValue: null, delta: null });
  });

  it('does not verify fields the export does not carry (null export value)', () => {
    const r = diffExportAgainstStored('ctrl_rows', [{ loc: '1', date: d('2026-12-01'), promoAmt: null, discAmt: 3 }], [{ loc: '1', date: d('2026-12-01'), promoAmt: 99, discAmt: 3 }]);
    expect(r.mismatches).toEqual([]);
    expect(r.fields).toBe(1);
  });

  it('allows sub-cent rounding but not a cent, and half a second on service times only', () => {
    const e = [{ loc: '1', date: d('2026-12-01'), cashOSAmt: 10.001, oepe: 120 }];
    expect(diffExportAgainstStored('x', e, [{ loc: '1', date: d('2026-12-01'), cashOSAmt: 10.004, oepe: 120.4 }]).mismatches).toEqual([]);
    const bad = diffExportAgainstStored('x', e, [{ loc: '1', date: d('2026-12-01'), cashOSAmt: 10.02, oepe: 121 }]);
    expect(bad.mismatches.map(m => m.field).sort()).toEqual(['cashOSAmt', 'oepe']);
  });

  it('reports store-days missing from the app and counts ones only the app has', () => {
    const exp = [{ loc: '1', date: d('2026-12-01'), a: 1 }, { loc: '2', date: d('2026-12-01'), a: 1 }];
    const sto = [{ loc: '1', date: d('2026-12-01'), a: 1 }, { loc: '9', date: d('2026-12-01'), a: 1 }];
    const r = diffExportAgainstStored('x', exp, sto);
    expect(r.missingInStored).toEqual([{ loc: '2', date: '2026-12-01' }]);
    expect(r.onlyInStored).toBe(1);
  });

  it('a store-day listed twice in one export is compared once (first wins)', () => {
    const exp = [{ loc: '1', date: d('2026-12-01'), a: 1 }, { loc: '1', date: d('2026-12-01'), a: 2 }];
    const r = diffExportAgainstStored('x', exp, [{ loc: '1', date: d('2026-12-01'), a: 1 }]);
    expect(r.compared).toBe(1);
    expect(r.mismatches).toEqual([]);
  });
});

describe('export verify: last-year fields', () => {
  it('never compares *LY columns (each export picks its own last-year basis)', () => {
    const r = diffExportAgainstStored('ops_sales_daily', [{ loc: '1', date: d('2026-11-02'), allNetSales: 100, allNetSalesLY: 9384.91 }], [{ loc: '1', date: d('2026-11-02'), allNetSales: 100, allNetSalesLY: 12197.31 }]);
    expect(r.mismatches).toEqual([]);
    expect(r.matched).toBe(1);
  });
});

describe('export verify: span, verdict, apply set', () => {
  it('span covers the export dates and withinSpan drops stored rows outside it', () => {
    const span = exportSpan([{ date: d('2026-12-03') }, { date: d('2026-12-09') }]);
    expect(span).toEqual({ from: '2026-12-03', to: '2026-12-09' });
    expect(withinSpan([{ date: '2026-12-02' }, { date: '2026-12-05' }], span)).toHaveLength(1);
  });

  it('verdict says plainly when everything matches, and when it does not', () => {
    const ok = diffExportAgainstStored('x', [{ loc: '1', date: d('2026-12-01'), a: 1 }], [{ loc: '1', date: d('2026-12-01'), a: 1 }]);
    expect(verdictLine([ok])).toMatch(/All 1 store-days match/);
    const bad = diffExportAgainstStored('x', [{ loc: '1', date: d('2026-12-01'), a: 1, b: 2 }], [{ loc: '1', date: d('2026-12-01'), a: 9, b: 9 }]);
    expect(verdictLine([bad])).toMatch(/^1 store-day differ/);
  });

  it('apply set holds only mismatched or missing store-days, never matching ones', () => {
    const exp = { ctrl_rows: [
      { loc: '1', date: d('2026-12-01'), a: 1 },
      { loc: '2', date: d('2026-12-01'), a: 5 },
      { loc: '3', date: d('2026-12-01'), a: 7 },
    ] };
    const sto = [{ loc: '1', date: d('2026-12-01'), a: 1 }, { loc: '2', date: d('2026-12-01'), a: 0 }];
    const res = [diffExportAgainstStored('ctrl_rows', exp.ctrl_rows, sto)];
    const picked = rowsToApply(exp, res)('ctrl_rows').map(r => r.loc).sort();
    expect(picked).toEqual(['2', '3']);
  });

  it('dateKey is local-calendar stable', () => {
    expect(dateKey(new Date(2026, 11, 5))).toBe('2026-12-05');
    expect(dateKey('2026-12-05T00:00:00')).toBe('2026-12-05');
  });
});
