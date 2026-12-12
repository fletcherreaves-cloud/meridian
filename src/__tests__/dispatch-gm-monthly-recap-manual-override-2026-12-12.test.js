// @ts-nocheck
// GM Monthly Recap -- manual-upload override + vs-last-month + formatting (owner ask, 2026-12-12,
// reacting to a real screenshot of store 10034/Bonifay, November 2026: "for 10034 labor is
// incorrect... same for oepe... Also, KVS should be 86... cash Minus...should be -$2.99...
// Second Side %...is KVS Healthy Usage. You can auto populate it" + "the percents out to 2
// decimals please" + "Digital % vs last month, we should be able to work that number out to 2
// decimals as well."
//
// Root cause (see gm-monthly-recap.js's own header comment above manualOpsAvgFor): the shared
// metric-source.js auto-first chains resolve PER DAY from whichever cloud stream has data that
// day, and for this store/month several auto streams only partially covered the month (e.g.
// qsr_labor_summary covered 17/30 days) -- a real number, just not the same one a GM's manual
// paper reconciliation produces from a complete 30-day Operations Report/Controls upload. These
// tests exercise `manualOpsAvgFor`/`autoResultFor`'s new manual-table-first override directly,
// with a correctly-shaped ctrlRows/opsRows fixture (field name `date`, matching loadCtrlRows'/
// loadOpsRows' real row shape in src/lib/supabase.js -- NOT `dt`, which the base test file's own
// ds.ctrlRows fixture uses and which never actually date-matches anything, old or new).
import { describe, it, expect } from 'vitest';
import {
  RECAP_LINE_ITEMS, autoResultFor, computeMonthlyRecap, rateForScore,
} from '../engine/gm-monthly-recap.js';

const byId = Object.fromEntries(RECAP_LINE_ITEMS.map(i => [i.id, i]));

describe('RECAP_LINE_ITEMS -- manual-override wiring (owner ask, 2026-12-12)', () => {
  it('labor/oepe/kvs/cash_minus/promo_refund each declare a manualSource pointing at the real ctrl_rows/ops_rows field names', () => {
    expect(byId.labor.manualSource).toEqual({ table: 'ctrl', field: 'laborPct' });
    expect(byId.oepe.manualSource).toEqual({ table: 'ops', field: 'oepe' });
    expect(byId.kvs.manualSource).toEqual({ table: 'ops', field: 'kvst' });
    expect(byId.cash_minus.manualSource).toEqual({ table: 'ctrl', field: 'cashOSAmt' });
    expect(byId.promo_refund.manualSource).toEqual({ table: 'ctrl', field: 'promoPct' });
  });

  it('ids for the two renamed items stay exactly as before (settled-snapshot persistence keys)', () => {
    expect(byId.cash_minus.id).toBe('cash_minus');
    expect(byId.cash_minus.label).toBe('Cash +/-');
    expect(byId.second_side.id).toBe('second_side');
    expect(byId.second_side.label).toBe('KVS Healthy Usage');
  });

  it('KVS Healthy Usage is wired to the existing kvsHealthy metric, not a bespoke one, at a 90% target', () => {
    expect(byId.second_side.metricKey).toBe('kvsHealthy');
    expect(byId.second_side.fixedTarget).toBe(0.90);
    expect(byId.second_side.resultSource).toBe('auto');
  });

  it('Digital % Trans is now auto + vs-last-month, not a manual point entry', () => {
    expect(byId.digital.resultSource).toBe('auto');
    expect(byId.digital.metricKey).toBe('digitalPctSales');
    expect(byId.digital.vsLastMonth).toBe(true);
    expect(byId.digital.fixedTarget).toBe(0);
  });
});

describe('autoResultFor -- manual Operations Report/Controls upload takes priority over the auto chain', () => {
  // Full 30-day November coverage in ctrl_rows/ops_rows (real field name `date`, a Date object or
  // ISO string -- manualOpsAvgFor handles both), reproducing the owner's store 10034 reconciliation
  // numbers at a smaller scale: 3 days, not 30, since the test only needs to prove the averaging
  // and the manual-first precedence, not re-derive the exact production figures (those were
  // measured live against Supabase directly, not re-asserted here).
  const range = { s: '2026-11-01', e: '2026-11-30' };
  const ds = {
    ctrlRows: [
      { loc: '0010034', date: '2026-11-01', laborPct: 0.2233, cashOSAmt: -0.45, promoPct: 0.0454 },
      { loc: '0010034', date: '2026-11-02', laborPct: 0.2480, cashOSAmt: 0.07, promoPct: 0.0516 },
      { loc: '0010034', date: '2026-11-03', laborPct: 0.2673, cashOSAmt: 0.00, promoPct: 0.0469 },
    ],
    opsRows: [
      { loc: '10034', date: '2026-11-01', oepe: 190, kvst: 84 },
      { loc: '10034', date: '2026-11-02', oepe: 186, kvst: 87 },
      { loc: '10034', date: '2026-11-03', oepe: 188, kvst: 85 },
    ],
    // A partial, out-of-range-for-this-loc auto-chain fixture so a wrongly-falling-through
    // implementation would read a VISIBLY different (and wrong) number instead of silently
    // reusing the manual figure by coincidence.
    glimpseRows: [{ loc: '0010034', date: '2026-11-15', laborPct: 0.50 }],
  };

  it('labor: plain day-mean of ctrlRows.laborPct over the whole range, loc padding-insensitive', () => {
    const result = autoResultFor(byId.labor, { ds, loc: '0010034', range });
    expect(result).toBeCloseTo((0.2233 + 0.2480 + 0.2673) / 3, 6);
  });

  it('oepe/kvs: plain day-mean of opsRows, matched even though ds rows are unpadded ("10034") and the lookup loc is padded ("0010034")', () => {
    expect(autoResultFor(byId.oepe, { ds, loc: '0010034', range })).toBeCloseTo((190 + 186 + 188) / 3, 6);
    expect(autoResultFor(byId.kvs, { ds, loc: '0010034', range })).toBeCloseTo((84 + 87 + 85) / 3, 6);
  });

  it('cash_minus: SUMS the month\'s daily cash-over/short dollars (sumNotRate), not a mean', () => {
    const result = autoResultFor(byId.cash_minus, { ds, loc: '0010034', range });
    expect(result).toBeCloseTo(-0.45 + 0.07 + 0.00, 6);
  });

  it('promo_refund: plain day-mean of ctrlRows.promoPct', () => {
    const result = autoResultFor(byId.promo_refund, { ds, loc: '0010034', range });
    expect(result).toBeCloseTo((0.0454 + 0.0516 + 0.0469) / 3, 6);
  });

  it('a store/month with no manual Operations Report/Controls upload falls through to the normal auto-first chain, never returns null outright just because manualSource is set', () => {
    const emptyManualDs = { glimpseRows: [{ loc: '0010034', date: '2026-11-05', laborPct: 0.21 }] };
    const result = autoResultFor(byId.labor, { ds: emptyManualDs, loc: '0010034', range });
    // Falls through to metricRate's normal auto chain, which DOES see the one glimpseRows day --
    // proves the fallback path runs, not that it's blocked by a manualSource that found nothing.
    expect(result).toBeCloseTo(0.21, 6);
  });

  it('a date range manualOpsAvgFor has no manual rows for at all (different month) falls through cleanly, no crash', () => {
    const decRange = { s: '2026-12-01', e: '2026-12-31' };
    const result = autoResultFor(byId.labor, { ds, loc: '0010034', range: decRange });
    expect(result).toBe(null); // nothing in ds matches December either, by design of this fixture
  });
});

describe('autoResultFor -- vsLastMonth (Digital % Trans)', () => {
  const thisMonth = { s: '2026-11-01', e: '2026-11-30' };
  it('is this month\'s metricRate minus last month\'s, a signed delta', () => {
    const ds = {
      glimpseRows: [
        { loc: '3708', date: '2026-11-10', digitalPctSales: 0.30 },
        { loc: '3708', date: '2026-10-10', digitalPctSales: 0.25 },
      ],
    };
    const result = autoResultFor(byId.digital, { ds, loc: '3708', range: thisMonth });
    expect(result).toBeCloseTo(0.30 - 0.25, 6);
  });

  it('returns null, never a guess, when either month has no data at all', () => {
    const dsThisOnly = { glimpseRows: [{ loc: '3708', date: '2026-11-10', digitalPctSales: 0.30 }] };
    expect(autoResultFor(byId.digital, { ds: dsThisOnly, loc: '3708', range: thisMonth })).toBe(null);
    expect(autoResultFor(byId.digital, { ds: {}, loc: '3708', range: thisMonth })).toBe(null);
  });

  it('January correctly looks back to the PRIOR YEAR\'s December, not month 0', () => {
    const janRange = { s: '2026-01-01', e: '2026-01-31' };
    const ds = {
      glimpseRows: [
        { loc: '3708', date: '2026-01-10', digitalPctSales: 0.40 },
        { loc: '3708', date: '2025-12-10', digitalPctSales: 0.35 },
      ],
    };
    const result = autoResultFor(byId.digital, { ds, loc: '3708', range: janRange });
    expect(result).toBeCloseTo(0.40 - 0.35, 6);
  });

  it('scores hit/miss against 0 -- flat-or-improved digital mix earns full points, a decline earns none', () => {
    const out = computeMonthlyRecap({
      ds: { glimpseRows: [
        { loc: '3708', date: '2026-11-10', digitalPctSales: 0.30 },
        { loc: '3708', date: '2026-10-10', digitalPctSales: 0.25 },
      ] },
      loc: '3708', year: 2026, month: 11,
      manualInputs: { pac: 0, clean_walk: false, food_safety_walk: false, weekly_gm_sheet: 0, crew_accounts: 7, contacts_800: 0 },
    });
    const digitalLine = out.lines.find(l => l.id === 'digital');
    expect(digitalLine.result).toBeCloseTo(0.05, 6);
    expect(digitalLine.points).toBe(byId.digital.maxPoints);
  });
});

describe('formatting -- 2 decimals on percents, 0 decimals on service-timing seconds (owner ask, 2026-12-12)', () => {
  it('every percent-formatted line renders to exactly 2 decimal places', () => {
    const pctItems = RECAP_LINE_ITEMS.filter(i => i.inputKind === 'percent');
    expect(pctItems.length).toBeGreaterThan(0);
    for (const item of pctItems) {
      expect(item.fmt(0.235)).toBe('23.50%');
      expect(item.fmt(0.2)).toBe('20.00%');
      expect(item.fmt(null)).toBe('—');
    }
  });

  it('seconds-formatted lines (OEPE/KVS) stay integer, no decimals', () => {
    const secItems = RECAP_LINE_ITEMS.filter(i => i.inputKind === 'seconds');
    expect(secItems.length).toBeGreaterThan(0);
    for (const item of secItems) {
      expect(item.fmt(188.7)).toBe('189s');
      expect(item.fmt(null)).toBe('—');
    }
  });

  it('dollars-formatted Cash +/- still renders with its existing 2-decimal dollar format', () => {
    expect(byId.cash_minus.fmt(-2.994)).toBe('$-2.99');
    expect(byId.cash_minus.fmt(null)).toBe('—');
  });
});

// rateForScore import above is exercised indirectly by computeMonthlyRecap in the digital-points
// test; kept imported for lint/unused-import hygiene parity with the base test file's own style.
void rateForScore;
