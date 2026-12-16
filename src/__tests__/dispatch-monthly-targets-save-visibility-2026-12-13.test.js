// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness Triage 2026-12-13, Batch 3 — "Monthly Targets... should definitely persist."
// Investigation found the save/load round trip itself intact and extensively tested already
// (saveMonthlyTargets/loadMonthlyTargets/loadAllMonthlyTargets, dispatch #156/#164/#166, the
// 2026-10-02 incident below) — every existing test for it still passes unchanged. What was a
// real, closable gap, found by re-reading that exact incident's root cause: `saveMonthlyTargets`
// sends every row's full field set in ONE batch upsert, so PostgREST rejects the WHOLE batch the
// instant ANY column is missing from the live table — and the only place that failure ever
// surfaced was a console.error nobody was watching. The 2026-10-02 fix added a self-healing
// retry, but only for the one column it happened to be chasing that day (`data_source`) — a
// different missing column (exactly what caused that incident in the first place —
// `fob_bonus_base_pct`/`labor_pct`) would still fail the whole batch outright, silently, with
// the Upload Summary still saying "✓ loaded". Two fixes, tested here:
// (1) supabase.js's saveMonthlyTargets retries around WHATEVER column PostgREST names, not just
//     `data_source`, looped so more than one simultaneously-missing column still self-heals.
// (2) pipeline.js's mergeDS now stashes the real save promise on `ds._monthlyTargetsSavePromise`
//     instead of pure fire-and-forget, so App.js's handleFiles can await the REAL outcome and
//     fold a genuine Supabase failure into the same visible saveErr it already shows for the
//     "couldn't detect the period" case — never silent again.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { ensureParsersXLSXReady } from '../parsers/index.js';

let _upsertedBatches = [];
let _errorQueue = []; // shift one off per upsert call; undefined/null = success
vi.stubEnv?.('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv?.('VITE_SUPABASE_ANON_KEY', 'fake-key');
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      upsert: (rows) => {
        _upsertedBatches.push(rows);
        const err = _errorQueue.shift();
        return Promise.resolve({ error: err || null });
      },
    }),
  }),
}));

const { saveMonthlyTargets, saveMonthlyTargetsPlanned } = await import('../lib/supabase.js');
const { takeStagedTargetsUpload } = await import('../engine/targets-upload-preview.js');
const { mergeDS, buildDS } = await import('../engine/pipeline.js');
await ensureParsersXLSXReady();

beforeEach(() => { _upsertedBatches = []; _errorQueue = []; });

describe('saveMonthlyTargets — generalized column self-heal (2026-12-13)', () => {
  it('retries without a missing column reported via the native Postgres phrasing ("column \\"X\\" of relation")', async () => {
    _errorQueue = [{ message: `column "fob_bonus_base_pct" of relation "monthly_targets" does not exist` }];
    const result = await saveMonthlyTargets({ '3708': { tProdSales: 1, tFOBBonusBase: 0.01 } }, 2026, 12);
    expect(_upsertedBatches).toHaveLength(2);
    expect('fob_bonus_base_pct' in _upsertedBatches[0][0]).toBe(true);
    expect('fob_bonus_base_pct' in _upsertedBatches[1][0]).toBe(false);
    expect(result.saved).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('retries without a missing column reported via the PostgREST schema-cache phrasing ("find the \'X\' column")', async () => {
    _errorQueue = [{ message: `Could not find the 'labor_pct' column of 'monthly_targets' in the schema cache` }];
    const result = await saveMonthlyTargets({ '3708': { tLabor: 0.28 } }, 2026, 12);
    expect(_upsertedBatches).toHaveLength(2);
    expect('labor_pct' in _upsertedBatches[1][0]).toBe(false);
    expect(result.saved).toBe(1);
  });

  it('self-heals TWO simultaneously-missing columns in one save (the real 2026-10-02 shape — both labor_pct and fob_bonus_base_pct were absent at once)', async () => {
    _errorQueue = [
      { message: `Could not find the 'labor_pct' column of 'monthly_targets' in the schema cache` },
      { message: `Could not find the 'fob_bonus_base_pct' column of 'monthly_targets' in the schema cache` },
    ];
    const result = await saveMonthlyTargets({ '3708': { tLabor: 0.28, tFOBBonusBase: 0.01, tProdSales: 100 } }, 2026, 12);
    expect(_upsertedBatches).toHaveLength(3);
    expect('labor_pct' in _upsertedBatches[2][0]).toBe(false);
    expect('fob_bonus_base_pct' in _upsertedBatches[2][0]).toBe(false);
    expect('sales_proj' in _upsertedBatches[2][0]).toBe(true); // unrelated real column untouched
    expect(result.saved).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('still self-heals the original data_source case (regression guard — same shape dispatch #166/jan-mar already tests, generalized code path now)', async () => {
    _errorQueue = [{ message: `column "data_source" of relation "monthly_targets" does not exist` }];
    const result = await saveMonthlyTargets({ '3708': { tProdSales: 1 } }, 2026, 1);
    expect(_upsertedBatches).toHaveLength(2);
    expect('data_source' in _upsertedBatches[1][0]).toBe(false);
    expect(result.saved).toBe(1);
  });

  it('an unrelated error (permission denied, no column name) is NOT swallowed — no retry, real error returned', async () => {
    _errorQueue = [{ message: 'permission denied for table monthly_targets' }];
    const result = await saveMonthlyTargets({ '3708': { tProdSales: 1 } }, 2026, 1);
    expect(_upsertedBatches).toHaveLength(1); // no retry attempted
    expect(result.saved).toBe(0);
    expect(result.errors[0]).toMatch(/permission denied/);
  });

  it('a column error naming something NOT present in the row (can never self-heal) does not loop forever and returns the real error', async () => {
    _errorQueue = [
      { message: `column "nonexistent_junk" of relation "monthly_targets" does not exist` },
    ];
    const result = await saveMonthlyTargets({ '3708': { tProdSales: 1 } }, 2026, 1);
    expect(_upsertedBatches).toHaveLength(1); // 'nonexistent_junk' isn't a key on the row -> bails immediately
    expect(result.saved).toBe(0);
  });
});

function wbFromAOA(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
  }
  return wb;
}
const TARGETS_AOA = [
  ['Restaurant', 'Base Food %', 'Crew Labor %'],
  ['3708 - ARDMORE-BROADWAY', '21.0%', '23.0%'],
];

describe('mergeDS — stages the monthly upload instead of saving it (cards ...001/...007, supersedes the 2026-12-13 save-promise)', () => {
  it('stages the parsed month for a preview and sets no save promise (nothing reaches Supabase on parse)', () => {
    const wb = wbFromAOA([['Sheet1', TARGETS_AOA]]);
    const ds = mergeDS(buildDS([]), wb, 'projections', 'December 2026 - Restaurant Projections.xlsx', { canEditTargets: true });
    expect(ds._monthlyTargetsSavePromise).toBeUndefined();
    expect(_upsertedBatches).toHaveLength(0);
    expect(takeStagedTargetsUpload()).toEqual(expect.objectContaining({ kind: 'monthly', year: 2026, month: 12 }));
  });

  it('a genuine Supabase failure is still reported: the planned save returns the real error for the preview to show', async () => {
    _errorQueue = [{ message: 'permission denied for table monthly_targets' }];
    const result = await saveMonthlyTargetsPlanned([{ loc: '3708', cols: { sales_proj: 1 }, replacesSmart: false }], 2026, 12);
    expect(result.saved).toBe(0);
    expect(result.errors[0]).toMatch(/permission denied/);
  });

  it('no save promise is set when the period could not be detected at all (the _monthlyTargetsUndetected path, unchanged)', () => {
    const wb = wbFromAOA([['Sheet1', TARGETS_AOA]]);
    const ds = mergeDS(buildDS([]), wb, 'projections', 'Projections.xlsx', { canEditTargets: true }); // no date anywhere
    expect(ds._monthlyTargetsSavePromise).toBeUndefined();
    expect(ds._monthlyTargetsUndetected).toBeTruthy();
  });
});
