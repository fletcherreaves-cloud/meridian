// @ts-nocheck
// Panel Readiness Triage 2026-12-13, Batch 3 (highest priority item) — the FOB EOM
// Troubleshooter's own UploadZone (fob-eom.js) only ever wrote a dropped file's parsed rows
// into local React state (`storeData`). It never called Supabase at all, for any of the 6 file
// types — a file dropped here looked like a successful upload ("✓ Loaded") but was pure session
// memory, gone on reload or a different device/tab. Reproduced by reading the pre-fix onLoad
// callback directly: it built `slot` and called setStoreData — no save-fn import, no Supabase
// call, anywhere in the file.
//
// On-Hand Inventory and Variance Stat are the only 2 of the 6 with a real Supabase table + a
// tested, auto-priority-protected save function (saveOnHandManual/saveVarianceManual, dispatch
// 2026-12-01) already wired into the general Data Manager upload path elsewhere in this app —
// this fix wires THIS panel's own drop zone to the same two functions. Contributors/Total P&L
// Cost (derived from qsr_fob only, no table of their own) and Inventory Summary/Inventory
// History (no manual-save function wired yet / no real parser yet) are unchanged by design —
// see maybeSaveManualFobEomUpload's own header comment in fob-eom.js.
//
// Tests the exported pure call-site functions directly (manualSaveRowsFor, which maps a parsed
// row onto the save functions' expected shape, and maybeSaveManualFobEomUpload, the exact
// function onLoad calls) rather than simulating a real .xlsx drop through FileReader/XLSX.read —
// same reasoning as dispatch-72-a2-fob-eom-period.test.js's header comment: this is a call-site
// wiring fix, not a parser fix, and these ARE the real functions onLoad invokes, not a parallel
// reimplementation, so a revert of the wiring fails these same tests.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const saveOnHandManual = vi.fn();
const saveVarianceManual = vi.fn();

vi.mock('../lib/supabase.js', () => ({
  loadQsrVarianceStat: () => Promise.resolve([]),
  loadQsrOnHand: () => Promise.resolve([]),
  loadQsrFob: () => Promise.resolve([]),
  loadQsrInventorySummary: () => Promise.resolve([]),
  saveOnHandManual: (...args) => saveOnHandManual(...args),
  saveVarianceManual: (...args) => saveVarianceManual(...args),
}));

const { manualSaveRowsFor, maybeSaveManualFobEomUpload } = await import('../views/fob-eom.js');

beforeEach(() => {
  saveOnHandManual.mockReset();
  saveVarianceManual.mockReset();
});

describe('manualSaveRowsFor', () => {
  it('attaches loc/period and renames desc -> descr, passing everything else through', () => {
    const rows = manualSaveRowsFor(
      [{ wrin: '12345', desc: 'BUN REG', cls: 'Food', cases: 10, onHandAmt: 150 }],
      '3708', '2026-11',
    );
    expect(rows).toEqual([{
      wrin: '12345', desc: 'BUN REG', cls: 'Food', cases: 10, onHandAmt: 150,
      loc: '3708', period: '2026-11', descr: 'BUN REG',
    }]);
  });

  it('an empty/null data array maps to an empty array, not a throw', () => {
    expect(manualSaveRowsFor(null, '3708', '2026-11')).toEqual([]);
    expect(manualSaveRowsFor([], '3708', '2026-11')).toEqual([]);
  });
});

describe('maybeSaveManualFobEomUpload', () => {
  it('calls saveOnHandManual with loc/period-tagged rows for type "onhand", and reports saving -> saved', async () => {
    saveOnHandManual.mockResolvedValue({ saved: 2, errors: [] });
    const statuses = [];
    const data = [{ wrin: '111', desc: 'A' }, { wrin: '222', desc: 'B' }];
    const p = maybeSaveManualFobEomUpload('onhand', '3708', data, '2026-11', (s, m) => statuses.push([s, m]));
    expect(statuses[0]).toEqual(['saving', undefined]);
    await p;
    expect(saveOnHandManual).toHaveBeenCalledTimes(1);
    expect(saveVarianceManual).not.toHaveBeenCalled();
    const [rows] = saveOnHandManual.mock.calls[0];
    expect(rows).toEqual([
      { wrin: '111', desc: 'A', loc: '3708', period: '2026-11', descr: 'A' },
      { wrin: '222', desc: 'B', loc: '3708', period: '2026-11', descr: 'B' },
    ]);
    expect(statuses[1][0]).toBe('saved');
    expect(statuses[1][1]).toMatch(/Saved 2 items? to Supabase for 2026-11/);
  });

  it('calls saveVarianceManual (not saveOnHandManual) for type "variance"', async () => {
    saveVarianceManual.mockResolvedValue({ saved: 1, errors: [] });
    const p = maybeSaveManualFobEomUpload('variance', '5183', [{ wrin: '77777', desc: 'KETCHUP' }], '2026-11', () => {});
    await p;
    expect(saveVarianceManual).toHaveBeenCalledTimes(1);
    expect(saveOnHandManual).not.toHaveBeenCalled();
  });

  it('surfaces skippedAutoProtected in the saved message so a real automated pull winning is visible, not silent', async () => {
    saveOnHandManual.mockResolvedValue({ saved: 1, errors: [], skippedAutoProtected: 1 });
    const statuses = [];
    await maybeSaveManualFobEomUpload('onhand', '3708', [{ wrin: '1' }, { wrin: '2' }], '2026-11', (s, m) => statuses.push([s, m]));
    expect(statuses[1][1]).toMatch(/1 left untouched — a real automated pull already covers it/);
  });

  it('reports status "error" (not "saved") when the save function returns errors', async () => {
    saveOnHandManual.mockResolvedValue({ saved: 0, errors: ['permission denied'] });
    const statuses = [];
    await maybeSaveManualFobEomUpload('onhand', '3708', [{ wrin: '1' }], '2026-11', (s, m) => statuses.push([s, m]));
    expect(statuses[1][0]).toBe('error');
    expect(statuses[1][1]).toMatch(/permission denied/);
  });

  it('reports status "error" when the save function rejects, and re-throws (never swallowed silently)', async () => {
    saveOnHandManual.mockRejectedValue(new Error('network down'));
    const statuses = [];
    await expect(
      maybeSaveManualFobEomUpload('onhand', '3708', [{ wrin: '1' }], '2026-11', (s, m) => statuses.push([s, m]))
    ).rejects.toThrow('network down');
    expect(statuses[1]).toEqual(['error', 'network down']);
  });

  it('is a no-op (returns null, no save-fn call) for a store number the filename could not parse ("unknown")', () => {
    const result = maybeSaveManualFobEomUpload('onhand', 'unknown', [{ wrin: '1' }], '2026-11', () => {});
    expect(result).toBeNull();
    expect(saveOnHandManual).not.toHaveBeenCalled();
  });

  it('is a no-op for every file type that has no manual-save function wired (contributors/summary/pl/history) -- unchanged, by design, not a gap', () => {
    for (const type of ['contributors', 'summary', 'pl', 'history']) {
      expect(maybeSaveManualFobEomUpload(type, '3708', [{ wrin: '1' }], '2026-11', () => {})).toBeNull();
    }
    expect(saveOnHandManual).not.toHaveBeenCalled();
    expect(saveVarianceManual).not.toHaveBeenCalled();
  });

  it('is a no-op for an empty or null parsed-data array (nothing to save, not an error)', () => {
    expect(maybeSaveManualFobEomUpload('onhand', '3708', [], '2026-11', () => {})).toBeNull();
    expect(maybeSaveManualFobEomUpload('onhand', '3708', null, '2026-11', () => {})).toBeNull();
    expect(saveOnHandManual).not.toHaveBeenCalled();
  });
});
