// @vitest-environment happy-dom
// @ts-nocheck
// Patch Heatmap "27 critical" audit (2026-12-15) — measured live against production:
// pipeline.js's buildStore() computed store.pSales/store.pLY (the Patch Heatmap's ONLY input
// for its "Sales" dimension, via storeDimensions()/patchDimensions() in views/patch-heatmap.js)
// by reading ds.laborRows/ds.laborByLoc DIRECTLY — the manual-upload-only Labor Report table —
// with no call into the shared auto-first resolvers (engine/metric-source.js, engine/vs-ly.js)
// every other vs-LY consumer in the app already goes through. A standing-rule violation
// (CLAUDE.md "Source data through the shared helpers — never filter raw rows for a metric or a
// vs-LY in a panel"), and buildBrief's own SALES DECLINE finding a few lines above already
// worked around it by building its own correctly-sourced `sl` via matchedVsLY rather than
// trusting the pSales/pLY passed into it — without ever fixing the source those two params
// come from.
//
// MEASURED live 2026-12-15 (service-role Supabase read against `labor_rows`): the table has
// had no organic upload since 2026-11-30, and the only rows inside a typical current 28-day
// window are a 2026-12-06/2026-12-10 bulk backfill covering just 2 of the 28 days per store
// (Nov 19 + Nov 21, uploaded_at both in December — a backfill artifact, not a daily manual
// upload). Recomputing the OLD algorithm against that real data for all 24 real stores with
// any matched day gave Sales pct ranging -11.6% to +16.6% (bandFromGap/badAt=27 -> clean/watch
// only, never critical) — so this defect, while real, does NOT by itself explain a uniform
// "27 critical" reading; it DOES mean the dimension was running off ~2 stale days instead of a
// real trailing 28, silently understating real coverage for every store.
//
// Fix: route pSales/pLY through the SAME matchedVsLY() call (engine/vs-ly.js) buildBrief's own
// sibling SALES DECLINE finding already uses with an identical cut4/now4 window, instead of a
// hand-rolled ds.laborRows-only loop. matchedVsLY's own auto-first chain (qsrActSummaryRows —
// which already carries the dar_rows live manual-DAR fallback via the 2026-12-14
// withDarAutoFallback fix — then laborRows, then salesLedgerRows) gives every real store
// close to full 28-day coverage instead of 2 stale days, and preserves the exact matched-day-
// only semantics (a day counts on both sides only when both have real data) the removed code
// implemented by hand.
import { describe, it, expect } from 'vitest';
import { buildStore } from '../engine/pipeline.js';
import { storeDimensions } from '../views/patch-heatmap.js';

const LOC = '10422'; // a real store id (Atoka), used elsewhere in this suite for sales-decline tests
const t = { tFOBTarget: null }; // no FOB/Labor/Speed inputs — isolate the Sales dimension only

function dayRow(date, sales, extra = {}) {
  return { loc: LOC, date, sales, ...extra };
}

describe('buildStore pSales/pLY — now sourced auto-first (vs-ly.js), not raw ds.laborRows', () => {
  it('REGRESSION: a store whose ONLY current-window data lives in the auto stream (qsrActSummaryRows), ' +
     'with ds.laborRows empty for the window, still gets a real Sales dimension — ' +
     'this would read as "no data" (Sales excluded) on the OLD raw-laborRows-only code', () => {
    const today = new Date();
    const rows = [];
    for (let i = 1; i <= 28; i++) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      // Real auto DAR row: current sales + the row's own same-date LY field (lySales), exactly
      // the shape qsrActSummaryRows carries (ly_sales -> lySales).
      rows.push(dayRow(d, 10000, { lySales: 10000 }));
    }
    const ds = { loaded: true, laborRows: [], laborByLoc: {}, qsrActSummaryRows: rows, salesLedgerRows: [] };
    const store = buildStore(LOC, ds, { targets: { [LOC]: t } });

    expect(store.pSales).toBeGreaterThan(0);
    expect(store.pLY).toBeGreaterThan(0);
    const dims = storeDimensions(store, null);
    const sales = dims.find(d => d.label === 'Sales');
    expect(sales).toBeTruthy();
    expect(sales.band).toBeGreaterThanOrEqual(99); // flat vs LY -> clean, not "unknown"/excluded
  });

  it('a store with ONLY a sparse 2-day manual-upload backfill (the measured production shape) ' +
     'no longer silently limits coverage to those 2 days once an auto stream also has data', () => {
    const today = new Date();
    // Sparse manual backfill: 2 real days deep in the window, both roughly flat vs LY.
    const laborRows = [
      { loc: LOC, date: new Date(new Date(today).setDate(today.getDate() - 20)), sales: 20000 },
      { loc: LOC, date: new Date(new Date(today).setDate(today.getDate() - 18)), sales: 20000 },
    ];
    // The OLD code's own LY lookup needs a matching row 364 days earlier for each of those 2
    // days -- give it one so the OLD path has a fair, non-degenerate comparison to measure
    // against (this is what made the old code read a REAL, if thin, pct at all in production).
    const d1 = new Date(laborRows[0].date); d1.setDate(d1.getDate() - 364);
    const d2 = new Date(laborRows[1].date); d2.setDate(d2.getDate() - 364);
    laborRows.push({ loc: LOC, date: d1, sales: 20000 });
    laborRows.push({ loc: LOC, date: d2, sales: 20000 });

    // Real auto coverage for the WHOLE window, each day's own lySales set too.
    const autoRows = [];
    for (let i = 0; i < 28; i++) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      autoRows.push(dayRow(d, 10000, { lySales: 10000 }));
    }

    const dsOld = { loaded: true, laborRows, laborByLoc: { [LOC]: laborRows }, qsrActSummaryRows: [], salesLedgerRows: [] };
    const dsNew = { loaded: true, laborRows, laborByLoc: { [LOC]: laborRows }, qsrActSummaryRows: autoRows, salesLedgerRows: [] };

    const storeOld = buildStore(LOC, dsOld, { targets: { [LOC]: t } }); // auto stream empty -> only the 2-day backfill resolves
    const storeNew = buildStore(LOC, dsNew, { targets: { [LOC]: t } }); // auto stream present -> full window resolves

    // Both compute SOME matched-day total (laborRows alone is a valid leg of matchedVsLY too —
    // behavior-preserving for a labor-only ds), but the one with real auto coverage spans far
    // more of the 28-day window, not just the 2 manually-backfilled days.
    expect(storeOld.pSales).toBeGreaterThan(0);
    expect(storeNew.pSales).toBeGreaterThan(storeOld.pSales);
  });

  it('matched-day-only semantics are PRESERVED: a current-year day with no last-year match ' +
     'contributes to neither pSales nor pLY', () => {
    const today = new Date();
    const d0 = new Date(today); d0.setDate(d0.getDate() - 5);
    // One real current day, deliberately with NO lySales field and NO row 364 days back.
    const rows = [dayRow(d0, 12345)];
    const ds = { loaded: true, laborRows: [], laborByLoc: {}, qsrActSummaryRows: rows, salesLedgerRows: [] };
    const store = buildStore(LOC, ds, { targets: { [LOC]: t } });
    expect(store.pSales).toBe(0);
    expect(store.pLY).toBe(0);
    // Sales dimension must be EXCLUDED (not scored as good or bad), per storeDimensions()'s own
    // `store.pSales > 0 && store.pLY > 0` gate.
    const dims = storeDimensions(store, null);
    expect(dims.find(d => d.label === 'Sales')).toBeFalsy();
  });

  it('no data loaded (ds.loaded=false) still falls back to the seeded-demo path, unchanged', () => {
    const store = buildStore(LOC, null, { targets: { [LOC]: t } });
    // Demo path is deterministic (seeded PRNG keyed off the loc string) -- just assert it runs
    // without throwing and produces a plausible positive pair, same contract as before this fix.
    expect(store.pSales).toBeGreaterThan(0);
    expect(store.pLY).toBeGreaterThan(0);
  });
});
