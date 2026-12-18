// @ts-nocheck
// Card req-1797474900003 phase 2. Synthetic sheet values only (no owner workbook numbers); the built-in
// DEFAULT_TARGETS are the app's own constants. "Before" is the old code path copied verbatim into this file, so
// the same fixtures run through old and new and every difference is asserted and explained.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { DEFAULT_TARGETS } from '../constants.js';
import { tolMergedTarget, tolStatusesForStore } from '../engine/tolerance-status.js';
import { officialTargetsForLoc } from '../engine/official-targets.js';
import { mergedTargetsForLoc } from '../engine/review-engine.js';
import { applyLoadedMonthlyTargets, applyLoadedYearlyTargets } from '../engine/targets-by-date.js';
import { indexTargetOverrides } from '../engine/target-overrides.js';

const A = '3708', B = '5183'; // B never gets a sheet row
// OLD paths, verbatim from before this change.
const oldTol = (ds, loc, settings) => ({ ...(DEFAULT_TARGETS[loc] || {}), ...((ds && ds.targets && ds.targets[loc]) || {}), ...((ds && ds.monthlyTargets && ds.monthlyTargets[loc]) || {}), ...((settings && settings.targets && settings.targets[loc]) || {}) });
const oldHome = (settings, loc) => (settings.targets && settings.targets[loc]) || DEFAULT_TARGETS[loc] || {};

const allY = {
  2026: { [A]: { tOepe: 131, tTpph: 6.1, tPark: 0.09, tKvst: 47 } },
  2027: { [A]: { tOepe: 128, tOepeDay: 152, tTpph: 6.4, tPark: 0.08, tParkDay: 0.07, tKvst: 46, tKvstDay: 45, tBonusLabor: 0.19 } },
};
const allM = {
  '2026-12': { [A]: { tCrewLabor: 0.231, tTpph: 6.2, tFOBTarget: 0.041 } },
  '2027-1': { [A]: { tCrewLabor: 0.241, tTpph: 6.5, tFOBTarget: 0.042 } },
};
// ds as the app holds it, loaded on `asof` (what applyLoaded* do at startup).
const dsAsOf = (asof, extra = {}) => ({
  ...applyLoadedMonthlyTargets({ monthlyTargets: {} }, allM, asof),
  ...applyLoadedYearlyTargets({ targets: {} }, allY, asof),
  allMonthlyTargets: allM, allYearlyTargets: allY, ...extra,
});
const clock = (iso) => vi.setSystemTime(new Date(iso + 'T15:00:00')); // 3pm local = same business day
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });

const legacyKeys = (o) => Object.keys(o).filter(k => !/^(yearly|monthly)[A-Z]/.test(k) && !['tOepe3Peaks', '_targetBasis', '_overrides'].includes(k));
const diffKeys = (a, b) => legacyKeys(a).concat(legacyKeys(b)).filter((k, i, arr) => arr.indexOf(k) === i).filter(k => a[k] !== b[k]);

describe('tolMergedTarget (Store Dash, Store Analytics, coaching, pull triggers): old vs new', () => {
  it('Dec 2026, state loaded today: every field identical to the old chain', () => {
    clock('2026-12-17');
    const ds = dsAsOf('2026-12-17');
    for (const loc of [A, B]) {
      expect(diffKeys(oldTol(ds, loc), tolMergedTarget(ds, loc))).toEqual([]);
    }
    expect(tolMergedTarget(ds, A).tTpph).toBe(6.2);   // monthly beats yearly, as before
    expect(tolMergedTarget(ds, B).tTpph).toBe(DEFAULT_TARGETS[B].tTpph); // no sheet row: built-in, as before
  });
  it('a caller-supplied settings.targets still sits on top, as before', () => {
    clock('2026-12-17');
    const ds = dsAsOf('2026-12-17');
    const settings = { targets: { [A]: { tTpph: 9.9 } } };
    expect(tolMergedTarget(ds, A, settings).tTpph).toBe(9.9);
    expect(diffKeys(oldTol(ds, A, settings), tolMergedTarget(ds, A, settings))).toEqual([]);
  });
  it('OLD WRONG 1: the app stayed open across New Year; the old chain keeps grading December/2026, the new one reads January/2027', () => {
    clock('2027-01-02');
    const ds = dsAsOf('2026-12-31');            // loaded before midnight, never reloaded
    const o = oldTol(ds, A), n = tolMergedTarget(ds, A);
    expect(o.tTpph).toBe(6.2);                  // December's monthly value
    expect(n.tTpph).toBe(6.5);                  // January's
    expect(o.tPark).toBe(0.09);                 // 2026 yearly
    expect(n.tPark).toBe(0.07);                 // 2027 yearly (total-day, see next test)
  });
  it('OLD WRONG 2: from 2027-01-01 the flat OEPE target is the total-day target, not the 3-peak one', () => {
    clock('2027-01-02');
    const ds = dsAsOf('2027-01-02');
    expect(oldTol(ds, A).tOepe).toBe(128);      // 3-peak target graded against a whole-day actual
    const n = tolMergedTarget(ds, A);
    expect(n.tOepe).toBe(152);
    expect(n.tOepe3Peaks).toBe(128);            // still readable
  });
  it('OLD WRONG 3: a scoped override for the month applies (it already did in Performance Review); bonus fields never do', () => {
    clock('2026-12-17');
    const ov = indexTargetOverrides([
      { scope_type: 'store', scope_id: A, field: 'tFOBTarget', value: 0.033, year: 2026, month: 12 },
      { scope_type: 'store', scope_id: A, field: 'tBonusLabor', value: 0.01, year: 2026, month: 12 },
    ]);
    const ds = dsAsOf('2026-12-17', { targetOverrides: ov });
    const n = tolMergedTarget(ds, A);
    expect(oldTol(ds, A).tFOBTarget).toBe(0.041);
    expect(n.tFOBTarget).toBe(0.033);
    expect(n._overrides.tFOBTarget.value).toBe(0.033);
    expect(n.tBonusLabor).toBe(oldTol(ds, A).tBonusLabor); // bonus untouched
    expect(tolMergedTarget(ds, B).tFOBTarget).toBe(DEFAULT_TARGETS[B].tFOBTarget); // other store unaffected
    expect(mergedTargetsForLoc(ds, A).tFOBTarget).toBe(0.033);                    // Performance Review agrees with it now by construction
  });
  it('the status rollup (coaching/pull triggers) grades against the new value', () => {
    clock('2027-01-02');
    const ds = dsAsOf('2027-01-02');
    const off = tolStatusesForStore(ds, A, {}).find(r => r.metricId === 'oepe');
    expect(off === undefined || off.off === 152).toBe(true);
  });
});

describe('Home At A Glance (was settings.targets || DEFAULT_TARGETS, and panel settings never carry targets)', () => {
  it('settings.targets is never populated on the settings App.js hands panels, so the old read was always the built-in table', () => {
    const app = readFileSync(new URL('../app/App.js', import.meta.url), 'utf8');
    expect(app).toContain('{...settings,targets:mergedTargets}');          // the only place settings gets targets: the store build
    expect(app).toMatch(/h\(AtAGlance,\{stores:aagStores,closedLocs:aagClosedLocs,viewAsAltitude,ds:dsView,settings,/); // raw settings
  });
  it('store with a sheet row: old = built-in, new = the sheet; store with none: identical', () => {
    clock('2026-12-17');
    const ds = dsAsOf('2026-12-17'), settings = {};
    expect(oldHome(settings, A).tTpph).toBe(DEFAULT_TARGETS[A].tTpph);
    expect(tolMergedTarget(ds, A, settings).tTpph).toBe(6.2);
    expect(oldHome(settings, A).tOepe).toBe(DEFAULT_TARGETS[A].tOepe);
    expect(tolMergedTarget(ds, A, settings).tOepe).toBe(131);
    expect(diffKeys(oldHome(settings, B), tolMergedTarget(ds, B, settings))).toEqual([]);
  });
  it('the Home Intelligence/Labor tile reads through the shared lookup, not its own DEFAULT_TARGETS fallback', () => {
    const src = readFileSync(new URL('../views/at-a-glance.js', import.meta.url), 'utf8');
    expect(src).not.toMatch(/settings\.targets&&settings\.targets\[\w+\]\)\|\|DEFAULT_TARGETS/);
    expect((src.match(/tolMergedTarget\(ds,/g) || []).length).toBeGreaterThanOrEqual(5);
  });
  it('Labor Tools and Analytics read through it too', () => {
    const lt = readFileSync(new URL('../views/labor-tools.js', import.meta.url), 'utf8');
    const an = readFileSync(new URL('../views/analytics.js', import.meta.url), 'utf8');
    expect(lt).not.toMatch(/settings\.targets&&settings\.targets\[loc\]\)\|\|DEFAULT_TARGETS\[loc\]\|\|\{\}\s*;?\s*\n\s*(const fRows|\/\/ lRows)/);
    expect((lt.match(/tolMergedTarget\(ds,loc,settings\)/g) || []).length).toBe(2);
    expect(an).toContain('t[loc]=tolMergedTarget(ds,loc,settings)');
  });
});

describe('one lookup, one answer', () => {
  it('officialTargetsForLoc equals Performance Review mergedTargetsForLoc and App.js-style mergeTargetsForDate+overrides', () => {
    clock('2027-01-05');
    const ds = dsAsOf('2027-01-05');
    for (const loc of [A, B]) expect(officialTargetsForLoc(ds, loc)).toEqual(mergedTargetsForLoc(ds, loc));
  });
  it('a specific date can be asked for (month and year follow the date)', () => {
    clock('2027-01-05');
    const ds = dsAsOf('2027-01-05');
    expect(officialTargetsForLoc(ds, A, '2026-12-10').tTpph).toBe(6.2);
    expect(officialTargetsForLoc(ds, A, '2027-01-10').tTpph).toBe(6.5);
  });
});
