// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:data-sourcing] 2026-12-15 — re-verified (from scratch, in a fresh container; the
// original run that found these never pushed — see this PR's body) 4 data-sourcing findings
// against the LIVE code and fixed each one:
//
//   1. Projections' PreForecastBrief ("📋 Brief & Refresh") read ds.laborRows/ds.opsRows/
//      ds.ctrlRows DIRECTLY (manual-upload tables, empty district-wide since the DAR/cash-sheet
//      compliance pause, ~2026-08) for its Sales-Trend strip and Ops-Snapshot tiles, instead of
//      the auto-first shared helpers (matchedVsLY/autoFirstTotal from vs-ly.js, metricRate from
//      metric-source.js) every other panel already uses.
//   2. Above-Store One-Pager's per-store drilldown rows used metricAvg (mean-of-daily) for
//      TPPH/OEPE/R2P while the panel's own headline cards use metricRate (Σ/Σ) for the same
//      keys — a drilldown row could disagree with the headline number directly above it. The
//      Controls (and, found independently of the original description, Voice) drilldown rows
//      also read the narrower `ds` while their own headline cards read the widened `effectiveDs`.
//   3. fob-reference.js's 'tpphTarget' metric used metricAvg while its sibling 'crewLaborPct'
//      (right above it) already used metricRate — the one remaining ratio-capable metric in that
//      report still on the flat mean.
//   4. performance-calculator.js seeded its OEPE/TPPH (and, same class, Avg Check) slider
//      starting points from metricAvg instead of metricRate.
//
// Per CLAUDE.md's "would this verification still pass if the change were reverted?" rule, every
// test below renders/calls the REAL consumer (the component or the exported engine function),
// not metricRate/metricAvg in isolation — each is built so reverting its one fix makes the
// assertion fail.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { lastClosedBusinessDay, addD } from '../utils/date.js';
import { STORE_NAMES, sName } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/sage-client.js', () => ({
  callSageOnce: vi.fn(),
  callSageStream: vi.fn(),
}));

// ── 1. Projections' PreForecastBrief ("📋 Brief & Refresh") ─────────────────────────────────────
describe('PreForecastBrief ("Brief & Refresh") sources Sales Trend / OEPE / TPPH / Labor % auto-first, not raw manual tables (2026-12-15)', () => {
  let container, root;
  beforeEach(() => { vi.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('shows a real Sales Trend %, OEPE, TPPH and Labor % even though laborRows/opsRows/ctrlRows (the manual tables) are all empty', async () => {
    const { PreForecastBrief } = await import('../features/projections.js');

    const lastClosed = lastClosedBusinessDay(new Date());
    const LOC = '3708';
    // 35 days of real auto-pulled data (qsrActSummaryRows: the DAR) + glimpseRows (laborPct) —
    // the manual tables (laborRows/opsRows/ctrlRows) stay EMPTY, simulating the real district-
    // wide state since the compliance pause. Every day: sales $10,000 vs a same-date LY of
    // $9,000 (DAR's own real lySales leg, no separate LY-dated row needed), gc 500 / actHrs 100
    // (tpph = 5.0 via the gc/actHrs derive), oepe 140s direct.
    const qsrActSummaryRows = [];
    for (let i = 0; i <= 34; i++) {
      qsrActSummaryRows.push({
        loc: LOC, date: addD(lastClosed, -i),
        sales: 10000, lySales: 9000, oepe: 140, gc: 500, actHrs: 100,
      });
    }
    const glimpseRows = [];
    for (let i = 0; i <= 13; i++) {
      glimpseRows.push({ loc: LOC, date: addD(lastClosed, -i), laborPct: 0.24 });
    }
    const ds = {
      loaded: true, laborRows: [], opsRows: [], ctrlRows: [],
      qsrActSummaryRows, glimpseRows, salesLedgerRows: [],
    };

    await act(async () => {
      root.render(React.createElement(PreForecastBrief, {
        stores: [{ loc: LOC }], ds, settings: {}, userEvents: {},
        weekStart: '2027-01-06', projPeriod: 'week', lockedProjections: {},
        onRun: () => {}, onClose: () => {},
      }));
    });

    const text = container.textContent;
    // Before the fix: filtering ds.laborRows directly (empty) meant `actual` was always 0, no
    // trendWeeks were pushed, avgVsLY stayed null, and this line never rendered at all.
    expect(text).toContain('District is running +11.11% vs LY');
    // Before the fix: ds.opsRows/ds.ctrlRows (also empty) meant avgOEPE/avgTPPH/avgLaborPct were
    // all null, rendering '—' for all three Operations Snapshot tiles.
    expect(text).toContain('140s');   // OEPE
    expect(text).toContain('5.00');   // TPPH (Σgc/Σhrs = 500/100)
    expect(text).toContain('24.00%'); // Labor % (direct glimpseRows field, auto-first chain)
    expect(text).not.toMatch(/OEPE[\s\S]{0,40}—/);
  });

  it('"Generate Summary" sends real data points to SAGE, not "Data pending", from the same auto-first data', async () => {
    const { callSageOnce } = await import('../lib/sage-client.js');
    callSageOnce.mockResolvedValue('District sales are tracking up.');
    const { PreForecastBrief } = await import('../features/projections.js');

    const lastClosed = lastClosedBusinessDay(new Date());
    const LOC = '3708';
    const qsrActSummaryRows = [];
    for (let i = 0; i <= 34; i++) {
      qsrActSummaryRows.push({ loc: LOC, date: addD(lastClosed, -i), sales: 10000, lySales: 9000, oepe: 140, gc: 500, actHrs: 100 });
    }
    const ds = { loaded: true, laborRows: [], opsRows: [], ctrlRows: [], qsrActSummaryRows, glimpseRows: [], salesLedgerRows: [] };

    await act(async () => {
      root.render(React.createElement(PreForecastBrief, {
        stores: [{ loc: LOC }], ds, settings: {}, userEvents: {},
        weekStart: '2027-01-06', projPeriod: 'week', lockedProjections: {},
        onRun: () => {}, onClose: () => {},
      }));
    });
    const genBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Summary'));
    expect(genBtn).toBeTruthy();
    await act(async () => { genBtn.click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(callSageOnce).toHaveBeenCalledTimes(1);
    const prompt = callSageOnce.mock.calls[0][0][0].content;
    expect(prompt).toContain('+11.1%');
    expect(prompt).toContain('140s');
    expect(prompt).not.toContain('Data pending');
  });
});

// ── 3. fob-reference.js's 'tpphTarget' ──────────────────────────────────────────────────────────
describe("fob-reference.js's resolveMetricForRange('tpphTarget') uses metricRate (Σ/Σ), not metricAvg (2026-12-15)", () => {
  it('diverges from the flat mean-of-daily-rates when the window has a low-volume day mixed with high-volume ones', async () => {
    const { resolveMetricForRange } = await import('../engine/fob-reference.js');
    const LOC = '3708';
    const s = new Date('2026-06-01T12:00:00Z');
    const rows = [];
    // 5 "normal" days at tpph=5 (gc=500/actHrs=100), 1 thin day at tpph=15 (gc=15/actHrs=1) —
    // no direct `tpph` field, so both metricAvg and metricRate resolve it via the SAME gc/actHrs
    // derive (metricAvg = mean of each day's own derived rate; metricRate/metricSumRatio = Σgc÷Σhrs).
    for (let i = 0; i < 5; i++) rows.push({ loc: LOC, date: new Date(s.getTime() + i * 86400000), gc: 500, actHrs: 100 });
    rows.push({ loc: LOC, date: new Date(s.getTime() + 5 * 86400000), gc: 15, actHrs: 1 });
    const ds = { loaded: true, qsrActSummaryRows: rows };
    const range = { s, e: new Date(s.getTime() + 5 * 86400000) };

    const sumRatio = (500 * 5 + 15) / (100 * 5 + 1);   // 2515/501 ≈ 5.0200
    const flatMean = (5 * 5 + 15) / 6;                 // ≈ 6.6667

    const v = resolveMetricForRange(ds, LOC, 'tpphTarget', range);
    expect(v).toBeCloseTo(sumRatio, 3);
    // The pre-fix metricAvg value is far enough away (6.67 vs 5.02) that toBeCloseTo at a loose
    // precision would still fail — this is the "fails on revert" check for finding #3.
    expect(v).not.toBeCloseTo(flatMean, 1);
  });
});

// ── 4. performance-calculator.js's baseline OEPE/TPPH slider seeds ────────────────────────────
describe('PerformanceCalculatorSection seeds OEPE/TPPH baseline from metricRate (Σ/Σ), not metricAvg (2026-12-15)', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('TPPH "was" baseline reflects Σgc/Σhrs over the 6-week window, not the flat mean of 5 full days + 1 thin day', async () => {
    const { PerformanceCalculatorSection } = await import('../views/performance-calculator.js');
    const { lastClosedBusinessDay: lcb } = await import('../engine/swing-feed.js');
    const LOCS = Object.keys(STORE_NAMES).sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b]));
    const LOC = LOCS[0]; // matches the component's own default selLoc

    const lastClosed = lcb();
    const rows = [];
    for (let i = 0; i < 5; i++) rows.push({ loc: LOC, date: addD(lastClosed, -i), gc: 500, actHrs: 100 }); // tpph=5
    rows.push({ loc: LOC, date: addD(lastClosed, -5), gc: 15, actHrs: 1 }); // tpph=15, thin day
    const ds = { loaded: true, qsrActSummaryRows: rows };

    await act(async () => {
      root.render(React.createElement(PerformanceCalculatorSection, { ds }));
    });

    const sumRatio = (500 * 5 + 15) / (100 * 5 + 1); // ≈5.02
    const flatMean = (5 * 5 + 15) / 6;               // ≈6.67
    const text = container.textContent;
    expect(text).toContain('was ' + sumRatio.toFixed(2));
    expect(text).not.toContain('was ' + flatMean.toFixed(2));
  });
});

// ── 2. Above-Store One-Pager drilldown rows (TPPH) match the headline (metricRate, not metricAvg) ──
describe('AboveStoreOnePager Labor drilldown TPPH matches the headline figure (metricRate, not metricAvg) (2026-12-15)', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('a thin-volume day mixed with 5 normal days: drilldown TPPH cell reads the Σ/Σ value, not the flat mean', async () => {
    const { AboveStoreOnePager } = await import('../views/above-store-onepager.js');
    const LOC = '6178'; // real FL store (Chipley) — scope:'fl' has 7 FL stores, only this one carries data
    const S = '2026-06-01', E = '2026-06-06';
    const rows = [];
    for (let i = 0; i < 5; i++) rows.push({ loc: LOC, date: new Date(`2026-06-0${i + 1}T12:00:00`), gc: 500, actHrs: 100 }); // tpph=5
    rows.push({ loc: LOC, date: new Date('2026-06-06T12:00:00'), gc: 15, actHrs: 1 }); // tpph=15, thin day
    const ds = { loaded: true, qsrActSummaryRows: rows, laborRows: [], ctrlRows: [], glimpseRows: [], qsrFobRows: [] };

    await act(async () => {
      root.render(React.createElement(AboveStoreOnePager, {
        ds, settings: {}, userEvents: {}, eventImpact: {}, onClose: () => {},
        initialScope: 'fl', initialPeriod: 'custom', initialCustomRange: { s: S, e: E },
        initialPanels: ['labor'],
      }));
    });
    // Let the background widen-fetch (real supabase.js, network unreachable in this sandbox —
    // caught and no-op, same pattern as the existing dispatch-158/dispatch-onepager-vsly tests)
    // settle before reading the DOM.
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });

    const labelDiv = [...container.querySelectorAll('div')].find(el => el.getAttribute('title') === 'Show per-store breakdown' && el.textContent.includes('Labor'));
    expect(labelDiv, 'Labor section drilldown toggle not found').toBeTruthy();
    await act(async () => { labelDiv.click(); });

    const storeName = sName(LOC) || LOC;
    const row = [...container.querySelectorAll('tr')].find(tr => tr.textContent.includes(storeName) && tr.querySelectorAll('td').length >= 3);
    expect(row, 'drilldown row for ' + storeName + ' not found').toBeTruthy();
    const tpphCell = row.querySelectorAll('td')[2].textContent; // [Store, Labor %, TPPH]

    const sumRatio = (500 * 5 + 15) / (100 * 5 + 1); // ≈5.02 → fmtV 'n' rounds to 1dp → "5"
    const flatMean = (5 * 5 + 15) / 6;               // ≈6.67 → "6.7"
    const expected = (Math.round(sumRatio * 10) / 10).toString();
    const wrongIfReverted = (Math.round(flatMean * 10) / 10).toString();
    expect(tpphCell).toBe(expected);
    expect(tpphCell).not.toBe(wrongIfReverted);
  });
});
