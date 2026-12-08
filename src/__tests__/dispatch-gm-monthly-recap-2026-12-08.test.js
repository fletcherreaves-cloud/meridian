// @ts-nocheck
// GM Monthly Recap (owner ask, 2026-12-08: digitizing the real paper "2026 Monthly Recaps" GM
// bonus/scoring form). Pure-logic tests only -- src/engine/gm-monthly-recap.js has no I/O.
import { describe, it, expect } from 'vitest';
import {
  RECAP_LINE_ITEMS, RECAP_TOTAL_POINTS, rateForScore, autoTargetFor, districtSmgAverage,
  mostRecentVisit, computeMonthlyRecap,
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
      manualInputs: { pac: 10, clean_walk: true, food_safety_walk: true, weekly_gm_sheet: 4, crew_accounts: 0, contacts_800: 0, digital: 3, second_side: 0.65 },
    });
    const byId = Object.fromEntries(out.lines.map(l => [l.id, l]));
    expect(byId.pac.points).toBe(10);
    expect(byId.crew_accounts.points).toBe(7);
    expect(byId.weekly_gm_sheet.points).toBe(12);
    expect(byId.op_excellence.points).toBe(5); // real CFV pass, no override needed
    expect(byId.ecosure.points).toBe(5); // real EcoSure pass
    expect(byId.voice.points).toBe(10); // 0.92 > district avg (weighted below 0.92)
    expect(byId.second_side.points).toBe(2); // 0.65 >= 0.60 goal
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

function rateForScoreOf(scorePct) {
  if (scorePct >= 0.80) return 0.05;
  if (scorePct >= 0.70) return 0.04;
  if (scorePct >= 0.60) return 0.03;
  return 0;
}
