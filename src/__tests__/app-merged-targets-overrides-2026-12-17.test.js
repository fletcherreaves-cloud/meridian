// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900003 phase 2 follow-up (owner call 3): App.js mergedTargets, which feeds buildStore and the store
// scores, now applies scoped target_overrides through the shared official-targets lookup. Synthetic overrides only.
import { describe, it, expect, vi } from 'vitest';
// Clock pinned (2027-01-01): this file's data is for 2026 and failed the moment the year turned. Only Date is faked.
vi.hoisted(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T18:00:00Z') }); });
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_TARGETS, DEF_SETTINGS } from '../constants.js';
import { officialTargetsForLoc } from '../engine/official-targets.js';
import { mergeTargetsForDate, targetsDateNow } from '../engine/targets-by-date.js';
import { indexTargetOverrides } from '../engine/target-overrides.js';
const { buildStore } = await import('../engine/pipeline.js');

const loc = Object.keys(DEFAULT_TARGETS).find(l => DEFAULT_TARGETS[l].tOepe > 0 && DEFAULT_TARGETS[l].tLabor > 0 && DEFAULT_TARGETS[l].tKvst > 0 && DEFAULT_TARGETS[l].tCrewLabor > 0);
const T = DEFAULT_TARGETS[loc];
const now = new Date(), Y = now.getFullYear(), M = now.getMonth() + 1;

function dsWith(extra = {}) {
  const rows = (f) => [3, 5, 8].map(n => ({ loc, date: new Date(Date.now() - n * 86400000), ...f }));
  return {
    loaded: true, storeIds: [loc],
    qsrActSummaryRows: [{ loc, date: new Date(Date.now() - 10 * 86400000), sales: 1000, gc: 100 }],
    opsRows: rows({ oepe: T.tOepe, kvst: T.tKvst }), // exactly at target
    ctrlRows: rows({ laborPct: T.tLabor }), laborRows: rows({ crewLaborPct: T.tCrewLabor }), fobRows: rows({ fobPct: 0.03 }),
    ...extra,
  };
}
// The same construction App.js's mergedTargets memo performs.
const appMerged = (ds) => ({ [loc]: officialTargetsForLoc(ds, loc, targetsDateNow()) });
const run = (ds) => buildStore(loc, ds, { ...DEF_SETTINGS, weeksBack: 6, targets: appMerged(ds) });
const snap = (s) => JSON.stringify({ score: s.score, findings: s.findings });
const ov = (rows) => indexTargetOverrides(rows.map(r => ({ scope_type: 'store', scope_id: loc, year: Y, month: M, ...r })));

describe('App.js mergedTargets applies target_overrides', () => {
  it('wiring: the memo builds from officialTargetsForLoc', () => {
    const app = readFileSync(join(process.cwd(), 'src/app/App.js'), 'utf8');
    const body = app.slice(app.indexOf('const mergedTargets = useMemo('), app.indexOf('// ── rawStores: the single most expensive'));
    expect(body).toContain('officialTargetsForLoc(');
  });
  it('an accepted FOB-target override reaches the store build: score/findings differ from the no-override store', () => {
    const base = run(dsWith());
    const ds = dsWith({ targetOverrides: ov([{ field: 'tFOBTarget', value: 0.001 }]) });
    expect(appMerged(ds)[loc].tFOBTarget).toBe(0.001);
    expect(appMerged(dsWith())[loc].tFOBTarget).toBe(T.tFOBTarget);
    expect(snap(run(ds))).not.toBe(snap(base));
  });
  it('bonus fields are never overridden', () => {
    const ds = dsWith({ targetOverrides: ov([{ field: 'tBonusLabor', value: 0.01 }]) });
    expect(appMerged(ds)[loc].tBonusLabor).toBe(DEFAULT_TARGETS[loc].tBonusLabor);
  });
  it('an override for a different month or a different store changes nothing', () => {
    const other = dsWith({ targetOverrides: ov([{ field: 'tFOBTarget', value: 0.001, month: M === 12 ? 1 : M + 1 }]) });
    const elsewhere = dsWith({ targetOverrides: indexTargetOverrides([{ scope_type: 'store', scope_id: '99999', year: Y, month: M, field: 'tFOBTarget', value: 0.001 }]) });
    expect(snap(run(other))).toBe(snap(run(dsWith())));
    expect(snap(run(elsewhere))).toBe(snap(run(dsWith())));
  });
  it('no overrides: identical numbers to the old mergeTargetsForDate-only memo, and identical store score', () => {
    for (const ds of [dsWith(), dsWith({ targetOverrides: null }), dsWith({ targetOverrides: indexTargetOverrides([]) })]) {
      expect(appMerged(ds)[loc]).toEqual(mergeTargetsForDate(ds, loc, targetsDateNow(), DEFAULT_TARGETS[loc] || {}));
    }
    const old = buildStore(loc, dsWith(), { ...DEF_SETTINGS, weeksBack: 6, targets: { [loc]: mergeTargetsForDate(dsWith(), loc, targetsDateNow(), DEFAULT_TARGETS[loc]) } });
    expect(snap(run(dsWith()))).toBe(snap(old));
  });
});
