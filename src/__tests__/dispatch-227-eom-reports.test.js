// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch #227 — three new report tabs folded into the Inventory Control hub
// (EOMDashboardPanel, src/views/eom-dashboard.js): "Missing Items" (Report 1), "Team Snapshot"
// (Report 2), "Recount Impact" (Report 3).
//
// Per this repo's "would this verification still pass if reverted?" standing rule (CLAUDE.md),
// these render the REAL EOMDashboardPanel -> {EOMMissingItemsReportPanel,EOMTeamSnapshotPanel,
// EOMRecountImpactPanel} chain via the actual tab-click path — not an isolated import of the new
// view files or a hand-built fixture fed straight to the engine functions. A test that only calls
// diagnoseIncompleteCount()/ledgerBaselineDiff() directly could not tell "wired into a real tab"
// from "computed correctly but never rendered".
//
// Supabase + all loaders mocked (same pattern as dispatch-202/dispatch-224's own tests) so the
// panel's load* promises settle deterministically. The period picker is driven to the CURRENT
// calendar month (periodKey(new Date())) — guaranteed to be in recentPeriods(4)'s first slot
// regardless of what day-of-month the suite happens to run on — and all fixture dates are built
// relative to THAT period (closeWindowStartFor / never-counted is period-invariant), so nothing
// here depends on defaultPeriod()'s early-month special case.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { periodKey } from '../engine/eom-inventory.js';
import { closeWindowStartFor } from '../engine/eom-ledger-baseline.js';

const PERIOD = periodKey(new Date());
const CLOSE_START = closeWindowStartFor(PERIOD, 3);           // e.g. '2026-08-29'
const RECOUNT_DAY = (() => {                                   // the day right after CLOSE_START
  const d = new Date(CLOSE_START + 'T00:00:00'); d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
})();

// '3708' = Ardmore-Broadway (MCDOK/OK), '6178' = Chipley FL (Emerald Arches) — the same two real
// STORE_NAMES-seeded stores dispatch-224's own render test uses, so org/state labeling is exercised
// against the live constants.js seed, not a test-only fixture.
const ONHAND = [
  { loc: '3708', wrin: 'F100', descr: 'Diced Onions', cls: 'Food', onHandAmt: 340, lastCounted: null },
  { loc: '3708', wrin: 'C200', descr: 'Ketchup Packets', cls: 'Condiment', onHandAmt: 55, lastCounted: null },
  { loc: '6178', wrin: 'P300', descr: 'Napkins', cls: 'Paper', onHandAmt: 12, lastCounted: null },
  // 2026-08-31 fix fixtures — confirmed-deactivated (active:false), last counted well before this
  // period so diagnoseIncompleteCount() routes them to 'stale' regardless of when the suite runs.
  { loc: '3708', wrin: 'DEAD1', descr: 'Discontinued Item', cls: 'Food', onHandAmt: 0, totalUnits: 0, active: false, lastCounted: '2020-01-15' },
  { loc: '3708', wrin: 'DEAD2', descr: 'Deactivated Syrup', cls: 'Food', onHandAmt: 8.4, totalUnits: 3, active: false, lastCounted: '2020-01-15' },
  // Genuinely stale but no deactivation signal at all — the generic "verify and deactivate... or
  // count if still active" line still applies here, unaffected by this fix.
  { loc: '3708', wrin: 'STALE1', descr: 'Unclear Status Item', cls: 'Food', onHandAmt: 15, totalUnits: 2, lastCounted: '2020-01-15' },
];
const FOB = [
  { loc: '3708', date: `${PERIOD}-15`, prodSalesAmt: 100000, compWasteAmt: 800, rawWasteAmt: 400, condimentsAmt: 300, empMgrMealsAmt: 100, statVarianceAmt: 200, unexplainedAmt: 200 },
  { loc: '6178', date: `${PERIOD}-15`, prodSalesAmt: 50000, compWasteAmt: 300, rawWasteAmt: 200, condimentsAmt: 100, empMgrMealsAmt: 50, statVarianceAmt: 100, unexplainedAmt: 50 },
];
// Mid-month (day 10/12) -- a 2-day-apart recount pair OUTSIDE the EOM close window (always
// the last 3 calendar days of the month, so always well after day 12). Clusters as ONE recount
// cycle under autoWindowDays:3 (Weekly mode) but is invisible to EOM mode's closeWindowStart
// filter (2026-10-03, owner-directed: "EOM actually matters, weekly would be nice but needs to
// begin mattering as well" -- the EOM/Weekly toggle on this report, eom-recount-report.js).
const MIDMONTH_SESSION = `${PERIOD}-10`;
const MIDMONTH_RECOUNT = `${PERIOD}-12`;
const RAW_ITEM_DETAIL = [
  {
    loc: '3708', wrin: 'RJ1', descr: 'Recount Test Item', itemClass: 'Food',
    history: [
      { isCount: true, dt: CLOSE_START, tm: '10:00', difference: -300 },   // session — $300 undercount
      { isCount: true, dt: RECOUNT_DAY, tm: '09:00', difference: -80 },     // recount — corrected to $80
    ],
  },
  {
    loc: '3708', wrin: 'RJ2', descr: 'Weekly-Only Recount Item', itemClass: 'Condiment',
    history: [
      { isCount: true, dt: MIDMONTH_SESSION, tm: '10:00', difference: -150 },
      { isCount: true, dt: MIDMONTH_RECOUNT, tm: '09:00', difference: -20 },
    ],
  },
];

vi.mock('../lib/supabase.js', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }), upsert: async () => ({ data: null, error: null }) }) },
  loadQsrOnHand: async () => ONHAND,
  loadQsrFob: async () => FOB,
  loadEomPeriods: async () => [],
  loadEomCountStatus: async () => [],
  saveEomCountStatus: async () => ({}),
  loadQsrVarianceStat: async () => [],
  loadQsrVarianceHistory: async () => [],
  loadQsrVarianceHistoryAll: async () => [],
  loadQsrWaste: async () => [],
  loadQsrWastePeriods: async () => [], loadQsrWasteEntries: async () => [],
  loadQsrTransfers: async () => [],
  loadQsrRawItemDetail: async () => RAW_ITEM_DETAIL,
  loadQsrRawItemInfo: async () => [],
  loadEomDiagConfig: async () => null,
  saveEomDiagConfig: async () => ({}),
  triggerSync: async () => ({ ok: true }),
  saveEomItemDisposition: async () => ({}),
  loadEomItemDisposition: async () => [],
  loadSelfServeTowerLocs: async () => [],
  saveEomSnapshots: async () => ({}),
  loadEomSnapshots: async () => [],
  saveEomSecondaryReview: async () => ({}),
  loadEomSecondaryReview: async () => [],
  saveEomCountException: async () => ({}),
  deleteEomCountException: async () => ({}),
  loadEomCountExceptions: async () => ({}),
  createEomShareLink: async () => ({}),
  loadEbosMonthlyByStore: async () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMDashboardPanel } = await import('../views/eom-dashboard.js');

const STORES = [{ loc: '3708' }, { loc: '6178' }];

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

async function renderPanel(root) {
  await act(async () => {
    root.render(React.createElement(EOMDashboardPanel, { stores: STORES, ds: {}, settings: {}, onClose: () => {} }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

// Drives the shared period picker to PERIOD (the current calendar month — always a valid option,
// see the file header) so every fixture date lines up with what the panel actually queries with.
async function selectPeriod(container) {
  const sel = container.querySelector('select');
  expect(sel, 'period <select> not found').toBeTruthy();
  await act(async () => {
    sel.value = PERIOD;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
  });
}

function clickTab(container, label) {
  const tab = [...container.querySelectorAll('button')].find(b => b.textContent === label);
  expect(tab, `"${label}" tab button not found`).toBeTruthy();
  return act(async () => { tab.click(); await Promise.resolve(); });
}

describe('dispatch #227 — Missing Items report', () => {
  let container, root;
  beforeEach(() => { ({ container, root } = mountRoot()); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('renders every never-counted item across scoped stores with recommendation text, real store names', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Missing Items');
    const text = container.textContent;
    expect(text).toMatch(/Missing \/ Uncounted Items/);
    expect(text).toMatch(/Ardmore-Broadway/);
    expect(text).toMatch(/Diced Onions/);
    expect(text).toMatch(/Ketchup Packets/);
    expect(text).toMatch(/Napkins/);
    // buildIncompleteCountMessage's own proven "never" phrasing, reused verbatim via
    // recommendationForState() — not new copy.
    expect(text).toMatch(/no count on record this period/);
    // $ On Hand values reached the render.
    expect(text).toMatch(/\$340/);
    expect(text).toMatch(/\$55/);
  });

  it('sorts by location then class (Food before Condiment) — Ardmore-Broadway\'s Food row precedes its Condiment row', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Missing Items');
    const text = container.textContent;
    expect(text.indexOf('Diced Onions')).toBeGreaterThan(-1);
    expect(text.indexOf('Ketchup Packets')).toBeGreaterThan(-1);
    expect(text.indexOf('Diced Onions')).toBeLessThan(text.indexOf('Ketchup Packets'));
  });

  it('every other tab label still renders (tab strip, not content)', async () => {
    await renderPanel(root);
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toContain('Scoreboard');
    expect(labels).toContain('Supervisor Rollup');
    expect(labels).toContain('Missing Items');
    expect(labels).toContain('Team Snapshot');
    expect(labels).toContain('Recount Impact');
  });

  // 2026-08-31 (owner req, verbatim): "we need to solve for items that are already deactivated in
  // the system to reflect such so as not to have managers waste their time chasing something
  // already done" -- then, correcting his own ask: "we need to verify the on-hand is zero... yet
  // we were showing an on-hand amount." Real render (not an isolated diagnoseIncompleteCount()
  // call) so this proves the reframed text actually reaches the panel, not just the engine.
  it('reframes a confirmed-deactivated item\'s recommendation by whether on-hand is ALSO zero', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Missing Items');
    const text = container.textContent;
    // Confirmed deactivated (active:false), $0/0-units on hand — genuinely done.
    expect(text).toMatch(/Already deactivated in QSRSoft, \$0 on hand — no action needed\./);
    expect(text).toMatch(/Discontinued Item/);
    // Confirmed deactivated (active:false) but STILL carrying a real residual — not done; needs
    // the residual cleared, not the generic "verify and deactivate" line.
    expect(text).toMatch(/still carrying \$8 on hand — zero it out/);
    expect(text).toMatch(/Deactivated Syrup/);
    // The generic, unconfirmed-stale line is still used for an item with no deactivation signal.
    expect(text).toMatch(/Verify and deactivate in QSRSoft if no longer sold, or count if still active/);
  });
});

describe('dispatch #227 — Team Snapshot report', () => {
  let container, root;
  beforeEach(() => { ({ container, root } = mountRoot()); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('shows exactly Store/State/Count%/FOB%/FOB$ — no Diagnosis/Communication workflow columns', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Team Snapshot');
    const text = container.textContent;
    expect(text).toMatch(/EOM Team Snapshot/);
    expect(text).toMatch(/Ardmore-Broadway/);
    // Diagnosis/Communication <select> option labels from the Scoreboard tab must not appear here.
    expect(text).not.toMatch(/In review/);
    expect(text).not.toMatch(/Drafted/);
    const headerCells = [...container.querySelectorAll('th')].map(th => th.textContent);
    expect(headerCells).toEqual(expect.arrayContaining(['Store', 'State', 'Count %', 'FOB %', 'FOB $']));
    expect(headerCells).not.toContain('Diagnosis');
    expect(headerCells).not.toContain('Communication');
  });

  it('two-panels-disagree guard: Team Snapshot\'s FOB $ for a store matches the EOM Count tab\'s own per-row field for the SAME row (scoreboardRowFields, one shared accessor)', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    // "EOM Count" (mode 'eom') renders the full per-store table with a FOB $/% column (Scoreboard
    // mode's own checklist rows deliberately carry no FOB figure at all — that's the whole point
    // of Report 2 giving stores a plain % view Scoreboard doesn't).
    await clickTab(container, 'EOM Count');
    const eomText = container.textContent;
    expect(eomText).toMatch(/Ardmore-Broadway/);
    // Ardmore-Broadway FOB = 800+400+300+100+200+200 = 2000, sales 100000 → 2.00%
    expect(eomText).toMatch(/\$2,000/);
    expect(eomText).toMatch(/2\.00%/);

    await clickTab(container, 'Team Snapshot');
    const snapshotText = container.textContent;
    expect(snapshotText).toMatch(/\$2,000/);
    expect(snapshotText).toMatch(/2\.00%/);
  });

  it('multi-store scope shows a dollar-weighted rollup chip, not an averaged percentage', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Team Snapshot');
    const text = container.textContent;
    // Combined: Σfob = 2000+800 = 2800, Σsales = 100000+50000 = 150000 → 1.87% (dollar-weighted).
    // A naive mean of 2.00% and 1.60% would read 1.80% instead — distinguishable from 1.87%.
    expect(text).toMatch(/1\.87%/);
  });
});

describe('dispatch #227 — Recount Impact report', () => {
  let container, root;
  beforeEach(() => { ({ container, root } = mountRoot()); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('shows the recounted item with baseline/post-recount values, Δ, and a plain-language helped verdict — reusing ledgerBaselineDiff/recountVerdictText, not a second grading', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');
    const text = container.textContent;
    expect(text).toMatch(/Recount-Impact Report/);
    expect(text).toMatch(/Recount Test Item/);
    expect(text).toMatch(/RJ1/);
    expect(text).toMatch(/Ardmore-Broadway/);
    expect(text).toMatch(/↻ 1/);              // recounted once
    expect(text).toMatch(/-\$300/);            // baseline -- shared fmtMoney: minus sign in front of the $ (card 12, 2026-12-15; was the "$-300" misprint)
    expect(text).toMatch(/-\$80/);             // post-recount
    // recountVerdictText()'s plain-language sentence for a $220 undercount correction — 2026-08-31
    // added a clause explaining which way this moves food cost, so this only anchors the stable
    // prefix rather than the full sentence (that exact wording is covered by
    // eom-ledger-baseline.test.js's own recountVerdictText suite).
    expect(text).toMatch(/Helped: corrected a \$220 undercount — the recount found MORE product/);
  });

  it('an unrecounted item (only ever counted once) does not appear in the list', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');
    // ONHAND has no matching wrin here; the assertion is that the report doesn't crash/blank on
    // a store with raw-item history but confirms only the truly-recounted item surfaced.
    // Excludes the per-location Recounted Y/N summary table (2026-10-03) -- a separate table,
    // by design, of every in-scope store (recounted or not), not the recounted-ITEMS list this
    // assertion is about.
    const rows = [...container.querySelectorAll('tbody tr')]
      .filter(tr => !tr.closest('.eom-recount-location-summary'));
    expect(rows.length).toBe(1);
  });

  // 2026-10-03 (owner req, verbatim: "show FOB at time of original count and then after recount
  // occurred and assign a dollar and percent to it"). RJ1: baseVar=-300/sales=100000=-0.30%,
  // curVar=-80/100000=-0.08%, dMag=-220/100000=-0.22% (Ardmore-Broadway sales from the FOB
  // fixture above, same number the Team Snapshot describe block's own FOB% tests already use).
  it('shows a percent alongside the dollar figure for each recounted item (dollar AND percent, not just dollar)', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');
    const text = container.textContent;
    expect(text).toMatch(/-\$300 \(-0\.30%\)/);
    expect(text).toMatch(/-\$80 \(-0\.08%\)/);
    expect(text).toMatch(/-0\.22%/);
  });

  // 2026-10-03 (owner req, verbatim: "determine which locations performed any recounts... simple
  // recounts performed or not"). Ardmore-Broadway (3708) recounted RJ1; Chipley (6178) has no raw
  // item-detail history at all this period — both must appear in the summary, one Yes one No, so
  // a store with zero recounts is no longer simply invisible in this report.
  it('location summary lists every in-scope store, including one with zero recounts, not just the ones with a recount', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');
    const summary = container.querySelector('.eom-recount-location-summary');
    expect(summary, 'location summary table not found').toBeTruthy();
    const summaryText = summary.textContent;
    expect(summaryText).toMatch(/Ardmore-Broadway/);
    expect(summaryText).toMatch(/✓ Yes/);
    expect(summaryText).toMatch(/Chipley/);
    expect(summaryText).toMatch(/— No/);
    expect(container.textContent).toMatch(/1 of 2 recounted something this period/);
  });

  // 2026-10-03 (owner: "EOM actually matters, weekly would be nice but needs to begin mattering
  // as well"). EOM is the default; a mid-month recount pair (outside the close window) must be
  // invisible in EOM mode and appear once Weekly mode is selected — proving the toggle actually
  // changes which window is applied (autoWindowDays, the same detection already proven on the
  // At-A-Glance tile), not just a cosmetic label swap.
  it('EOM/Weekly toggle: a mid-month recount outside the close window is invisible in EOM mode and appears in Weekly mode', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');
    expect(container.textContent).not.toMatch(/Weekly-Only Recount Item/);
    expect(container.textContent).toMatch(/EOM close window \(last 3 days\)/);

    const weeklyBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Weekly');
    expect(weeklyBtn, '"Weekly" toggle button not found').toBeTruthy();
    await act(async () => { weeklyBtn.click(); await Promise.resolve(); });

    expect(container.textContent).toMatch(/Weekly-Only Recount Item/);
    expect(container.textContent).toMatch(/Weekly \(any recent recount\)/);
    // RJ1 (the EOM-window item) must still show up too — Weekly subsumes EOM, nothing is lost.
    expect(container.textContent).toMatch(/Recount Test Item/);
  });

  // 2026-08-31 (owner-reported, real): print on this report reproducibly came back blank —
  // both single-store and all-locations scopes, on the SAME `body.eom-printing` + window.print()
  // mechanism the "generating" banner (above, now removed for this report) was added to explain.
  // Three separate, real-measurement-based investigations (a Chromium structural repro, a CSS-
  // custom-property-cascade benchmark, console-timing attribution) never found a reproducible root
  // cause in that mechanism — see eom-supervisor.js's openPrintWindow() comment for the full
  // history. Per the owner's explicit go-ahead, this report was migrated to openPrintWindow(), the
  // SAME isolated `window.open()` + static-HTML mechanism already proven reliable elsewhere in this
  // codebase (FOB Report, Count Reliability, Rubber-band, District EOM Summary, Chronic Offenders).
  // This test exercises that real call path — the actual Print button's onClick, not an isolated
  // call to formatRecountImpactHtml() — so a revert back to the old in-place mechanism (or a typo
  // breaking the wiring) would fail it.
  it('Print calls openPrintWindow (window.open) with the real report content, not the old in-place body.eom-printing mechanism', async () => {
    await renderPanel(root);
    await selectPeriod(container);
    await clickTab(container, 'Recount Impact');

    // Print no longer opens a real window (window.open('', ...) trapped iOS users in a dead tab
    // with no way back -- see src/utils/print-html.js). It renders into a same-page overlay
    // iframe instead, so the report HTML is read back from that iframe's own document.
    try {
      const printBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Print'));
      expect(printBtn, 'Print button not found').toBeTruthy();
      await act(async () => { printBtn.click(); });

      const iframes = [...document.querySelectorAll('iframe')];
      const iframe = iframes[iframes.length - 1];
      expect(iframe, 'printHtml overlay iframe not found').toBeTruthy();
      const writtenHtml = '<!doctype html>' + iframe.contentDocument.documentElement.outerHTML;

      expect(writtenHtml).toMatch(/Recount-Impact Report/);
      expect(writtenHtml).toMatch(/Recount Test Item/);
      expect(writtenHtml).toMatch(/RJ1/);
      expect(writtenHtml).toMatch(/Ardmore-Broadway/);
      // The old in-place mechanism must be fully gone from this report — no body.eom-printing
      // toggle, no on-screen "generating" banner.
      expect(document.body.className).not.toMatch(/eom-printing/);
      expect(container.textContent).not.toMatch(/Generating the print preview/);
    } finally {
      document.querySelectorAll('iframe').forEach(f => f.parentElement && f.parentElement.remove());
    }
  });
});
