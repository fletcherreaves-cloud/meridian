// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness Triage 2026-12-13, Batch 3 — Leaderboards' GC-vs-LY ranking showed the
// "🔰 New store" badge next to EVERY location, not just genuinely new ones.
//
// Root cause, confirmed by reading the real data-loading defaults: lyQuality()/
// firstRealTradingDate() (engine/vs-ly.js) look for a store's real grand-opening in
// ds.qsrActSummaryRows (App.js's own _stQsrsoftActSummary eager-loads only 60 days) with
// ds.laborRows as fallback -- but laborRows is ALSO only eager-loaded 400 days by default
// (App.js's own wideLoaders.laborRows comment: "laborRows is already eagerly loaded at
// startup (400 days ...) for every other consumer"), and nothing in store-dash.js's
// RankingTab ever called ensureLazyFillWide('laborRows') to ask for the real ~2022+ depth
// the way the Records panel already does for the identical need. So for EVERY store,
// established or not, the earliest day inside that narrow ~400-day window reads as "the
// grand opening" itself -- monthsOld computes to roughly the window's own width (~13
// months), always under the 24-month honeymoon threshold lyQuality checks -- flagging
// literally everyone as "New store," old and new alike.
//
// This suite renders the REAL RankingTab (not an isolated helper) with the REAL
// configureLazyFill wiring (same harness dispatch-170-signal-lab-wide-breadth.test.js
// already established for this exact narrow-vs-wide pmixRows problem, applied here to
// laborRows), and proves: (1) selecting the GC metric triggers the WIDE laborRows tier;
// (2) an old store wrongly shows "🔰 New store" on the narrow data alone and (3) the badge
// disappears once the wide fetch resolves and the panel recomputes -- a revert of the
// ensureLazyFillWide call (even with lyQuality/firstRealTradingDate themselves untouched)
// fails test (2)/(3).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { RankingTab } from '../views/store-dash.js';
import { configureLazyFill, _resetLazyFillForTests } from '../engine/metric-source.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORE = { loc: '3708', name: 'Ardmore-Broadway', city: 'Ardmore', p: {} };
const STORES = [STORE];
const GC = 300; // comfortably clears MIN_REAL_TRADING_TRANSACTIONS (50)

function dayBack(n) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; }

// What's already eager-loaded today: a solid 400-day block, nothing earlier -- same shape
// App.js's own 400-day laborRows default produces for every store, new or decades old.
function buildNarrowLaborRows() {
  const rows = [];
  for (let i = 1; i <= 400; i++) rows.push({ loc: '3708', date: dayBack(i), gc: GC, sales: 10000 });
  return rows;
}
// What ensureLazyFillWide('laborRows') (daysBackTo('2022-01-01')) actually returns: the same
// narrow block, PLUS real evidence from ~10 years ago proving this store is genuinely old --
// two consecutive confirmed-trading days, same shape firstRealTradingDate's own anchor test
// (vs-ly.test.js) uses for a real grand opening.
function buildWideLaborRows() {
  return [
    ...buildNarrowLaborRows(),
    { loc: '3708', date: dayBack(3660), gc: GC, sales: 10000 }, // ~10 years back
    { loc: '3708', date: dayBack(3659), gc: GC, sales: 10000 },
  ];
}
const narrowRows = buildNarrowLaborRows();
const wideRows = buildWideLaborRows();

function Host({ wideLoader, narrowLoader }) {
  const [ds, setDs] = React.useState({ laborRows: narrowRows, qsrActSummaryRows: [] });
  configureLazyFill({ setDs, loaders: { laborRows: narrowLoader }, wideLoaders: { laborRows: wideLoader } });
  return React.createElement(RankingTab, { stores: STORES, ds, settings: {}, defaultMetric: 'gc', onSelectStore: () => {} });
}

async function mount(wideLoader, narrowLoader) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(Host, { wideLoader, narrowLoader })); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return { container, root };
}

describe('Leaderboards GC-vs-LY — "New store" badge only for genuinely new stores (2026-12-13)', () => {
  let container, root;
  beforeEach(() => { _resetLazyFillForTests(); });
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); _resetLazyFillForTests(); });

  it('selecting the GC metric requests the WIDE laborRows tier, never the bounded default', async () => {
    const wideLoader = vi.fn(() => Promise.resolve(wideRows));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(wideLoader, narrowLoader));
    expect(wideLoader).toHaveBeenCalledTimes(1);
    expect(narrowLoader).not.toHaveBeenCalled();
  });

  it('an old, established store wrongly reads as "New store" on the narrow (pre-wide-fetch) data alone -- reproduces the reported bug', async () => {
    let resolveWide;
    const wideLoader = vi.fn(() => new Promise(res => { resolveWide = res; }));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(wideLoader, narrowLoader));
    expect(container.textContent).toContain('🔰 New store');
    resolveWide(wideRows); // let the pending promise resolve so afterEach's unmount is clean
    await act(async () => { await Promise.resolve(); });
  });

  it('the badge disappears once the WIDE fetch resolves and reveals the store\'s real ~10-year history', async () => {
    let resolveWide;
    const wideLoader = vi.fn(() => new Promise(res => { resolveWide = res; }));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(wideLoader, narrowLoader));
    expect(container.textContent).toContain('🔰 New store'); // still-pending state, reproduced above

    await act(async () => { resolveWide(wideRows); await Promise.resolve(); await Promise.resolve(); });

    expect(container.textContent).not.toContain('🔰 New store');
    expect(container.textContent).toContain('Ardmore-Broadway');
  });
});
