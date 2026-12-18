// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900011: target overrides are scoped (store + year + month) and visible, and no
// override can change a bonus target. Synthetic fixtures only.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import {
  indexTargetOverrides, resolveOverrideWithSource, applyTargetOverrides, validateOverrideInput,
  isBonusTargetField, BONUS_OVERRIDE_REFUSAL, overrideLabel,
} from '../engine/target-overrides.js';
import { mergedTargetsForLoc, mergedTargetsForLocMonth } from '../engine/review-engine.js';
import { resolveTarget } from '../engine/target-resolver.js';
import { OverrideMarker } from '../components/OverrideMarker.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.hoisted(() => { process.env.VITE_SUPABASE_URL = 'http://fake.test'; process.env.VITE_SUPABASE_ANON_KEY = 'fake-key'; });

let _upserts = [];
let _rows = [];
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1' } } }) },
    from: () => ({
      select: () => ({ then: (resolve) => resolve({ data: _rows, error: null }) }),
      upsert: (row, opts) => { _upserts.push({ row, opts }); return Promise.resolve({ data: row, error: null }); },
      delete: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
    }),
  }),
}));
const { saveTargetOverride, deleteTargetOverride, loadTargetOverrides } = await import('../lib/supabase.js');
const { KPIGrid } = await import('../views/performance-reviews.js');

const LOC = '3708';
const jan27 = { year: 2027, month: 1 };
const row = (o) => ({ scope_type: 'store', scope_id: LOC, field: 'tFOBTarget', value: 0.02, ...jan27, ...o });
const ds = { targetOverrides: indexTargetOverrides([row()]), monthlyTargets: {}, targets: { [LOC]: { tFOBTarget: 0.03 } } };

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { _upserts = []; _rows = []; });

describe('DONE WHEN 1: an override for January 2027 does not touch February 2027 or January 2028', () => {
  it('review month resolver (mergedTargetsForLocMonth)', () => {
    expect(mergedTargetsForLocMonth(ds, LOC, 2027, 1).tFOBTarget).toBe(0.02);
    expect(mergedTargetsForLocMonth(ds, LOC, 2027, 2).tFOBTarget).toBe(0.03);
    expect(mergedTargetsForLocMonth(ds, LOC, 2028, 1).tFOBTarget).toBe(0.03);
    expect(mergedTargetsForLocMonth(ds, LOC, 2026, 1).tFOBTarget).toBe(0.03);
  });
  it('current-month resolver (mergedTargetsForLoc) follows the business date', () => {
    vi.setSystemTime(new Date('2027-01-20T18:00:00Z'));
    expect(mergedTargetsForLoc(ds, LOC).tFOBTarget).toBe(0.02);
    vi.setSystemTime(new Date('2027-02-20T18:00:00Z'));
    expect(mergedTargetsForLoc(ds, LOC).tFOBTarget).toBe(0.03);
    vi.setSystemTime(new Date('2028-01-20T18:00:00Z'));
    expect(mergedTargetsForLoc(ds, LOC).tFOBTarget).toBe(0.03);
  });
  it('the one target resolver', () => {
    const data = { yearly: { 2027: { [LOC]: { tMcdWait: 300 } }, 2028: { [LOC]: { tMcdWait: 300 } } },
      overrides: [row({ field: 'tMcdWait', value: 240 })] };
    expect(resolveTarget(LOC, '2027-01-31', 'mcdWait', 'yearly', data).value).toBe(240);
    expect(resolveTarget(LOC, '2027-02-01', 'mcdWait', 'yearly', data).value).toBe(300);
    expect(resolveTarget(LOC, '2028-01-15', 'mcdWait', 'yearly', data).value).toBe(300);
  });
  it('a row with no year/month (pre-migration) or a bad one is ignored, never "all periods"', () => {
    const legacy = indexTargetOverrides([{ scope_type: 'store', scope_id: LOC, field: 'tFOBTarget', value: 0.01 },
      row({ year: 2027, month: 13 }), row({ year: null, month: 1 })]);
    expect(Object.keys(legacy)).toEqual([]);
    expect(mergedTargetsForLocMonth({ ...ds, targetOverrides: legacy }, LOC, 2027, 1).tFOBTarget).toBe(0.03);
    // a lookup with no period finds nothing either
    expect(resolveOverrideWithSource(ds.targetOverrides, 'tFOBTarget', LOC, null).value).toBeNull();
  });
  it('another store is unaffected by a store-scoped override', () => {
    expect(mergedTargetsForLocMonth({ ...ds, targets: { '5183': { tFOBTarget: 0.04 } } }, '5183', 2027, 1).tFOBTarget).toBe(0.04);
  });
});

describe('DONE WHEN 2: overriding a bonus target is refused', () => {
  it('save refuses every bonus field before any write', async () => {
    for (const field of ['tBonusLabor', 'tBonusFOB', 'tFOBBonusBase', 'tBonusOepe']) {
      const r = await saveTargetOverride({ scope_type: 'store', scope_id: LOC, field, value: 0.2, ...jan27 }, { canEdit: true });
      expect(r.error, field).toBe(BONUS_OVERRIDE_REFUSAL);
    }
    expect(_upserts).toEqual([]);
  });
  it('a bonus row that reaches the table anyway has no effect on any path', () => {
    const rows = [row({ field: 'tBonusLabor', value: 0.5 }), row({ field: 'tBonusFOB', value: 0.5 }), row({ field: 'tBonusOepe', value: 1 })];
    expect(indexTargetOverrides(rows)).toEqual({});
    const base = { tBonusLabor: 0.2, tBonusFOB: 0.04, tBonusOepe: 150 };
    expect(applyTargetOverrides(base, indexTargetOverrides(rows), LOC, jan27)).toBe(base);
    const data = { yearly: { 2027: { [LOC]: base } }, overrides: rows };
    expect(resolveTarget(LOC, '2027-01-05', 'laborPct', 'bonus', data).value).toBe(0.2);
    expect(resolveTarget(LOC, '2027-01-05', 'fobPct', 'bonus', data).value).toBe(0.04);
    expect(resolveTarget(LOC, '2027-01-05', 'oepe', 'bonus', data).value).toBe(150);
    expect(resolveTarget(LOC, '2027-01-05', 'oepe', 'bonus', data).override).toBeNull();
  });
  it('field name check fails closed for any future bonus field', () => {
    expect(isBonusTargetField('tBonusAnything')).toBe(true);
    expect(isBonusTargetField('tFOBTarget')).toBe(false);
  });
  it('a field outside the editor registry is refused too', () => {
    expect(validateOverrideInput({ scope_type: 'store', field: 'tOepeDay', ...jan27 }).ok).toBe(false);
  });
});

describe('the one official-targets gate and the period requirement on write', () => {
  const good = { scope_type: 'store', scope_id: LOC, field: 'tFOBTarget', value: 0.02, ...jan27 };
  it('refuses without the designated-editor gate (no actor, or canEdit not exactly true)', async () => {
    for (const actor of [null, {}, { canEdit: 'yes' }, { canEdit: false }]) {
      expect((await saveTargetOverride(good, actor)).error).toMatch(/in charge of targets/);
      expect((await deleteTargetOverride('abc', actor)).error).toMatch(/in charge of targets/);
    }
    expect(_upserts).toEqual([]);
  });
  it('writes year + month and keys the upsert on them', async () => {
    expect((await saveTargetOverride(good, { canEdit: true })).error).toBeNull();
    expect(_upserts[0].row).toMatchObject({ year: 2027, month: 1, field: 'tFOBTarget', scope_id: LOC });
    expect(_upserts[0].opts.onConflict).toBe('tenant_id,scope_type,scope_id,field,year,month');
  });
  it('refuses a save with no month', async () => {
    expect((await saveTargetOverride({ ...good, month: undefined }, { canEdit: true })).error).toMatch(/year and month/);
  });
  it('loads year/month from the table (null before the migration)', async () => {
    _rows = [{ id: 'a', scope_type: 'store', scope_id: LOC, field: 'tFOBTarget', value: 0.02, year: 2027, month: 1, updated_at: '2026-12-17T00:00:00Z', updated_by: 'u1' }];
    expect((await loadTargetOverrides())[0]).toMatchObject({ year: 2027, month: 1, updated_by: 'u1' });
  });
});

describe('DONE WHEN 3: the marker names the override wherever the grade uses it', () => {
  it('applyTargetOverrides records what it changed and what it replaced', () => {
    const out = mergedTargetsForLocMonth(ds, LOC, 2027, 1);
    expect(out._overrides.tFOBTarget).toMatchObject({ scope: 'store', scope_id: LOC, year: 2027, month: 1, value: 0.02, sheetValue: 0.03 });
    expect(mergedTargetsForLocMonth(ds, LOC, 2027, 2)._overrides).toBeUndefined();
  });
  it('label names scope, month and date set', () => {
    expect(overrideLabel({ scope: 'store', scope_id: LOC, year: 2027, month: 1, updated_at: '2026-12-17T09:00:00Z' }))
      .toBe('Override: Store 3708, Jan 2027, set 2026-12-17');
    expect(overrideLabel({ scope: 'company', year: 2027, month: 1 })).toBe('Override: Company-wide, Jan 2027');
  });
  describe('rendered Performance Review KPI grid', () => {
    let container, root;
    beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
    afterEach(() => { act(() => { root.unmount(); }); container.remove(); });
    const cfg = { metrics: { rgr: [{ key: 'foodOB', label: 'FOB', weight: 1, better: 'lower', unit: 'pct', pctInput: true, scored: true, t: [-1, 1, 2], src: 'manual' }] } };
    const mk = (tgt) => ({ 1: { year: 2027, month: 1, foodOB: 0.025, foodOBTgt: tgt } });
    const draw = async (tgt, tgtOverrides) => act(async () => {
      root.render(React.createElement(KPIGrid, { metrics: cfg.metrics.rgr, months: mk(tgt), rawMonths: mk(tgt), mths: [1], qKeys: ['q1'],
        setMonthKPI: () => {}, cfg, overrides: [], canOverride: false, onAddOverride: () => {}, tgtOverrides }));
    });
    const info = { scope: 'store', scope_id: LOC, year: 2027, month: 1, value: 0.02, sheetValue: 0.03 };
    it('shows the marker while the target is the override value', async () => {
      await draw(0.02, { 1: { tFOBTarget: info } });
      const m = container.querySelector('[data-override-marker]');
      expect(m).toBeTruthy();
      expect(m.getAttribute('title')).toContain('Override: Store 3708, Jan 2027');
    });
    it('no marker when the month has none, or the target was typed over', async () => {
      await draw(0.03, {});
      expect(container.querySelector('[data-override-marker]')).toBeNull();
      await draw(0.05, { 1: { tFOBTarget: info } });
      expect(container.querySelector('[data-override-marker]')).toBeNull();
    });
  });
  it('shared component renders nothing without an override', () => {
    expect(OverrideMarker({ info: null })).toBeNull();
  });
});

describe('browser-saved personal targets no longer grade anything', () => {
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  it('App.js mergedTargets is built from official sources only', () => {
    const app = src('../app/App.js');
    const body = app.slice(app.indexOf('const mergedTargets = useMemo('), app.indexOf('// ── rawStores: the single most expensive'));
    expect(body).toContain('officialTargetsForLoc(');
    expect(body).not.toMatch(/userTargets|loadTargetsV2|v2cur/);
  });
  it('Daily Review reads official targets, not the device-only v2 store', () => {
    const dr = src('../views/daily-review.js');
    expect(dr).not.toMatch(/getTargetsForDate|loadTargetsV2/);
    expect(dr).toContain('mergeTargetsForDate(');
  });
});
