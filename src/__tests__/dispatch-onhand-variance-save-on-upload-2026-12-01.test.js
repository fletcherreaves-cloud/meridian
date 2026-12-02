// @vitest-environment node
// Dispatch 2026-12-01: On-Hand/Variance Stat manual uploads via the in-app Data Manager now
// save to Supabase immediately, reversing the "session-only" call in
// finding-onhand-variance-manual-upload-2026-11-28.md (that call rested on an RLS/blast-radius
// worry that measured false — qsr_onhand/qsr_variance_stat already carry the same "public
// write" policy as audit_rows/fob_rows, which already write from the client this exact way).
//
// Owner-specified priority rule: a real automated-pull row (source:'auto') must never be
// overwritten by a manual-upload row (source:'manual') for the same (loc,period,wrin) — but
// whatever source IS present should populate what it can. This file tests saveOnHandManual/
// saveVarianceManual's payload shape and the auto-priority skip logic in isolation, with a
// hand-rolled thenable query-builder mock (no existing supabase.js test exercises a save
// function's actual Supabase calls, so this establishes the pattern from scratch).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let upsertCalls = [];
let selectCalls = [];
let existingAutoRows = [];

function makeBuilder(table) {
  const filters = {};
  const b = {
    select: () => b,
    eq: (col, val) => { filters[col] = val; return b; },
    upsert: (rows, opts) => {
      upsertCalls.push({ table, rows, opts });
      return Promise.resolve({ error: null });
    },
    then: (resolve) => {
      selectCalls.push({ table, filters: { ...filters } });
      const data = existingAutoRows.filter(r =>
        r.loc === filters.loc && r.period === filters.period && r.source === filters.source
      );
      resolve({ data, error: null });
    },
  };
  return b;
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (table) => makeBuilder(table) }),
}));

beforeEach(() => {
  upsertCalls = [];
  selectCalls = [];
  existingAutoRows = [];
  vi.resetModules();
  // See dispatch-218-fetchall-retry.test.js's identical note: this sandbox carries ambient real
  // Supabase env vars, which would mask the `if (!supabase...)` null-guard short-circuit under CI
  // (no ambient env there) — every assertion here would trivially see `supabase` as non-null
  // locally and null in CI, making every save silently no-op in CI only. Stub deterministically.
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('saveOnHandManual', () => {
  it('maps parseOnHandData()-shaped rows onto the real qsr_onhand columns, tagged source:manual', async () => {
    const { saveOnHandManual } = await import('../lib/supabase.js');
    const rows = [{
      loc: '3708', period: '2026-11', wrin: '12345',
      descr: 'BUN REG', cls: 'Food', cases: 10, packs: 20, loose: 5,
      totalUnits: 100, unitPrice: 1.5, onHandAmt: 150,
      active: true, recipeItem: false, lastCounted: '2026-11-28', lastSubmitted: '2026-11-28',
    }];
    const res = await saveOnHandManual(rows);
    expect(res.saved).toBe(1);
    expect(upsertCalls).toHaveLength(1);
    const [payload] = upsertCalls[0].rows;
    expect(upsertCalls[0].table).toBe('qsr_onhand');
    expect(upsertCalls[0].opts).toEqual({ onConflict: 'loc,period,wrin' });
    expect(payload).toMatchObject({
      loc: '0003708', period: '2026-11', wrin: '12345',
      descr: 'BUN REG', cls: 'Food', cases: 10, packs: 20, loose: 5,
      total_units: 100, unit_price: 1.5, on_hand_amt: 150,
      active: true, recipe_item: false,
      last_counted: '2026-11-28', last_submitted: '2026-11-28',
      source: 'manual',
    });
  });

  it('skips a row whose (loc,period,wrin) already has a source:auto row — never clobbers the real pull', async () => {
    existingAutoRows = [{ loc: '0003708', period: '2026-11', wrin: '12345', source: 'auto' }];
    const { saveOnHandManual } = await import('../lib/supabase.js');
    const rows = [
      { loc: '3708', period: '2026-11', wrin: '12345', totalUnits: 1 }, // auto-protected — skip
      { loc: '3708', period: '2026-11', wrin: '99999', totalUnits: 2 }, // no auto row — write
    ];
    const res = await saveOnHandManual(rows);
    expect(res.skippedAutoProtected).toBe(1);
    expect(res.saved).toBe(1);
    expect(upsertCalls[0].rows).toHaveLength(1);
    expect(upsertCalls[0].rows[0].wrin).toBe('99999');
  });

  it('writes nothing (no upsert call at all) when every row in the batch is auto-protected', async () => {
    existingAutoRows = [{ loc: '0003708', period: '2026-11', wrin: '12345', source: 'auto' }];
    const { saveOnHandManual } = await import('../lib/supabase.js');
    const res = await saveOnHandManual([{ loc: '3708', period: '2026-11', wrin: '12345' }]);
    expect(res.saved).toBe(0);
    expect(res.skippedAutoProtected).toBe(1);
    expect(upsertCalls).toHaveLength(0);
  });
});

describe('saveVarianceManual', () => {
  it('maps parseVarianceData()-shaped rows onto the real qsr_variance_stat columns, tagged source:manual', async () => {
    const { saveVarianceManual } = await import('../lib/supabase.js');
    const rows = [{
      loc: '5183', period: '2026-11', wrin: '77777',
      cls: 'Condiment', descr: 'KETCHUP', rawWaste: 1, compWaste: 2,
      expUsage: 10, actUsage: 11, variance: 1, dolDiff: 0.5,
      yield: 98.2, pctOfSales: -0.21,
    }];
    const res = await saveVarianceManual(rows);
    expect(res.saved).toBe(1);
    const [payload] = upsertCalls[0].rows;
    expect(upsertCalls[0].table).toBe('qsr_variance_stat');
    expect(payload).toMatchObject({
      loc: '0005183', period: '2026-11', wrin: '77777',
      cls: 'Condiment', descr: 'KETCHUP',
      raw_waste: 1, comp_waste: 2, exp_usage: 10, act_usage: 11,
      variance: 1, dol_diff: 0.5, yield_val: 98.2, pct_sales: -0.21,
      source: 'manual',
    });
  });

  it('never overwrites an existing source:auto variance row for the same key', async () => {
    existingAutoRows = [{ loc: '0005183', period: '2026-11', wrin: '77777', source: 'auto' }];
    const { saveVarianceManual } = await import('../lib/supabase.js');
    const res = await saveVarianceManual([{ loc: '5183', period: '2026-11', wrin: '77777', variance: 1 }]);
    expect(res.saved).toBe(0);
    expect(res.skippedAutoProtected).toBe(1);
  });

  it('a manual row freely overwrites another manual row for the same key (no cross-manual protection)', async () => {
    existingAutoRows = []; // no auto row present, so nothing is protected
    const { saveVarianceManual } = await import('../lib/supabase.js');
    const res = await saveVarianceManual([{ loc: '5183', period: '2026-11', wrin: '77777', variance: 2 }]);
    expect(res.saved).toBe(1);
    expect(res.skippedAutoProtected).toBe(0);
  });
});
