// @ts-nocheck
// Card req-1797480000001. Synthetic numbers only (no owner workbook values).
import { describe, it, expect } from 'vitest';
import { businessUnitOsat, effectiveOsatTarget, osatTargetNote, OSAT_BONUS_BAR } from '../engine/osat-bonus-target.js';
import { autoPopulateKPIs, computeSegmentScores } from '../engine/review-engine.js';
import { aggregateSmgFullscale } from '../../supabase/functions/sage-chat/smg-agg.js';

// 4 stores; the roster is passed explicitly so the test does not depend on the live store list.
const rows = (year, month, spec) => spec.map(([loc, osat5, n]) => ({ loc, year, month, osat5, n }));
const JAN = rows(2027, 1, [['9001', 0.90, 100], ['9002', 0.70, 300], ['9003', 0.80, 100], ['9004', 0.95, 100]]);
// weighted: (90+210+80+95)/600 = 0.79166..., a plain mean of the four would be 0.8375
describe('business-unit OSAT', () => {
  it('is response-weighted, never an average of store averages', () => {
    const bu = businessUnitOsat(JAN, 2027, 1, { rosterCount: 4 });
    expect(bu.available).toBe(true);
    expect(bu.value).toBeCloseTo(475 / 600, 10);
    expect(bu.value).not.toBeCloseTo((0.90 + 0.70 + 0.80 + 0.95) / 4, 3);
  });
  it('matches the weighting query_smg uses (same function, osat_5 key)', () => {
    const snake = JAN.map(r => ({ loc: r.loc, osat_5: r.osat5, n: r.n }));
    const { district } = aggregateSmgFullscale(snake);
    expect(businessUnitOsat(JAN, 2027, 1, { rosterCount: 4 }).value).toBeCloseTo(district.osat_5, 12);
  });
  it('only the requested month counts, and a store is counted once', () => {
    const mixed = [...JAN, ...rows(2027, 2, [['9001', 0.50, 50]]), { loc: '0009001', year: 2027, month: 1, osat5: 0.10, n: 999 }];
    expect(businessUnitOsat(mixed, 2027, 1, { rosterCount: 4 }).stores).toBe(4);
    expect(businessUnitOsat(mixed, 2027, 1, { rosterCount: 4 }).value).toBeCloseTo(475 / 600, 10);
  });
  it('falls back to a plain mean only when NO row carries n', () => {
    const noN = rows(2027, 1, [['9001', 0.9, null], ['9002', 0.7, null]]);
    expect(businessUnitOsat(noN, 2027, 1, { rosterCount: 2 }).value).toBeCloseTo(0.8, 10);
  });
  it('is unavailable when no rows exist or the user only sees a few stores', () => {
    expect(businessUnitOsat(JAN, 2027, 3, { rosterCount: 4 })).toMatchObject({ available: false, reason: 'no-survey-data', value: null });
    const one = rows(2027, 1, [['9001', 0.99, 80]]);
    expect(businessUnitOsat(one, 2027, 1, { rosterCount: 27 })).toMatchObject({ available: false, reason: 'partial-scope', value: null });
  });
});

describe('effective OSAT target = max(82% bar, BU average)', () => {
  const eff = (smgRows, extra = {}) => effectiveOsatTarget({ year: 2027, month: 1, yearlyBar: 0.82, smgRows, rosterCount: 4, ...extra });
  it('BU average above the bar wins', () => {
    const hi = rows(2027, 1, [['9001', 0.90, 100], ['9002', 0.80, 100], ['9003', 0.88, 100], ['9004', 0.86, 100]]); // 0.86
    const r = eff(hi);
    expect(r.value).toBeCloseTo(0.86, 10);
    expect(r.basis.higher).toBe('bu');
    expect(osatTargetNote(r.basis)).toBe('82% or BU avg 86%, whichever is higher');
  });
  it('the bar wins when the BU average is below it', () => {
    const r = eff(JAN); // 0.7917
    expect(r.value).toBe(0.82);
    expect(r.basis.higher).toBe('bar');
    expect(osatTargetNote(r.basis)).toBe('82% or BU avg 79.2%, whichever is higher');
  });
  it('a BU average exactly at the bar keeps the bar', () => {
    const eq = rows(2027, 1, [['9001', 0.82, 10], ['9002', 0.82, 10], ['9003', 0.82, 10], ['9004', 0.82, 10]]);
    expect(eff(eq).value).toBe(0.82);
  });
  it('no BU data: 82% and it says so', () => {
    const r = eff([]);
    expect(r.value).toBe(0.82);
    expect(r.basis.buAvailable).toBe(false);
    expect(osatTargetNote(r.basis)).toBe('82% bar only: BU avg not available for this month');
  });
  it('partial scope: 82% and says how many stores were visible', () => {
    const r = effectiveOsatTarget({ year: 2027, month: 1, yearlyBar: 0.82, smgRows: rows(2027, 1, [['9001', 0.99, 80]]), rosterCount: 27 });
    expect(r.value).toBe(0.82);
    expect(osatTargetNote(r.basis)).toBe('82% bar only: BU avg needs all stores (1 of 27 visible)');
  });
  it('a missing yearly value uses the standing 82% bar', () => {
    expect(effectiveOsatTarget({ year: 2027, month: 1, yearlyBar: null, smgRows: [], rosterCount: 4 }).value).toBe(OSAT_BONUS_BAR);
  });
  it('2026 and earlier keep the plain yearly value untouched', () => {
    const r = effectiveOsatTarget({ year: 2026, month: 1, yearlyBar: 0.85, smgRows: JAN.map(x => ({ ...x, year: 2026 })), rosterCount: 4 });
    expect(r.value).toBe(0.85);
    expect(r.basis.rule).toBe('plain');
    expect(osatTargetNote(r.basis)).toBe(null);
  });
});

// Through the real consumer: the performance review's auto-fill and segment scoring.
const LOCS = ['9001', '9002', '9003', '9004'];
function ds(smg, over = {}) {
  return { loaded: true, laborRows: [], fobRows: [], ebosRows: [], smgFullscale: smg, qsrFobRows: [], targetOverrides: null,
    allYearlyTargets: { 2027: Object.fromEntries(LOCS.map(l => [l, { tOsat: 0.82 }])) },
    allMonthlyTargets: {}, targets: {}, ...over };
}
function review(loc = '9001') {
  const months = {}; for (let m = 1; m <= 12; m++) months[m] = {};
  return { loc, year: 2027, kpis: { months } };
}
// Roster default is the live active-store count (27), so give the synthetic data enough stores to be a business unit.
const many = (osat, n = 100) => { const out = []; for (let i = 1; i <= 27; i++) out.push({ loc: String(9000 + i), year: 2027, month: 1, osat5: osat, n }); return out; };

describe('performance review auto-fill (the consumer)', () => {
  it('fills the Jan target with the BU average when it beats 82%, and records the basis', () => {
    const smg = many(0.86).map(r => r.loc === '9009' ? { ...r, osat5: 0.86 } : r);
    const out = autoPopulateKPIs(review('9009'), ds(smg, { allYearlyTargets: { 2027: { '9009': { tOsat: 0.82 } } } }));
    const mo = out.kpis.months[1];
    expect(mo.osatTgt).toBeCloseTo(0.86, 10);
    expect(mo.osatTgtBasis.higher).toBe('bu');
    expect(mo.osat).toBeCloseTo(0.86, 10);
  });
  it('fills 82% when the BU average is lower, and when there is no survey month at all (Feb)', () => {
    const out = autoPopulateKPIs(review('9009'), ds(many(0.75), { allYearlyTargets: { 2027: { '9009': { tOsat: 0.82 } } } }));
    expect(out.kpis.months[1].osatTgt).toBe(0.82);
    expect(out.kpis.months[1].osatTgtBasis.higher).toBe('bar');
    expect(out.kpis.months[2].osatTgt).toBe(0.82);
    expect(out.kpis.months[2].osatTgtBasis.buAvailable).toBe(false);
  });
  it('a store seeing only its own row falls back to 82% rather than grading itself against itself', () => {
    const out = autoPopulateKPIs(review('9009'), ds([{ loc: '9009', year: 2027, month: 1, osat5: 0.99, n: 50 }], { allYearlyTargets: { 2027: { '9009': { tOsat: 0.82 } } } }));
    expect(out.kpis.months[1].osatTgt).toBe(0.82);
    expect(out.kpis.months[1].osatTgtBasis.fallbackReason).toBe('partial-scope');
  });
  it('re-running after new survey data refreshes an auto-filled target but never a typed one', () => {
    const base = ds(many(0.75), { allYearlyTargets: { 2027: { '9009': { tOsat: 0.82 } } } });
    const first = autoPopulateKPIs(review('9009'), base);
    expect(first.kpis.months[1].osatTgt).toBe(0.82);
    const second = autoPopulateKPIs(first, { ...base, smgFullscale: many(0.90) });
    expect(second.kpis.months[1].osatTgt).toBeCloseTo(0.90, 10);
    const typed = JSON.parse(JSON.stringify(first));
    typed.kpis.months[1].osatTgt = 0.95;
    const third = autoPopulateKPIs(typed, { ...base, smgFullscale: many(0.90) });
    expect(third.kpis.months[1].osatTgt).toBe(0.95);
  });
  it('a 2026 review is unchanged: plain yearly value, no basis', () => {
    const r = review('9009'); r.year = 2026;
    const d = ds(many(0.99).map(x => ({ ...x, year: 2026 })), { allYearlyTargets: { 2026: { '9009': { tOsat: 0.85 } } } });
    const out = autoPopulateKPIs(r, d);
    expect(out.kpis.months[1].osatTgt).toBe(0.85);
    expect(out.kpis.months[1].osatTgtBasis).toBeUndefined();
  });
});
