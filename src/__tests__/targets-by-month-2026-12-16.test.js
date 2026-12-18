// @ts-nocheck
// Card req-1797474900006 -- monthly targets apply only to their own month; yearly by year.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyLoadedMonthlyTargets, applyLoadedYearlyTargets, mergeTargetsForDate, targetBasisLabel,
  targetsDateNow,
} from '../engine/targets-by-date.js';
import { mergedTargetsForLoc, mergedTargetsForLocMonth } from '../engine/review-engine.js';

const APP = readFileSync('src/app/App.js', 'utf8');

// keys 2026-1..2026-12 plus 2027-1, each month's TPPH = month number so the pick is visible.
function allMonthly() {
  const all = {};
  for (let m = 1; m <= 12; m++) all[`2026-${m}`] = { 3708: { tTpph: m, tLabor: 0.2 + m / 1000, tCrewLabor: 0.21 } };
  all['2027-1'] = { 3708: { tTpph: 5.6, tLabor: 0.25, tCrewLabor: 0.2225 } };
  return all;
}
const allY = { 2026: { 3708: { tTpph: 5.4, tLabor: 0.22, tFOBTarget: 0.04, tBonusLabor: 0.21 } } };
const baseDs = () => ({ monthlyTargets: {}, targets: {}, allMonthlyTargets: {}, allYearlyTargets: {} });

describe('STEP 0: the old selection was a text sort (reproduction)', () => {
  it('old expression over keys 2026-1..2026-12 + 2027-1 picks 2027-1; without 2027-1 it picks 2026-9, never 2026-12', () => {
    const all = allMonthly();
    expect(Object.keys(all).sort().reverse()[0]).toBe('2027-1');
    delete all['2027-1'];
    expect(Object.keys(all).sort().reverse()[0]).toBe('2026-9');
  });
});

describe('real loader path (the reducers App.js calls)', () => {
  it('App.js uses the date-keyed reducers and no newest-key selection remains', () => {
    expect(APP).toMatch(/applyLoadedMonthlyTargets\(prev, all, _ymd\)/);
    expect(APP).toMatch(/applyLoadedYearlyTargets\(prev, allY, _ymd\)/);
    expect(APP).toMatch(/officialTargetsForLoc\(dsDeferred,loc,_tgtYmd/);
    expect(APP).not.toMatch(/periods\.sort\(\)/);
    expect(APP).not.toMatch(/latestKey|latestYear/);
  });

  it('on a December date, ds.monthlyTargets is December 2026 even with January 2027 uploaded', () => {
    const out = applyLoadedMonthlyTargets({ ...baseDs() }, allMonthly(), '2026-12-16');
    expect(out.monthlyTargets[3708].tTpph).toBe(12);
    expect(out.monthlyTargetsSelection.source).toBe('monthly');
  });

  it('Jan 1 at 4am: before 4am Dec 31 still grades December, after it January', () => {
    expect(targetsDateNow(new Date(2027, 0, 1, 3, 59))).toBe('2026-12-31');
    expect(targetsDateNow(new Date(2027, 0, 1, 4, 0))).toBe('2027-01-01');
    const jan = applyLoadedMonthlyTargets(baseDs(), allMonthly(), targetsDateNow(new Date(2027, 0, 1, 4, 0)));
    expect(jan.monthlyTargets[3708].tTpph).toBe(5.6);
  });

  it('a month with no upload yields no monthly tier and is labeled yearly-fallback', () => {
    const all = allMonthly(); delete all['2026-12'];
    const out = applyLoadedMonthlyTargets(baseDs(), all, '2026-12-16');
    expect(out.monthlyTargets).toEqual({});
    expect(out.monthlyTargetsSelection.source).toBe('yearly-fallback');
    const m = mergeTargetsForDate({ ...out, allYearlyTargets: allY, targets: allY[2026] }, 3708, '2026-12-16');
    expect(m.tTpph).toBe(5.4);
    expect(m._targetBasis.monthly).toBe('yearly-fallback');
    expect(targetBasisLabel(m._targetBasis)).toMatch(/No December 2026 monthly upload, using 2026 yearly/);
  });

  it('stale other-month device-cache snapshot does not ride along', () => {
    const prev = { ...baseDs(), monthlyTargets: { 3708: { tTpph: 9, _year: 2026, _month: 9 } } };
    const out = applyLoadedMonthlyTargets(prev, allMonthly(), '2026-12-16');
    expect(out.monthlyTargets[3708].tTpph).toBe(12);
    const all = allMonthly(); delete all['2026-12'];
    expect(applyLoadedMonthlyTargets(prev, all, '2026-12-16').monthlyTargets).toEqual({});
  });

  it('yearly: year of the graded date, not the newest year', () => {
    const y = { 2026: { 3708: { tTpph: 5.4 } }, 2027: { 3708: { tTpph: 9.9 } } };
    expect(applyLoadedYearlyTargets(baseDs(), y, '2026-12-16').targets[3708].tTpph).toBe(5.4);
    expect(applyLoadedYearlyTargets(baseDs(), y, '2027-01-02').targets[3708].tTpph).toBe(9.9);
    // a year with no upload takes nothing from another year
    expect(applyLoadedYearlyTargets(baseDs(), y, '2028-02-01').targets).toEqual({});
  });
});

describe('merge layer: separate names, nothing overwritten', () => {
  const loaded = () => {
    let ds = applyLoadedMonthlyTargets(baseDs(), allMonthly(), '2027-01-05');
    ds = applyLoadedYearlyTargets(ds, allY, '2027-01-05'); // no 2027 yearly -> empty
    return { ...ds, allYearlyTargets: allY };
  };
  it('Dec grading with Jan loaded: yearly values intact next to December monthly', () => {
    let ds = applyLoadedMonthlyTargets(baseDs(), allMonthly(), '2026-12-16');
    ds = applyLoadedYearlyTargets(ds, allY, '2026-12-16');
    const t = mergeTargetsForDate(ds, 3708, '2026-12-16');
    expect(t.yearlyTpph).toBe(5.4);
    expect(t.monthlyTpph).toBe(12);
    expect(t.yearlyLabor).toBe(0.22);
    expect(t.monthlyCombinedLabor).toBeCloseTo(0.212);
    expect(t.monthlyCrewLabor).toBe(0.21);
    expect(t.yearlyBonusLabor).toBe(0.21);
    expect(t.tTpph).toBe(12); // legacy flat field = monthly over yearly
  });
  it('loading January changes none of the yearly or bonus values', () => {
    const dec = (() => { let d = applyLoadedMonthlyTargets(baseDs(), allMonthly(), '2026-12-16'); return applyLoadedYearlyTargets(d, allY, '2026-12-16'); })();
    const noJan = (() => { const a = allMonthly(); delete a['2027-1']; let d = applyLoadedMonthlyTargets(baseDs(), a, '2026-12-16'); return applyLoadedYearlyTargets(d, allY, '2026-12-16'); })();
    const a = mergeTargetsForDate(dec, 3708, '2026-12-16'), b = mergeTargetsForDate(noJan, 3708, '2026-12-16');
    for (const k of ['yearlyTpph', 'yearlyLabor', 'yearlyFOBTarget', 'yearlyBonusLabor']) expect(a[k]).toBe(b[k]);
    expect(a).toEqual(b);
  });
  it('January dates take January monthly and still show the yearly beside it', () => {
    const t = mergeTargetsForDate({ ...loaded(), targetsYear: 2026 }, 3708, '2026-12-31');
    expect(t.monthlyTpph).toBe(12);
    const ds2 = { ...baseDs(), allMonthlyTargets: allMonthly(), allYearlyTargets: { ...allY, 2027: { 3708: { tTpph: 5.4, tLabor: 0.22 } } } };
    const j = mergeTargetsForDate(ds2, 3708, '2027-01-01');
    expect(j.monthlyTpph).toBe(5.6);
    expect(j.yearlyTpph).toBe(5.4);
    expect(j.monthlyCrewLabor).toBe(0.2225);
  });
  it('a monthly upload cannot write yearly* fields (monthly tBonusLabor stays monthlyBonusLabor)', () => {
    const ds = { ...baseDs(), allYearlyTargets: allY, targets: allY[2026], allMonthlyTargets: { '2026-12': { 3708: { tBonusLabor: 0.99, tTpph: 7 } } } };
    const t = mergeTargetsForDate(ds, 3708, '2026-12-16');
    expect(t.yearlyBonusLabor).toBe(0.21);
    expect(t.monthlyBonusLabor).toBe(0.99);
    expect(t.yearlyTpph).toBe(5.4);
  });
});

describe('screens that read merged targets go through the date-keyed path', () => {
  it('mergedTargetsForLocMonth (reviews/smart targets/perf reviews) picks the month asked for', () => {
    const d = { ...baseDs(), allMonthlyTargets: allMonthly(), allYearlyTargets: allY };
    expect(mergedTargetsForLocMonth(d, 3708, 2026, 9).tTpph).toBe(9);
    expect(mergedTargetsForLocMonth(d, 3708, 2026, 12).tTpph).toBe(12);
    expect(mergedTargetsForLocMonth(d, 3708, 2026, 12).yearlyTpph).toBe(5.4);
  });
  it('mergedTargetsForLoc (targets editor etc.) follows the current business day, not the newest key', () => {
    const d = { ...baseDs(), allMonthlyTargets: allMonthly(), allYearlyTargets: allY };
    const now = targetsDateNow();
    const [y, m] = now.split('-').map(Number);
    const want = d.allMonthlyTargets[`${y}-${m}`]?.[3708]?.tTpph;
    expect(mergedTargetsForLoc(d, 3708).tTpph).toBe(want ?? 5.4);
  });
  it('no screen file picks a newest month/year by sorting keys', () => {
    const bad = /(Object\.keys\([^)]*(MonthlyTargets|YearlyTargets|monthlyTargets|yearlyTargets|\ball\b|\ballY\b)[^)]*\)|periods|years)\s*\.sort\([^)]*\)\s*\.reverse\(\)\s*\[0\]|latestKey|latestYear/;
    const walk = (dir, out = []) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (f === 'changelog') continue; statSync(p).isDirectory() ? walk(p, out) : /\.js$/.test(f) && out.push(p); } return out; };
    const hits = walk('src').filter(p => !p.includes('__tests__') && bad.test(readFileSync(p, 'utf8')));
    expect(hits).toEqual([]);
  });
});
