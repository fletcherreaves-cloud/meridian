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
  buildRecapSnapshot, recapFromSnapshot,
} from '../engine/gm-monthly-recap.js';

const byId = Object.fromEntries(RECAP_LINE_ITEMS.map(i => [i.id, i]));

describe('RECAP_LINE_ITEMS -- manual-override wiring (owner ask, 2026-12-12)', () => {
  it('labor/oepe/kvs/cash_minus/promo_refund each declare a manualSource pointing at the real ctrl_rows/ops_rows field names', () => {
    // labor also carries weightFields (2026-12-12, same-session resolution of the 0.32pp gap --
    // see manualOpsAvgFor's own header): a plain day-mean of a daily %  is "averaging averages",
    // dollar-weighted by the SAME upload's own spph*actHrs sales proxy instead.
    expect(byId.labor.manualSource).toEqual({ table: 'ctrl', field: 'laborPct', weightFields: ['spph', 'actHrs'] });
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

  it('KVS Healthy Usage is sourced manual-first too (owner Phase-1 declaration, 2026-12-12), with the pre-existing auto kvsHealthy chain as its fallback', () => {
    expect(byId.second_side.manualSource).toEqual({ table: 'ops', field: 'kvsu' });
    expect(byId.second_side.metricKey).toBe('kvsHealthy');
    expect(byId.second_side.fixedTarget).toBe(0.90);
    expect(byId.second_side.resultSource).toBe('auto');
  });

  it('Digital % Trans is auto + vs-last-month, scored on the owner\'s combined test (Phase-2 declaration, 2026-12-12): beat last month AND >=20%', () => {
    expect(byId.digital.resultSource).toBe('auto');
    expect(byId.digital.metricKey).toBe('digitalPctSales');
    expect(byId.digital.vsLastMonth).toBe(true);
    expect(byId.digital.fixedTarget).toBe(0.20);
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
      { loc: '10034', date: '2026-11-01', oepe: 190, kvst: 84, kvsu: 0 },
      { loc: '10034', date: '2026-11-02', oepe: 186, kvst: 87, kvsu: 0.36 },
      { loc: '10034', date: '2026-11-03', oepe: 188, kvst: 85, kvsu: 0 },
    ],
    // A partial, out-of-range-for-this-loc auto-chain fixture so a wrongly-falling-through
    // implementation would read a VISIBLY different (and wrong) number instead of silently
    // reusing the manual figure by coincidence.
    glimpseRows: [{ loc: '0010034', date: '2026-11-15', laborPct: 0.50 }],
  };

  it('labor: falls back to a plain day-mean of ctrlRows.laborPct when the fixture has no spph/actHrs to weight by (loc padding-insensitive)', () => {
    // This fixture's ctrlRows rows carry no spph/actHrs, so manualOpsAvgFor's weighted-sum stays
    // at 0 and it falls back to the unweighted mean -- same number as before this dispatch.
    const result = autoResultFor(byId.labor, { ds, loc: '0010034', range });
    expect(result).toBeCloseTo((0.2233 + 0.2480 + 0.2673) / 3, 6);
  });

  it('labor: dollar-weights by spph*actHrs when present, NOT a plain day-mean (2026-12-12 resolution of the owner\'s measured 0.32pp gap)', () => {
    // Reproduces the real store-10034/Nov-2026 shape at 3 days: two low-sales days and one much
    // higher-sales day with a different labor_pct -- a plain mean and a dollar-weighted mean must
    // disagree, or this test can't tell the two implementations apart.
    const weightedDs = {
      ctrlRows: [
        { loc: '0010034', date: '2026-11-01', laborPct: 0.20, spph: 50, actHrs: 100 },  // sales $5,000
        { loc: '0010034', date: '2026-11-02', laborPct: 0.20, spph: 50, actHrs: 100 },  // sales $5,000
        { loc: '0010034', date: '2026-11-03', laborPct: 0.40, spph: 100, actHrs: 400 }, // sales $40,000
      ],
    };
    const result = autoResultFor(byId.labor, { ds: weightedDs, loc: '0010034', range });
    const plainMean = (0.20 + 0.20 + 0.40) / 3; // 0.2667 -- what the old, un-weighted code would return
    const dollarWeighted = (0.20 * 5000 + 0.20 * 5000 + 0.40 * 40000) / (5000 + 5000 + 40000); // 0.36
    expect(result).toBeCloseTo(dollarWeighted, 6);
    expect(result).not.toBeCloseTo(plainMean, 2);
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

  it('second_side (KVS Healthy Usage): plain day-mean of opsRows.kvsu (owner Phase-1 declaration, 2026-12-12)', () => {
    const result = autoResultFor(byId.second_side, { ds, loc: '0010034', range });
    expect(result).toBeCloseTo((0 + 0.36 + 0) / 3, 6);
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

describe('computeMonthlyRecap -- Digital % Trans combined test (owner declaration, 2026-12-12: "Beat last month or better than last month and >=20% result")', () => {
  const baseManual = { pac: 0, clean_walk: false, food_safety_walk: false, weekly_gm_sheet: 0, crew_accounts: 7, contacts_800: 0 };

  function digitalLineFor(thisV, prevV) {
    const out = computeMonthlyRecap({
      ds: { glimpseRows: [
        { loc: '3708', date: '2026-11-10', digitalPctSales: thisV },
        { loc: '3708', date: '2026-10-10', digitalPctSales: prevV },
      ] },
      loc: '3708', year: 2026, month: 11, manualInputs: baseManual,
    });
    return out.lines.find(l => l.id === 'digital');
  }

  it('full points when BOTH legs hold: beats last month AND >=20%', () => {
    const line = digitalLineFor(0.25, 0.20);
    expect(line.result).toBeCloseTo(0.25, 6);
    expect(line.prevResult).toBeCloseTo(0.20, 6);
    expect(line.points).toBe(byId.digital.maxPoints);
  });

  it('zero points when it beats last month but is still under the 20% floor', () => {
    const line = digitalLineFor(0.15, 0.10);
    expect(line.points).toBe(0);
  });

  it('zero points when it clears 20% but DECLINED from last month', () => {
    const line = digitalLineFor(0.22, 0.28);
    expect(line.points).toBe(0);
  });

  it('a flat (equal) month counts as "beat or better" -- >= on both legs, not strictly >', () => {
    const line = digitalLineFor(0.20, 0.20);
    expect(line.points).toBe(byId.digital.maxPoints);
  });

  it('returns null, never a guess, when either month has no Glimpse coverage at all', () => {
    const out1 = computeMonthlyRecap({
      ds: { glimpseRows: [{ loc: '3708', date: '2026-11-10', digitalPctSales: 0.30 }] },
      loc: '3708', year: 2026, month: 11, manualInputs: baseManual,
    });
    const line1 = out1.lines.find(l => l.id === 'digital');
    expect(line1.result).toBeCloseTo(0.30, 6);
    expect(line1.prevResult).toBe(null);
    expect(line1.points).toBe(null);

    const out2 = computeMonthlyRecap({ ds: {}, loc: '3708', year: 2026, month: 11, manualInputs: baseManual });
    const line2 = out2.lines.find(l => l.id === 'digital');
    expect(line2.points).toBe(null);
  });

  it('a manual override on `result` still grades the "beat last month" leg against the REAL auto-pulled prior month, never a guessed/overridden prevResult', () => {
    const out = computeMonthlyRecap({
      ds: { glimpseRows: [{ loc: '3708', date: '2026-10-10', digitalPctSales: 0.30 }] }, // only last month has data
      loc: '3708', year: 2026, month: 11,
      manualInputs: { ...baseManual, digital: 0.25 }, // admin overrides THIS month's result to 25%
    });
    const line = out.lines.find(l => l.id === 'digital');
    expect(line.isOverride).toBe(true);
    expect(line.result).toBe(0.25);
    expect(line.prevResult).toBeCloseTo(0.30, 6); // real prior-month figure, not derived from the override
    expect(line.points).toBe(0); // 0.25 >= 0.20 (floor OK) but 0.25 < 0.30 (did not beat last month)
  });

  it('January correctly looks back to the PRIOR YEAR\'s December for prevResult, not month 0', () => {
    const out = computeMonthlyRecap({
      ds: { glimpseRows: [
        { loc: '3708', date: '2026-01-10', digitalPctSales: 0.40 },
        { loc: '3708', date: '2025-12-10', digitalPctSales: 0.35 },
      ] },
      loc: '3708', year: 2026, month: 1, manualInputs: baseManual,
    });
    const line = out.lines.find(l => l.id === 'digital');
    expect(line.prevResult).toBeCloseTo(0.35, 6);
    expect(line.points).toBe(byId.digital.maxPoints); // 0.40 >= 0.35 and 0.40 >= 0.20
  });

  it('buildRecapSnapshot/recapFromSnapshot preserve prevResult, not just the final points', () => {
    const live = digitalLineViaFullRecap();
    function digitalLineViaFullRecap() {
      const out = computeMonthlyRecap({
        ds: { glimpseRows: [
          { loc: '3708', date: '2026-11-10', digitalPctSales: 0.25 },
          { loc: '3708', date: '2026-10-10', digitalPctSales: 0.20 },
        ] },
        loc: '3708', year: 2026, month: 11, manualInputs: baseManual,
      });
      return out;
    }
    const snapshot = buildRecapSnapshot(live);
    const restored = recapFromSnapshot(snapshot, { year: 2026, month: 11, loc: '3708' });
    const liveLine = live.lines.find(l => l.id === 'digital');
    const restoredLine = restored.lines.find(l => l.id === 'digital');
    expect(restoredLine.prevResult).toBeCloseTo(liveLine.prevResult, 6);
    expect(restoredLine.points).toBe(liveLine.points);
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
    expect(byId.cash_minus.fmt(-2.994)).toBe('-$2.99'); // card 12 (2026-12-15): minus sign in front of the $ -- the 2-decimal format itself is unchanged
    expect(byId.cash_minus.fmt(null)).toBe('—');
  });
});

// rateForScore import above is exercised indirectly by computeMonthlyRecap in the digital-points
// test; kept imported for lint/unused-import hygiene parity with the base test file's own style.
void rateForScore;
