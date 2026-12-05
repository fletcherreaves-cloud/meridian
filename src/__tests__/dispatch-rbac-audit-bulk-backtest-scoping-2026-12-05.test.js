// @ts-nocheck
// RBAC panel-readiness audit finding (2026-12-05, forecasting/planning batch): the Model
// Assignment bulk backtest (ModelAssignmentPanel -> runModelAssignmentBacktest) and the Dialed
// In "Calibrate All" (DialedInPanel.runAll) both iterated every store in the company
// (Object.keys(STORE_NAMES) / ds.storeIds) regardless of the caller's own RLS/View-As-Role
// scoped `stores` prop. Both are gated only by `analytics.forecasting`, which is `true` for
// Patch-tier area_supervisor and District-tier om -- so either could trigger a bulk write
// (model-assignment winners, DI calibration) that overwrote live data for stores entirely
// outside their own accessible_locs. Fixed by threading a `locs` param through
// runModelAssignmentBacktest (ModelAssignmentPanel derives it from its `stores` prop, same
// DARDaypartPanel precedent from the 2026-11-11 View-As-Role audit) and deriving DialedInPanel's
// `runAll` loc list from its own `stores` prop instead of `ds.storeIds`.
//
// This test proves the real engine function's scoping contract directly -- not a reimplemented
// stand-in -- so a revert of the `locs` param (falling back to the full-company default
// unconditionally) would make the second assertion fail.
import { describe, it, expect } from 'vitest';
import { runModelAssignmentBacktest } from '../engine/backtest.js';

function fakeRow(loc, dateStr, sales) {
  return { loc, date: new Date(dateStr + 'T00:00:00'), sales, projSales: sales };
}

function buildDs(locs) {
  const laborRows = [];
  for (const loc of locs) {
    // Enough daily rows to exercise the loop without erroring; real statistical validity isn't
    // the point of this test -- the scoping contract (which locs get an entry at all) is.
    for (let i = 0; i < 40; i++) {
      const d = new Date(Date.now() - (40 - i) * 86400000).toISOString().slice(0, 10);
      laborRows.push(fakeRow(loc, d, 1000 + i));
    }
  }
  return { laborRows };
}

describe('runModelAssignmentBacktest locs scoping (dispatch 2026-12-05)', () => {
  it('only backtests the stores passed in `locs`, not every store with rows in ds', async () => {
    const ds = buildDs(['1111', '2222']); // ds has rows for BOTH stores
    const result = await runModelAssignmentBacktest(ds, {}, {}, () => {}, ['1111']); // caller scoped to ONE
    expect(result).toBeTruthy();
    const keys = Object.keys(result.results);
    expect(keys).toEqual(['1111']);
    expect(keys).not.toContain('2222');
  });

  it('onProgress reports storesTotal matching the scoped locs count, not the full dataset', async () => {
    const ds = buildDs(['1111', '2222', '3333']);
    const totals = [];
    await runModelAssignmentBacktest(ds, {}, {}, (info) => totals.push(info.storesTotal), ['1111', '2222']);
    expect(totals.length).toBeGreaterThan(0);
    expect(totals.every(t => t === 2)).toBe(true);
  });

  it('falls back to the full company when `locs` is omitted (back-compat, no silent behavior change for an untouched caller)', async () => {
    const ds = buildDs(['1111']);
    const result = await runModelAssignmentBacktest(ds, {}, {});
    // Every real store in STORE_NAMES gets an entry, not just the one with rows in `ds` --
    // this is the pre-existing (unscoped) behavior, preserved for any caller not yet updated.
    expect(Object.keys(result.results).length).toBeGreaterThan(1);
  });
});
