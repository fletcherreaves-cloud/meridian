// @ts-nocheck
// Period-Total Scoreboard headless re-run (owner-approved next step after the Saucier-station
// finding that model_assignments was stuck on the 2026-07-25/08-08 result with zero
// periodTotal:true entries). Covers scripts/period-total-scoreboard-run.mjs's pure,
// Supabase-free functions — same "no network mocking needed" posture as
// dispatch-di-calibration-automation-2026-11-09.test.js's own coverage of that script's pure
// selectStoresToCalibrate. The script's I/O (Supabase loaders, runPeriodTotalBacktest itself,
// the user_settings reads/writes) is exercised live by running the script, not here — see the
// Mise reports for those runs' actual output.
import { describe, it, expect } from 'vitest';
import { previewPeriodTotalWinners, compareToBaseline, computeAppliedModelAssignments } from '../../scripts/period-total-scoreboard-run.mjs';

function fakeResult(perStore, extra = {}) {
  return { perStore, winnerCounts: {}, storesScored: Object.keys(perStore).length, medianSimpleMape: null, medianBestEngMape: null, periodDays: 28, folds: 6, ...extra };
}

describe('previewPeriodTotalWinners — read-only diff, mirrors applyPeriodTotalWinners logic', () => {
  it('returns an all-zero shape for a null/empty result instead of throwing', () => {
    expect(previewPeriodTotalWinners(null, {})).toEqual({ wouldApply: 0, flips: [], unchanged: 0, manualOverridesPreserved: 0 });
    expect(previewPeriodTotalWinners({}, {})).toEqual({ wouldApply: 0, flips: [], unchanged: 0, manualOverridesPreserved: 0 });
  });

  it('flags a flip when the winner differs from the current (backtested) assignment', () => {
    const result = fakeResult({
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 2.3 } } },
    });
    const current = { '3708': { monthly: { model: 'dow', backtestDate: '2026-08-08' }, yearly: { model: 'dow', backtestDate: '2026-08-08' } } };
    const preview = previewPeriodTotalWinners(result, current);
    expect(preview.wouldApply).toBe(2); // monthly + yearly
    expect(preview.flips).toHaveLength(2);
    expect(preview.flips.find(f => f.hz === 'monthly')).toMatchObject({ loc: '3708', from: 'dow', to: 'ae', mape: 2.3 });
    expect(preview.unchanged).toBe(0);
  });

  it('counts "unchanged" when the fresh winner already matches the current model', () => {
    const result = fakeResult({ '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 2.1 } } } });
    const current = { '3708': { monthly: { model: 'ae', backtestDate: '2026-08-08' }, yearly: { model: 'ae', backtestDate: '2026-08-08' } } };
    const preview = previewPeriodTotalWinners(result, current);
    expect(preview.flips).toHaveLength(0);
    expect(preview.unchanged).toBe(2);
  });

  it('preserves a manual override (no backtestDate) — never counted as a flip or applied', () => {
    const result = fakeResult({ '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 2.1 } } } });
    const current = { '3708': { monthly: { model: 'ewma' /* no backtestDate = deliberate manual override */ }, yearly: { model: 'ae', backtestDate: '2026-08-08' } } };
    const preview = previewPeriodTotalWinners(result, current);
    expect(preview.manualOverridesPreserved).toBe(1);
    expect(preview.flips.find(f => f.hz === 'monthly')).toBeUndefined();
    expect(preview.wouldApply).toBe(1); // only yearly counted
  });

  it('falls back to DEFAULT_MODEL_ASSIGNMENTS then "dow" when a store has no current entry at all', () => {
    const result = fakeResult({ '3708': { storeName: 'Ardmore-Broadway', winner: 'di', perModel: { di: { mape: 3.0 } } } });
    // 3708's real DEFAULT_MODEL_ASSIGNMENTS monthly model is 'di' (constants.js) — so this
    // should land as unchanged, not a flip, proving the fallback chain is actually consulted.
    const preview = previewPeriodTotalWinners(result, {});
    expect(preview.flips.find(f => f.hz === 'monthly')).toBeUndefined();
  });

  it('a store with no winner at all contributes nothing', () => {
    const result = fakeResult({ '3708': { storeName: 'Ardmore-Broadway', winner: null, perModel: {} } });
    const preview = previewPeriodTotalWinners(result, {});
    expect(preview.wouldApply).toBe(0);
    expect(preview.flips).toEqual([]);
  });

  it('only touches monthly/yearly by default — weekly is never part of the preview', () => {
    const result = fakeResult({ '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 2.1 } } } });
    const current = { '3708': { weekly: { model: 'simple', backtestDate: '2026-08-08' } } };
    const preview = previewPeriodTotalWinners(result, current);
    // weekly isn't in the default horizons list, so it falls back to DEFAULT_MODEL_ASSIGNMENTS
    // for monthly/yearly only — weekly's own 'simple' entry is never read or flagged.
    expect(preview.flips.every(f => f.hz !== 'weekly')).toBe(true);
  });
});

describe('computeAppliedModelAssignments — the real APPLY logic, mirrors applyPeriodTotalWinners exactly but writes nothing and touches no localStorage', () => {
  it('writes periodTotal:true + backtestDate + a formatted ref string onto the winning model', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: {
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 1.1 } } },
    } };
    const current = { '3708': { monthly: { model: 'dow', backtestDate: '2026-08-08' }, yearly: { model: 'dow', backtestDate: '2026-08-08' } } };
    const { merged, applied, changes } = computeAppliedModelAssignments(result, current);
    expect(applied).toBe(2);
    expect(changes).toHaveLength(2);
    expect(merged['3708'].monthly).toMatchObject({ model: 'ae', mape: 1.1, backtestDate: '2026-12-04', periodTotal: true });
    expect(merged['3708'].monthly.ref).toBe('📊 Period-total 2026-12-04: AE 1.10% (6×28d totals)');
  });

  it('never mutates its input currentAssignments object (pure)', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: {
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 1.1 } } },
    } };
    const current = { '3708': { monthly: { model: 'dow', backtestDate: '2026-08-08' } } };
    const snapshot = JSON.parse(JSON.stringify(current));
    computeAppliedModelAssignments(result, current);
    expect(current).toEqual(snapshot);
  });

  it('never touches weekly — a store with a weekly entry keeps it byte-identical', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: {
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 1.1 } } },
    } };
    const current = { '3708': { weekly: { model: 'simple', backtestDate: '2026-08-08', ref: 'keep me' } } };
    const { merged } = computeAppliedModelAssignments(result, current);
    expect(merged['3708'].weekly).toEqual(current['3708'].weekly);
  });

  it('leaves a manual override (no backtestDate) completely untouched — not counted, not overwritten', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: {
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 1.1 } } },
    } };
    const current = { '3708': { monthly: { model: 'ewma', ref: 'manual pick' }, yearly: { model: 'ae', backtestDate: '2026-08-08' } } };
    const { merged, applied, changes } = computeAppliedModelAssignments(result, current);
    expect(merged['3708'].monthly).toEqual(current['3708'].monthly); // untouched
    expect(applied).toBe(1); // only yearly
    expect(changes.find(c => c.hz === 'monthly')).toBeUndefined();
  });

  it('other stores in currentAssignments not present in this result are passed through unchanged', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: {
      '3708': { storeName: 'Ardmore-Broadway', winner: 'ae', perModel: { ae: { mape: 1.1 } } },
    } };
    const current = { '3708': {}, '5183': { monthly: { model: 'ae', backtestDate: '2026-08-08' } } };
    const { merged } = computeAppliedModelAssignments(result, current);
    expect(merged['5183']).toEqual(current['5183']);
  });

  it('a result with zero winners anywhere applies nothing and returns the map unchanged in content', () => {
    const result = { runDate: '2026-12-04', folds: 6, periodDays: 28, perStore: { '3708': { storeName: 'x', winner: null, perModel: {} } } };
    const current = { '3708': { monthly: { model: 'dow', backtestDate: '2026-08-08' } } };
    const { merged, applied, changes } = computeAppliedModelAssignments(result, current);
    expect(applied).toBe(0);
    expect(changes).toEqual([]);
    expect(merged).toEqual(current);
  });
});

describe('compareToBaseline — pure comparison against the named July 2026-07-25 production run', () => {
  const baseline = { storesScored: 27, winnerCounts: { ae: 23, ewma: 4, simple: 0, dow: 0, di: 0 }, medianSimpleMape: 4.5, medianBestEngMape: 2.7 };

  it('reports a positive storesScoredDelta when more stores score than the baseline', () => {
    const cmp = compareToBaseline({ storesScored: 28, winnerCounts: { ae: 24, ewma: 4 }, medianSimpleMape: 4.3, medianBestEngMape: 2.6 }, baseline);
    expect(cmp.storesScoredDelta).toBe(1);
  });

  it('carries both now/baseline counts for every model seen in either run, including one newly absent', () => {
    const cmp = compareToBaseline({ storesScored: 27, winnerCounts: { ae: 27 }, medianSimpleMape: 4.0, medianBestEngMape: 2.5 }, baseline);
    expect(cmp.winnerCounts.ae).toEqual({ now: 27, baseline: 23 });
    // ewma won 4 stores in the baseline but 0 here — must still be reported, not dropped.
    expect(cmp.winnerCounts.ewma).toEqual({ now: 0, baseline: 4 });
  });

  it('carries median MAPEs through unchanged for direct comparison', () => {
    const cmp = compareToBaseline({ storesScored: 27, winnerCounts: {}, medianSimpleMape: 4.5, medianBestEngMape: 2.7 }, baseline);
    expect(cmp.medianSimpleMape).toEqual({ now: 4.5, baseline: 4.5 });
    expect(cmp.medianBestEngMape).toEqual({ now: 2.7, baseline: 2.7 });
  });
});
