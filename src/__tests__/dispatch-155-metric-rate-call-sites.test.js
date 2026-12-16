// @ts-nocheck
// Dispatch #155 — extends dispatch #153's OEPE/R2P/TPPH completeness fix (metricRate, the Σ/Σ
// rollup with a metricAvg fallback -- see metric-source.js's own comment) to every OTHER call
// site whose range can genuinely include the current, still-open business day. Per CLAUDE.md's
// "would this verification still pass if the change were reverted?" rule, these tests exercise
// the REAL CONSUMER function (autoPopulateKPIs), not just
// metricRate/metricSumRatio in isolation -- a test that only imports the engine can't tell
// "converted" from "converted but the call site still reads metricAvg".
//
// Full per-call-site disposition (converted vs. left alone, and why) is in this dispatch's PR
// body -- this file covers the plain-function call sites; the React-component call sites
// (at-a-glance.js, signals.js, labor-tools.js, store-dash.js, attention-now.js) have their own
// render-based test files alongside this one.
import { describe, it, expect } from 'vitest';
import { autoPopulateKPIs } from '../engine/review-engine.js';

// ── review-engine.js: autoPopulateKPIs' oepeAvg/r2pAvg (dispatch #155) ─────────────────────────
// monthRange(m) always returns the FULL calendar month, not clipped to "so far" -- and `months`
// (review.kpis.months) covers all 12 months of the review year, so a review actively being built
// for the CURRENT, still-in-progress month passes a range that includes today's open business day.
describe('autoPopulateKPIs OEPE/R2P use the Σ/Σ rollup for the current, in-progress month (dispatch #155)', () => {
  function blankMonths() { const m = {}; for (let i = 1; i <= 12; i++) m[i] = {}; return m; }

  it('oepe/r2p diverge from mean-of-daily when the review covers the current month', () => {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth() + 1;
    // First-of-month "complete" day (5x weight via the loop below) vs. TODAY, an in-progress
    // day with a much lower transaction count but a plausible (not absurd) per-transaction rate
    // -- the exact completeness-artifact shape dispatch #153 measured live on store 3708.
    const mkFirst = (i) => ({
      loc: '3708', date: new Date(y, m - 1, i, 12),
      _dtTotal: 50000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 1000,   // 50s/day
      _fcServe: 20000000, _fcDrawer: 0, _fcCnt: 500,                    // 40s/day
    });
    const todayRow = {
      loc: '3708', date: new Date(y, m - 1, now.getDate(), 12),
      _dtTotal: 20000000, _dtStore: 0, _dtHeldTime: 0, _dtCars: 100,    // 200s -- in-progress artifact
      _fcServe: 15000000, _fcDrawer: 0, _fcCnt: 60,                     // 250s -- in-progress artifact
    };
    const days = [1, 2, 3, 4, 5].filter(d => d !== now.getDate()).slice(0, 5).map(mkFirst);
    const ds = { loaded: true, qsrActSummaryRows: [...days, todayRow] };
    const review = { loc: '3708', year: y, half: 'H1', role: 'GM', kpis: { months: blankMonths() } };
    const r = autoPopulateKPIs(review, ds);
    const mo = r.kpis.months[m];
    // Hand-computed Σ/Σ (5 complete days @ the rates above + 1 in-progress day):
    const sumOepe = (50000000 * days.length + 20000000) / (1000 * days.length + 100) / 1000;
    const sumR2p = (20000000 * days.length + 15000000) / (500 * days.length + 60) / 1000;
    const meanOepe = (50 * days.length + 200) / (days.length + 1);
    const meanR2p = (40 * days.length + 250) / (days.length + 1);
    expect(mo.oepe).toBeCloseTo(sumOepe, 4);
    expect(mo.oepe).not.toBeCloseTo(meanOepe, 1);
    expect(mo.r2p).toBeCloseTo(sumR2p, 4);
    expect(mo.r2p).not.toBeCloseTo(meanR2p, 1);
    // Sanity: the Σ/Σ figure sits closer to the 5 complete days' own rate (50s/40s) than the
    // flat mean does -- the in-progress day is being weighted by its actual (low) volume, not
    // averaged in as if it were a full, representative day.
    expect(Math.abs(mo.oepe - 50)).toBeLessThan(Math.abs(meanOepe - 50));
    expect(Math.abs(mo.r2p - 40)).toBeLessThan(Math.abs(meanR2p - 40));
  });
});

// The sage.js buildLaborSummary/buildOpsSummary half of this file was retired 2026-12-15 with the client-side
// SAGE prompt itself (those summaries were computed from the browser dataset and pasted into a client-built
// system prompt; the prompt is now built server-side -- memory/finding-sage-tool-scope-audit-2026-12-15.md).
// The live tools (query_daily_activity et al.) were never built on those summaries.
