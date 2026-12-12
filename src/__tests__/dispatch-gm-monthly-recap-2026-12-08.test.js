// @ts-nocheck
// GM Monthly Recap (owner ask, 2026-12-08: digitizing the real paper "2026 Monthly Recaps" GM
// bonus/scoring form). Pure-logic tests only -- src/engine/gm-monthly-recap.js has no I/O.
import { describe, it, expect } from 'vitest';
import {
  RECAP_LINE_ITEMS, RECAP_TOTAL_POINTS, rateForScore, autoTargetFor, districtSmgAverage,
  mostRecentVisit, computeMonthlyRecap, RECAP_PERIODS, recapPeriodByKey,
  rollupStorePeriod, rollupGroupPeriod, buildRecapSnapshot, recapFromSnapshot,
} from '../engine/gm-monthly-recap.js';

describe('RECAP_LINE_ITEMS', () => {
  it('weights sum to 100 (RECAPS SCORE % (100) per the form), with EcoSure correctly excluded as its own "bonus 5pts" on top', () => {
    const total = RECAP_LINE_ITEMS.filter(i => !i.penalty && !i.bonus).reduce((s, i) => s + i.maxPoints, 0);
    expect(total).toBe(RECAP_TOTAL_POINTS);
  });

  it('every item has a scorer function and a resultSource', () => {
    for (const item of RECAP_LINE_ITEMS) {
      expect(typeof item.score).toBe('function');
      expect(['auto', 'manual', 'visit']).toContain(item.resultSource);
    }
  });
});

describe('rateForScore (GM Score % -> Rate % payout table)', () => {
  it('matches the 4 bands read off the form: 50-/60/70/80+', () => {
    expect(rateForScore(0.45)).toBe(0);
    expect(rateForScore(0.50)).toBe(0);
    expect(rateForScore(0.59)).toBe(0);
    expect(rateForScore(0.60)).toBe(0.03);
    expect(rateForScore(0.65)).toBe(0.03);
    expect(rateForScore(0.70)).toBe(0.04);
    expect(rateForScore(0.79)).toBe(0.04);
    expect(rateForScore(0.80)).toBe(0.05);
    expect(rateForScore(0.95)).toBe(0.05);
  });

  it('returns null for a null score, never a guessed rate', () => {
    expect(rateForScore(null)).toBe(null);
  });
});

describe('autoTargetFor', () => {
  it('reads a fixedTarget when given, over any targetField', () => {
    const item = { fixedTarget: 0.04, targetField: 'tLabor' };
    expect(autoTargetFor(item, '3708')).toBe(0.04);
  });

  it('reads DEFAULT_TARGETS[loc][targetField] when no fixedTarget', () => {
    const item = { targetField: 'tOepe' };
    expect(autoTargetFor(item, '3708')).toBe(140); // DEFAULT_TARGETS['3708'].tOepe
  });

  it('returns null for an unknown store or a missing field', () => {
    expect(autoTargetFor({ targetField: 'tOepe' }, 'nope')).toBe(null);
    expect(autoTargetFor({}, '3708')).toBe(null);
  });
});

describe('districtSmgAverage', () => {
  it('response-count-weighted average across stores for the same year/month', () => {
    const smgRows = [
      { loc: '3708', year: 2026, month: 5, osatTop2: 0.80, responses: 100 },
      { loc: '5183', year: 2026, month: 5, osatTop2: 0.90, responses: 50 },
      { loc: '3708', year: 2026, month: 4, osatTop2: 0.50, responses: 100 }, // different month, excluded
    ];
    // (0.80*100 + 0.90*50) / 150 = 0.8333...
    expect(districtSmgAverage(smgRows, 'osatTop2', 2026, 5)).toBeCloseTo(0.8333, 3);
  });

  it('returns null when nothing matches that year/month', () => {
    expect(districtSmgAverage([], 'osatTop2', 2026, 5)).toBe(null);
  });
});

describe('mostRecentVisit', () => {
  const visits = [
    { loc: '3708', reportType: 'CFV', score: 90, pass: true, dateISO: '2026-03-10' },
    { loc: '3708', reportType: 'CFV', score: 60, pass: false, dateISO: '2026-05-20' },
    { loc: '3708', reportType: 'EcoSure', score: 95, pass: true, dateISO: '2026-05-01' },
    { loc: '5183', reportType: 'CFV', score: 99, pass: true, dateISO: '2026-05-25' },
  ];
  it('picks the latest matching visit for the store/type, at or before asOfDate', () => {
    const v = mostRecentVisit(visits, '3708', 'CFV', '2026-05-31');
    expect(v.dateISO).toBe('2026-05-20');
    expect(v.pass).toBe(false);
  });

  it('respects the asOfDate cutoff -- never returns a visit from the future', () => {
    const v = mostRecentVisit(visits, '3708', 'CFV', '2026-04-01');
    expect(v.dateISO).toBe('2026-03-10');
  });

  it('returns null when no visit of that type exists for that store', () => {
    expect(mostRecentVisit(visits, '9999', 'CFV', '2026-05-31')).toBe(null);
  });
});

describe('computeMonthlyRecap', () => {
  const ds = {
    ctrlRows: [
      { loc: '3708', dt: '2026-05-05', laborPct: 0.18, promoPct: 0.02, cashOSAmt: -10 },
      { loc: '3708', dt: '2026-05-06', laborPct: 0.19, promoPct: 0.03, cashOSAmt: -5 },
    ],
    fobRows: [
      { loc: '3708', month: '2026-05', fobPct: 0.20 },
    ],
  };
  const smgRows = [
    { loc: '3708', year: 2026, month: 5, osatTop2: 0.92, osatB2B: 0.05, responses: 100 },
    { loc: '5183', year: 2026, month: 5, osatTop2: 0.85, osatB2B: 0.03, responses: 100 },
  ];
  const gradedVisits = [
    { loc: '3708', reportType: 'CFV', score: 90, pass: true, dateISO: '2026-05-15' },
    { loc: '3708', reportType: 'EcoSure', score: 95, pass: true, dateISO: '2026-05-10' },
  ];

  it('computes a full recap with auto, visit, and manual lines, and the earned/score roll-up', () => {
    const out = computeMonthlyRecap({
      ds, loc: '3708', year: 2026, month: 5, smgRows, gradedVisits,
      manualInputs: { pac: 10, clean_walk: true, food_safety_walk: true, weekly_gm_sheet: 4, crew_accounts: 0, contacts_800: 0, digital: 3, second_side: 0.95 },
    });
    const byId = Object.fromEntries(out.lines.map(l => [l.id, l]));
    expect(byId.pac.points).toBe(10);
    expect(byId.crew_accounts.points).toBe(7);
    expect(byId.weekly_gm_sheet.points).toBe(12);
    expect(byId.op_excellence.points).toBe(5); // real CFV pass, no override needed
    expect(byId.ecosure.points).toBe(5); // real EcoSure pass
    expect(byId.voice.points).toBe(10); // 0.92 > district avg (weighted below 0.92)
    expect(byId.second_side.points).toBe(2); // 0.95 >= 0.90 KVS Healthy Usage goal
    expect(out.earnedPoints).toBeGreaterThan(0);
    expect(out.scorePct).toBeGreaterThan(0);
    expect(out.scorePct).toBeLessThanOrEqual(1);
    expect(out.ratePct).toBe(rateForScoreOf(out.scorePct));
  });

  it('an admin override on an auto/visit item always wins over the computed value', () => {
    const out = computeMonthlyRecap({
      ds, loc: '3708', year: 2026, month: 5, smgRows, gradedVisits,
      manualInputs: { op_excellence: false }, // overrides the real CFV pass=true on file
    });
    const opEx = out.lines.find(l => l.id === 'op_excellence');
    expect(opEx.isOverride).toBe(true);
    expect(opEx.result).toBe(false);
    expect(opEx.points).toBe(0);
  });

  it('a 100% no-manual-entries recap leaves manual/visit-with-no-visit items unresolved (points null), counted via unresolvedCount', () => {
    const out = computeMonthlyRecap({ ds: {}, loc: '9999', year: 2026, month: 5, smgRows: [], gradedVisits: [], manualInputs: {} });
    expect(out.unresolvedCount).toBeGreaterThan(0);
    // An unresolved line contributes 0, not a crash, to earnedPoints.
    expect(Number.isFinite(out.earnedPoints)).toBe(true);
  });
});

describe('RECAP_PERIODS / recapPeriodByKey', () => {
  it('covers Q1-Q4, H1, H2, and Full Year, with Q1+Q2=H1 and Q3+Q4=H2', () => {
    const byKey = Object.fromEntries(RECAP_PERIODS.map(p => [p.key, p]));
    expect(byKey.h1.months).toEqual([...byKey.q1.months, ...byKey.q2.months]);
    expect(byKey.h2.months).toEqual([...byKey.q3.months, ...byKey.q4.months]);
    expect(byKey.year.months).toEqual([...byKey.h1.months, ...byKey.h2.months]);
    expect(byKey.year.months).toHaveLength(12);
  });
  it('recapPeriodByKey falls back to Full Year for an unknown key, never throws', () => {
    expect(recapPeriodByKey('bogus').key).toBe('year');
  });
});

describe('rollupStorePeriod (correct-math: sum earned/possible across months, never average percentages)', () => {
  const monthRecaps = {
    1: { earnedPoints: 90, unresolvedCount: 0 },  // 90%
    2: { earnedPoints: 50, unresolvedCount: 1 },  // 50%
    3: { earnedPoints: 70, unresolvedCount: 0 },  // 70%
  };
  it('sums earned/possible over the months, not the average of each month\'s own percentage', () => {
    const out = rollupStorePeriod(monthRecaps, [1, 2, 3]);
    // (90+50+70) / 300 = 0.70 -- identical here to a naive average of [.9,.5,.7], which is
    // itself 0.70, so this case alone can't distinguish the two methods; the distinguishing
    // case is the unequal-weight one below.
    expect(out.scorePct).toBeCloseTo(0.70, 5);
    expect(out.earnedPoints).toBe(210);
    expect(out.possiblePoints).toBe(300);
    expect(out.monthsIncluded).toBe(3);
    expect(out.unresolvedCount).toBe(1);
    expect(out.ratePct).toBe(0.04);
  });

  it('a month missing from monthRecapsByMonth is excluded from the denominator, not treated as 0', () => {
    const partial = { 1: { earnedPoints: 90, unresolvedCount: 0 } }; // months 2,3 never computed
    const out = rollupStorePeriod(partial, [1, 2, 3]);
    expect(out.monthsIncluded).toBe(1);
    expect(out.possiblePoints).toBe(100);
    expect(out.scorePct).toBeCloseTo(0.90, 5); // NOT 90/300 -- an absent month isn't a 0
  });

  it('excludes months after asOfYear/asOfMonth -- a future month is never counted as an earned-0 month', () => {
    const full = { 1: { earnedPoints: 90, unresolvedCount: 0 }, 2: { earnedPoints: 50, unresolvedCount: 0 }, 3: { earnedPoints: 70, unresolvedCount: 0 } };
    const out = rollupStorePeriod(full, [1, 2, 3], { year: 2026, asOfYear: 2026, asOfMonth: 2 });
    expect(out.monthsEligible).toBe(2);
    expect(out.monthsIncluded).toBe(2);
    expect(out.scorePct).toBeCloseTo((90 + 50) / 200, 5);
  });

  it('a future year is excluded entirely; a past year is always eligible', () => {
    const data = { 1: { earnedPoints: 80, unresolvedCount: 0 } };
    expect(rollupStorePeriod(data, [1], { year: 2027, asOfYear: 2026, asOfMonth: 6 }).monthsEligible).toBe(0);
    expect(rollupStorePeriod(data, [1], { year: 2025, asOfYear: 2026, asOfMonth: 6 }).monthsEligible).toBe(1);
  });

  it('no months included at all returns a null scorePct/ratePct, never NaN or 0 by default', () => {
    const out = rollupStorePeriod({}, [1, 2, 3]);
    expect(out.scorePct).toBe(null);
    expect(out.ratePct).toBe(null);
    expect(out.monthsIncluded).toBe(0);
  });
});

describe('rollupGroupPeriod (correct-math: sums each store\'s own earned/possible, never averages store percentages)', () => {
  it('a store with more included months contributes proportionally more, not an equal 1/N vote', () => {
    // Store A: 1 month at 100%. Store B: 2 months at 0%. A naive average-of-percentages would
    // give (100%+0%)/2 = 50%; the correct sum-of-points gives 100/300 = 33.3%.
    const storeA = { earnedPoints: 100, possiblePoints: 100, monthsIncluded: 1, unresolvedCount: 0 };
    const storeB = { earnedPoints: 0, possiblePoints: 200, monthsIncluded: 2, unresolvedCount: 0 };
    const out = rollupGroupPeriod([storeA, storeB]);
    expect(out.scorePct).toBeCloseTo(100 / 300, 5);
    expect(out.scorePct).not.toBeCloseTo(0.5, 2);
    expect(out.storesIncluded).toBe(2);
  });

  it('a store with zero months included (no data at all) is excluded from storesIncluded but kept in storesTotal', () => {
    const storeA = { earnedPoints: 90, possiblePoints: 100, monthsIncluded: 1, unresolvedCount: 0 };
    const storeNoData = { earnedPoints: 0, possiblePoints: 0, monthsIncluded: 0, unresolvedCount: 0 };
    const out = rollupGroupPeriod([storeA, storeNoData]);
    expect(out.storesIncluded).toBe(1);
    expect(out.storesTotal).toBe(2);
    expect(out.scorePct).toBeCloseTo(0.90, 5);
  });

  it('an empty group returns a null scorePct, never a divide-by-zero NaN', () => {
    const out = rollupGroupPeriod([]);
    expect(out.scorePct).toBe(null);
    expect(Number.isNaN(out.scorePct)).toBe(false);
  });
});

function rateForScoreOf(scorePct) {
  if (scorePct >= 0.80) return 0.05;
  if (scorePct >= 0.70) return 0.04;
  if (scorePct >= 0.60) return 0.03;
  return 0;
}

// ── Settle snapshot (owner ask, 2026-12-12) ─────────────────────────────────────────────────────
describe('buildRecapSnapshot / recapFromSnapshot', () => {
  it('round-trips a real computeMonthlyRecap() result -- same earnedPoints/scorePct/ratePct/unresolvedCount, every line\'s result/target/points preserved', () => {
    const manualInputs = { pac: 10, clean_walk: true, food_safety_walk: true, weekly_gm_sheet: 4, contacts_800: 0, crew_accounts: 0, digital: 3, second_side: 0.65 };
    const live = computeMonthlyRecap({ ds: {}, loc: '3708', year: 2026, month: 11, manualInputs });
    const snapshot = buildRecapSnapshot(live);
    expect(snapshot.length).toBe(RECAP_LINE_ITEMS.length);
    const restored = recapFromSnapshot(snapshot, { year: 2026, month: 11, loc: '3708' });
    expect(restored.earnedPoints).toBe(live.earnedPoints);
    expect(restored.scorePct).toBeCloseTo(live.scorePct, 10);
    expect(restored.ratePct).toBe(live.ratePct);
    expect(restored.unresolvedCount).toBe(live.unresolvedCount);
    expect(restored.year).toBe(2026); expect(restored.month).toBe(11); expect(restored.loc).toBe('3708');
    for (const liveLine of live.lines) {
      const restoredLine = restored.lines.find(l => l.id === liveLine.id);
      expect(restoredLine.result).toBe(liveLine.result);
      expect(restoredLine.target).toBe(liveLine.target);
      expect(restoredLine.points).toBe(liveLine.points);
      // Static metadata (label/fmt/maxPoints) comes back from RECAP_LINE_ITEMS, not the snapshot
      // itself -- a snapshot only ever carries the 4 fields that can actually change per compute.
      expect(restoredLine.label).toBe(liveLine.label);
      expect(typeof restoredLine.fmt).toBe('function');
    }
  });

  it('a line missing from the snapshot (should never happen, but never crashes) renders unresolved, not a thrown error', () => {
    const partial = [{ id: 'labor', result: 0.22, target: 0.23, points: 10 }];
    const restored = recapFromSnapshot(partial);
    const laborLine = restored.lines.find(l => l.id === 'labor');
    const oepeLine = restored.lines.find(l => l.id === 'oepe');
    expect(laborLine.points).toBe(10);
    expect(oepeLine.result).toBe(null);
    expect(oepeLine.points).toBe(null);
    expect(restored.unresolvedCount).toBe(RECAP_LINE_ITEMS.length - 1);
  });

  it('buildRecapSnapshot on an empty/null recap returns an empty array, never throws', () => {
    expect(buildRecapSnapshot(null)).toEqual([]);
    expect(buildRecapSnapshot({ lines: [] })).toEqual([]);
  });
});
