// @ts-nocheck
// Owner decision `dec-vsly-auto-first-2026-12-15` ("need to make it work with our current flow").
// vs-ly.js's header said AUTO-FIRST but its code walked manual `laborRows` first. These tests pin
// the per-day rule (auto covers a day -> auto wins; auto has nothing for that day -> manual fills)
// THROUGH real consumers -- fob-reference.js's resolveMetricForRange (compSalesPct/salesProjection)
// and one-pager-data.js's buildReviewActuals (gc vs LY) -- not just the engine, so reverting
// the vs-ly.js reorder, or un-wiring either consumer from it, fails here.
// (CLAUDE.md: "would this verification still pass if the change were reverted?")
import { describe, it, expect } from 'vitest';
import { autoFirstDaily, matchedVsLY } from '../engine/vs-ly.js';
import { resolveMetricForRange } from '../engine/fob-reference.js';
import { buildReviewActuals } from '../engine/one-pager-data.js';

const d = s => new Date(s + 'T00:00:00Z');
const range = { s: d('2026-12-01'), e: d('2026-12-03') };
const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
// LY rows sit exactly 364 days back (2025-12-02..04) -- the manual-shadow leg's key.
const lyDays = ['2025-12-02', '2025-12-03', '2025-12-04'];

describe('vs-ly per-day auto-first, through the real consumers', () => {
  it('compSalesPct (fob-reference): a STALE manual upload covering all 3 days does not override auto; ratio reflects AUTO current', () => {
    const ds = {
      laborRows: [
        ...days.map(x => ({ loc: '7', date: d(x), sales: 1000 })),            // stale manual current (would read -50%)
        ...lyDays.map(x => ({ loc: '7', date: d(x), sales: 2000 })),          // manual LY shadow
      ],
      qsrActSummaryRows: days.map(x => ({ loc: '7', date: d(x), sales: 2200, lySales: 2000 })),
    };
    expect(resolveMetricForRange(ds, '7', 'compSalesPct', range)).toBeCloseTo(0.1, 6);   // 2200 vs 2000 -> +10%, not 1000 vs 2000 -> -50%
    expect(resolveMetricForRange(ds, '7', 'salesProjection', range)).toBe(2200 * 3);
  });

  it('compSalesPct: per-day, not per-range -- manual fills ONLY the day auto lacks (no whole-row override, nothing blanked)', () => {
    const ds = {
      laborRows: [
        { loc: '7', date: d('2026-12-03'), sales: 3000 },                      // only day auto has no value for
        { loc: '7', date: d('2025-12-04'), sales: 2500 },                      // its manual LY shadow
      ],
      qsrActSummaryRows: [
        { loc: '7', date: d('2026-12-01'), sales: 2200, lySales: 2000 },
        { loc: '7', date: d('2026-12-02'), sales: 2100, lySales: 2000 },
      ],
    };
    // cur = 2200 + 2100 + 3000(manual fill) ; ly = 2000 + 2000 + 2500(manual shadow)
    expect(resolveMetricForRange(ds, '7', 'salesProjection', range)).toBe(7300);
    expect(resolveMetricForRange(ds, '7', 'compSalesPct', range)).toBeCloseTo(7300 / 6500 - 1, 6);
  });

  it('gc vs LY (one-pager buildReviewActuals): auto DAR gc beats stale manual gc, manual fills the uncovered day', () => {
    const ds = {
      laborRows: [
        { loc: '7', date: d('2026-12-01'), gc: 100 },                           // stale manual, auto covers 12-01
        { loc: '7', date: d('2026-12-03'), gc: 900 },                           // fills 12-03 (auto has none)
        { loc: '7', date: d('2025-12-02'), gc: 1000 }, { loc: '7', date: d('2025-12-04'), gc: 1000 },
      ],
      qsrActSummaryRows: [
        { loc: '7', date: d('2026-12-01'), gc: 1100, lyGc: 1000 },
        { loc: '7', date: d('2026-12-02'), gc: 1100, lyGc: 1000 },
      ],
    };
    const m = matchedVsLY(ds, ['7'], range, 'gc');
    expect(m.cur).toBe(1100 + 1100 + 900);
    expect(m.ly).toBe(3000);
    // and the real consumer reads the same matched-day figure (guards un-wiring, not just the engine)
    const out = buildReviewActuals(ds, ['7'], { s: '2026-12-01', e: '2026-12-03' });
    expect(out.gcVsLY).toBeCloseTo(3100 / 3000 - 1, 9);
  });
});

describe('vs-ly legs and last-year resolution order', () => {
  it('current order: DAR -> Sales Ledger -> LifeLenz (dt-keyed, padded loc) -> manual laborRows -> manual daily DAR', () => {
    const ds = {
      qsrActSummaryRows: [{ loc: '7', date: d('2026-12-01'), sales: 10 }],
      salesLedgerRows: [{ loc: '7', date: d('2026-12-01'), allNetSales: 20 }, { loc: '7', date: d('2026-12-02'), allNetSales: 21 }],
      lifelenzDarDailyRows: [{ loc: '0000007', dt: '2026-12-01', netSales: 30 }, { loc: '0000007', dt: '2026-12-02', netSales: 31 }, { loc: '0000007', dt: '2026-12-03', netSales: 32 }],
      laborRows: [{ loc: '7', date: d('2026-12-01'), sales: 40 }, { loc: '7', date: d('2026-12-02'), sales: 41 }, { loc: '7', date: d('2026-12-03'), sales: 42 }, { loc: '7', date: d('2026-12-04'), sales: 43 }],
      darManualDailyRows: [{ loc: '7', date: d('2026-12-03'), sales: 50 }, { loc: '7', date: d('2026-12-04'), sales: 51 }],
    };
    const r4 = { s: d('2026-12-01'), e: d('2026-12-04') };
    const { curByDate } = autoFirstDaily(ds, '7', r4, 'sales');
    expect(curByDate).toEqual({ '2026-12-01': 10, '2026-12-02': 21, '2026-12-03': 32, '2026-12-04': 43 });
    const { curByDate: g } = autoFirstDaily({ lifelenzDarDailyRows: [{ loc: '7', dt: '2026-12-01', transactions: 9 }], darManualDailyRows: [{ loc: '7', date: d('2026-12-02'), gc: 8 }] }, '7', r4, 'gc');
    expect(g).toEqual({ '2026-12-01': 9, '2026-12-02': 8 });
  });

  it('LY order: DAR own -> Ledger LY -> auto 364-day shadow -> manual 364-day shadow', () => {
    const ds = {
      qsrActSummaryRows: [
        { loc: '7', date: d('2026-12-01'), sales: 100, lySales: 95 },          // own LY (sane vs the 99 manual shadow)
        { loc: '7', date: d('2026-12-02'), sales: 100 },
        { loc: '7', date: d('2026-12-03'), sales: 100 },
        { loc: '7', date: d('2025-12-04'), sales: 33 },                          // auto shadow for 2026-12-03
      ],
      salesLedgerRows: [{ loc: '7', date: d('2026-12-02'), allNetSales: 100, allNetSalesLY: 90 }],
      laborRows: [{ loc: '7', date: d('2025-12-02'), sales: 99 }, { loc: '7', date: d('2025-12-03'), sales: 98 }, { loc: '7', date: d('2025-12-04'), sales: 97 }],
    };
    const { lyByDate } = autoFirstDaily(ds, '7', range, 'sales');
    expect(lyByDate['2026-12-01']).toBe(95);   // DAR own beats manual shadow 99
    expect(lyByDate['2026-12-02']).toBe(90);   // ledger LY beats manual shadow 98
    expect(lyByDate['2026-12-03']).toBe(33);   // auto shadow beats manual shadow 97
    const manualOnly = autoFirstDaily({ laborRows: ds.laborRows, qsrActSummaryRows: [{ loc: '7', date: d('2026-12-03'), sales: 100 }] }, '7', range, 'sales');
    expect(manualOnly.lyByDate['2026-12-03']).toBe(97);   // manual shadow still fills when nothing auto exists
  });

  it('partial-day own-LY guard: a DAR ly under 50% of an independent 364-day shadow is the 2026-11-17 artifact, not a comp', () => {
    // live measurement 2026-12-15: 25 of 25 rows on 2026-11-17 had own-LY 0.29-0.31 x the shadow; every other day >= 0.859
    const ds = {
      qsrActSummaryRows: [
        { loc: '7', date: d('2026-12-01'), sales: 1000, lySales: 300 },        // partial LY (shadow is 1000)
        { loc: '7', date: d('2026-12-02'), sales: 1000, lySales: 950 },        // normal LY, slightly below shadow -> kept
      ],
      laborRows: [{ loc: '7', date: d('2025-12-02'), sales: 1000 }, { loc: '7', date: d('2025-12-03'), sales: 1000 }],
    };
    const { lyByDate } = autoFirstDaily(ds, '7', range, 'sales');
    expect(lyByDate['2026-12-01']).toBe(1000);
    expect(lyByDate['2026-12-02']).toBe(950);
    // with no shadow to contradict it, the own-LY is trusted as before (nothing blanked)
    const noShadow = autoFirstDaily({ qsrActSummaryRows: ds.qsrActSummaryRows }, '7', range, 'sales');
    expect(noShadow.lyByDate['2026-12-01']).toBe(300);
  });
});
