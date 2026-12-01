// @ts-nocheck
// Owner-requested follow-on (2026-11-28, same session as the manual-upload fallback in
// memory/finding-onhand-variance-manual-upload-2026-11-28.md): a local-watcher script on the
// owner's own machine should be able to drop an exported On-Hand/Variance Stat file into a
// watched folder and have it land in Supabase — cross-device, durable, same qsr_onhand/
// qsr_variance_stat tables the automated pull writes — instead of staying session-only on
// whichever device drag-dropped it into the app.
//
// Rather than building a new ingestion path, this reuses the EXISTING Storage + Edge Function +
// scheduled-parse pattern the emailed QSRSoft reports already use (ingest-report Edge Function →
// qsr-reports bucket + pending_reports row → scripts/qsrsoft-email-parse.mjs's scheduled parse-
// and-upsert) — see "Check whether a helper exists before writing one" (CLAUDE.md Dev Rules).
// scripts/qsrsoft-email-parse.mjs is plain Node, so it reuses parseOnHandData/parseVarianceData
// (src/parsers/inventory-parse.js) DIRECTLY — the exact same parsers already verified against the
// owner's real exports in the manual-upload pass, zero porting.
//
// WRITE SIDE tested here, mirroring labor-analysis-exceptions-ds-merge.test.js's own pattern:
// mapOnHandManual()/mapVarianceManual() must build an upsert payload keyed ONLY by real
// qsr_onhand/qsr_variance_stat columns — copied from supabase/schema.sql's own DDL (base CREATE
// TABLE + its later `alter table ... add column` lines for yield_val/pct_sales/raw_item_id/
// yield_lo/yield_hi), not derived from the code under test, so this can't pass by agreeing with
// its own bug.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// qsrsoft-email-parse.mjs's top level calls createClient(...) for real (module-scope `const sb =
// createClient(...)`) -- unmocked, this constructs a real @supabase/supabase-js client, which on
// Node 20 throws synchronously ("Node.js 20 detected without native WebSocket support") because
// its realtime-js sub-client tries to build a native WebSocket that doesn't exist pre-Node 22.
// Caught live: CI's "verify (20)" job failed exactly this way (this sandbox runs Node 22, where
// the same construction is silently fine, so it never surfaced locally). Same mock
// labor-analysis-exceptions-ds-merge.test.js already uses for the identical hazard -- replacing
// the whole module means createClient() never runs for real, independent of Node version.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));

// 'source' added 2026-12-01 (auto-vs-manual priority column, schema.sql) — the real pull
// scripts tag 'auto', every manual path (this file's mappers, and the in-app upload) tags
// 'manual', so a manual row never clobbers a real pull's row for the same (loc,period,wrin).
const REAL_QSR_ONHAND_COLUMNS = new Set([
  'loc', 'period', 'wrin', 'descr', 'cls', 'cases', 'packs', 'loose', 'total_units',
  'unit_price', 'on_hand_amt', 'last_counted', 'last_submitted', 'active', 'recipe_item',
  'source', 'updated_at',
]);
const REAL_QSR_VARIANCE_STAT_COLUMNS = new Set([
  'loc', 'period', 'wrin', 'cls', 'descr', 'raw_waste', 'comp_waste', 'exp_usage', 'act_usage',
  'variance', 'dol_diff', 'yield_val', 'pct_sales', 'raw_item_id', 'yield_lo', 'yield_hi',
  'source', 'updated_at',
]);

// qsrsoft-email-parse.mjs guards its real main() behind an import.meta.url===process.argv[1]
// check (never true under vitest), so importing it here never calls main() and makes no network
// call — but its module-scope `const sb = createClient(...)` DOES run on import (see the
// vi.mock above for why that has to be a mock, not just env stubs). HANDLERS/mapOnHandManual/
// mapVarianceManual are exported from the script for exactly this reason, same precedent as
// toSnake/LABOR_ANALYSIS_FIELDS/mapLaborAnalysis (labor-analysis-exceptions-ds-merge.test.js).
//
// The script's own top-level code calls process.exit(1) if VITE_SUPABASE_URL/
// SUPABASE_SERVICE_ROLE_KEY are both unset (its own guard against running with no DB target) —
// CI has neither set, so importing the module without stubbing them first crashes the whole
// test file at import time (caught live: CI's "verify (22)" job failed exactly this way, this
// sandbox's ambient env vars masked it locally). Same stubEnv-before-import precedent
// labor-analysis-exceptions-ds-merge.test.js already uses for the identical hazard.
describe('WRITE SIDE — qsrsoft-email-parse.mjs onhand/variance mappers vs. the real schema', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  // Shape exactly as parseOnHandData (src/parsers/inventory-parse.js) produces it — see
  // dispatch-onhand-variance-manual-upload-2026-11-28.test.js for the parser-side verification.
  const onHandRow = {
    loc: '5183', period: '2026-11', wrin: '00001-705', descr: 'BUN/REG BB 3.1', cls: 'Food',
    cases: 84, packs: 0, loose: 7, totalUnits: 5047, unitPrice: 0.1656, onHandAmt: 835.53,
    active: null, recipeItem: true,
    lastCounted: new Date('2026-11-28T00:00:00Z'), lastSubmitted: new Date('2026-11-28T00:00:00Z'),
  };
  const varianceRow = {
    loc: '5183', period: '2026-11', wrin: '00004-849', cls: 'Food', descr: 'FRIES/440 NATURAL F16/6',
    rawWaste: 2, compWaste: 0, expUsage: 2499.07, actUsage: 2683.69, variance: -184.62,
    yield: 83.25, dolDiff: -949.65, pctOfSales: -0.21,
    yieldLo: null, yieldHi: null, rawItemId: null,
  };

  it('mapOnHandManual() builds a payload keyed only by real qsr_onhand columns', () => {
    const payload = m.mapOnHandManual(onHandRow);
    for (const key of Object.keys(payload)) {
      expect(REAL_QSR_ONHAND_COLUMNS.has(key)).toBe(true);
    }
  });

  it('mapOnHandManual() re-pads loc to 7 chars (parser output is un-padded, DB convention is padded)', () => {
    expect(m.mapOnHandManual(onHandRow).loc).toBe('0005183');
  });

  it('mapOnHandManual() converts lastCounted/lastSubmitted Date objects to YYYY-MM-DD, null when absent', () => {
    const payload = m.mapOnHandManual(onHandRow);
    expect(payload.last_counted).toBe('2026-11-28');
    expect(payload.last_submitted).toBe('2026-11-28');
    expect(m.mapOnHandManual({ ...onHandRow, lastCounted: null, lastSubmitted: null }).last_counted).toBeNull();
  });

  it('mapOnHandManual() never fabricates active — passes the parser\'s honest null through', () => {
    expect(m.mapOnHandManual(onHandRow).active).toBeNull();
  });

  it('mapVarianceManual() builds a payload keyed only by real qsr_variance_stat columns', () => {
    const payload = m.mapVarianceManual(varianceRow);
    for (const key of Object.keys(payload)) {
      expect(REAL_QSR_VARIANCE_STAT_COLUMNS.has(key)).toBe(true);
    }
  });

  it('mapVarianceManual() renames yield->yield_val and pctOfSales->pct_sales (NOT the camelCase names)', () => {
    const payload = m.mapVarianceManual(varianceRow);
    expect(payload.yield_val).toBe(83.25);
    expect(payload.pct_sales).toBeCloseTo(-0.21, 5);
    expect(payload.yield).toBeUndefined();
    expect(payload.pctOfSales).toBeUndefined();
  });

  it('mapVarianceManual() re-pads loc to 7 chars, same convention as on-hand', () => {
    expect(m.mapVarianceManual(varianceRow).loc).toBe('0005183');
  });

  it('mapVarianceManual() never fabricates yieldLo/yieldHi/rawItemId — honest nulls through', () => {
    const payload = m.mapVarianceManual(varianceRow);
    expect(payload.yield_lo).toBeNull();
    expect(payload.yield_hi).toBeNull();
    expect(payload.raw_item_id).toBeNull();
  });

  it('HANDLERS registers onhand/variance with the real table names and the (loc,period,wrin) upsert key', () => {
    expect(m.HANDLERS.onhand).toMatchObject({ table: 'qsr_onhand', onConflict: 'loc,period,wrin', requireKeys: ['period', 'wrin'] });
    expect(m.HANDLERS.variance).toMatchObject({ table: 'qsr_variance_stat', onConflict: 'loc,period,wrin', requireKeys: ['period', 'wrin'] });
  });
});
