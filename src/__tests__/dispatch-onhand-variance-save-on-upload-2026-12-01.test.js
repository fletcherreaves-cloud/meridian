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

// Task #52 (2026-12-03) — Product Mix's own save-on-upload pass. No auto-priority check here
// (unlike saveOnHandManual/saveVarianceManual above): qsr_pmix_manual has no `source` column
// and no real auto counterpart at its (loc,date,item) key grain — the automated qsr_product_mix
// keys on (loc,date,item,PRICE), which parsePMixData never extracts, so a manual row can never
// collide with a real pull row on the full key. Plain upsert, same as audit_rows/fob_rows.
describe('saveProductMixManual', () => {
  it('maps rows (with loc/date already attached by the caller) onto the real qsr_pmix_manual columns', async () => {
    const { saveProductMixManual } = await import('../lib/supabase.js');
    const rows = [{
      loc: '3708', date: '2026-11-30', item: '1001',
      units: 452, disc: 12, discAmt: 38.4, desc: 'Big Mac', family: 'Sandwiches',
    }];
    const res = await saveProductMixManual(rows);
    expect(res.saved).toBe(1);
    expect(upsertCalls).toHaveLength(1);
    const [payload] = upsertCalls[0].rows;
    expect(upsertCalls[0].table).toBe('qsr_pmix_manual');
    expect(upsertCalls[0].opts).toEqual({ onConflict: 'loc,date,item' });
    expect(payload).toMatchObject({
      loc: '0003708', date: '2026-11-30', item: '1001',
      units: 452, disc: 12, disc_amt: 38.4, desc_: 'Big Mac', family_group: 'Sandwiches',
    });
  });

  it('drops a row missing loc/date/item rather than writing a malformed key', async () => {
    const { saveProductMixManual } = await import('../lib/supabase.js');
    const res = await saveProductMixManual([
      { loc: '3708', date: '2026-11-30', item: '1001', units: 1 },       // keeps
      { loc: null,   date: '2026-11-30', item: '1002', units: 2 },       // no loc — drop
      { loc: '3708', date: null,         item: '1003', units: 3 },       // no date — drop
    ]);
    expect(res.saved).toBe(1);
    expect(upsertCalls[0].rows).toHaveLength(1);
    expect(upsertCalls[0].rows[0].item).toBe('1001');
  });

  it('writes nothing (no upsert call) for an empty or all-invalid batch', async () => {
    const { saveProductMixManual } = await import('../lib/supabase.js');
    expect(await saveProductMixManual([])).toEqual({ saved: 0, errors: [] });
    const res = await saveProductMixManual([{ units: 1 }]); // missing loc/date/item entirely
    expect(res.saved).toBe(0);
    expect(upsertCalls).toHaveLength(0);
  });
});

// Owner request (2026-12-03): reconcile DoorDash/Uber Eats marketplace data against POS. No
// DoorDash/Uber Eats API or connector exists yet, so these save the owner's own Uber Eats
// merchant-portal CSV exports (parsed by src/parsers/index.js's parseUberEatsPayoutSummary/
// parseUberEatsOrderDetail — see that file's own tests for real-fixture parse coverage). Plain
// upserts, same reasoning as saveProductMixManual above: no `source` column, no auto-pull
// counterpart to protect against.
describe('saveUberEatsPayoutSummary', () => {
  it('maps a parsed row onto the real uber_eats_payout_summary columns', async () => {
    const { saveUberEatsPayoutSummary } = await import('../lib/supabase.js');
    const rows = [{
      loc: '24471', storeName: "McDonald's® (1202 Cooper Dr)", storeUuid: 'abc-123',
      orderCount: 14, salesExclTax: 303.96, taxOnSales: 21.52, salesInclTax: 325.48,
      marketplaceFee: -38.31, marketplaceFacilitatorTax: -18.05,
      totalPayout: 209.94, payoutDate: new Date(2026, 5, 1, 12, 0, 0), payoutReferenceId: 'ILDOX9WT8SUE3FK',
    }];
    const res = await saveUberEatsPayoutSummary(rows);
    expect(res.saved).toBe(1);
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0].table).toBe('uber_eats_payout_summary');
    expect(upsertCalls[0].opts).toEqual({ onConflict: 'loc,payout_reference_id' });
    expect(upsertCalls[0].rows[0]).toMatchObject({
      loc: '24471', store_name: "McDonald's® (1202 Cooper Dr)",
      order_count: 14, sales_excl_tax: 303.96, tax_on_sales: 21.52, sales_incl_tax: 325.48,
      marketplace_fee: -38.31, marketplace_facilitator_tax: -18.05,
      total_payout: 209.94, payout_date: '2026-06-01', payout_reference_id: 'ILDOX9WT8SUE3FK',
    });
  });

  it('drops a row missing loc or payout_reference_id', async () => {
    const { saveUberEatsPayoutSummary } = await import('../lib/supabase.js');
    const res = await saveUberEatsPayoutSummary([{ loc: null, payoutReferenceId: 'X' }, { loc: '24471', payoutReferenceId: null }]);
    expect(res.saved).toBe(0);
    expect(upsertCalls).toHaveLength(0);
  });
});

describe('saveUberEatsOrderDetail', () => {
  it('maps a parsed order row onto the real uber_eats_order_detail columns', async () => {
    const { saveUberEatsOrderDetail } = await import('../lib/supabase.js');
    const rows = [{
      loc: '5985', storeName: "McDonald's® (2227 W Main St)", orderId: '#F402F', workflowId: 'wf-1',
      orderChannel: 'UberEats Android', orderStatus: 'Completed',
      orderDate: new Date(2026, 10, 1, 12, 0, 0), orderCompletionTime: new Date(Date.UTC(2026, 10, 1, 11, 33, 18)),
      salesExclTax: 7.34, taxOnSales: 0.69, totalPayout: 6.17, marketplaceFee: -1.17, marketplaceFeePct: 16,
    }];
    const res = await saveUberEatsOrderDetail(rows);
    expect(res.saved).toBe(1);
    expect(upsertCalls[0].table).toBe('uber_eats_order_detail');
    expect(upsertCalls[0].opts).toEqual({ onConflict: 'loc,order_id,item_name,requested_quantity,unit_price' });
    expect(upsertCalls[0].rows[0]).toMatchObject({
      loc: '5985', order_id: '#F402F', workflow_id: 'wf-1',
      order_channel: 'UberEats Android', order_status: 'Completed', order_date: '2026-11-01',
      sales_excl_tax: 7.34, tax_on_sales: 0.69, total_payout: 6.17, marketplace_fee: -1.17, marketplace_fee_pct: 16,
    });
  });

  it('drops a row missing loc or order_id', async () => {
    const { saveUberEatsOrderDetail } = await import('../lib/supabase.js');
    const res = await saveUberEatsOrderDetail([{ loc: null, orderId: '#X' }, { loc: '5985', orderId: null }]);
    expect(res.saved).toBe(0);
    expect(upsertCalls).toHaveLength(0);
  });
});
