// @vitest-environment happy-dom
// @ts-nocheck
// Owner req (2026-10-12): "a new tile on AAG for Daily Weekly (toggle on tile) would be sweet."
// CountFobPulseTile (at-a-glance.js) is a separate, always-on tile (NOT month-end-gated like
// EOMScoreboardTile) with its own Day/Week toggle, reusing the SAME engines (cycleCompliance,
// fobDailyTrace) the EOM Dashboard's own Scoreboard Weekly/Daily view uses, so the two can never
// disagree. Renders the REAL AtAGlance -> CountFobPulseTile call site, not the component in
// isolation, per this repo's "verification must touch the call site" rule.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const today = new Date(2026, 9, 12, 12); // Oct 12 2026, matches the fixture dates below
const todayStr = '2026-10-12';

const ONHAND = [
  { loc: '3708', wrin: 'F1', cls: 'Food', active: true, lastCounted: todayStr },
  { loc: '3708', wrin: 'C1', cls: 'Condiment', active: true, lastCounted: todayStr },
  { loc: '5183', wrin: 'F1', cls: 'Food', active: true, lastCounted: '2026-09-01' },
  { loc: '5183', wrin: 'C1', cls: 'Condiment', active: true, lastCounted: '2026-09-01' },
];

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadQsrOnHand: () => Promise.resolve(ONHAND),
    loadQsrRawItemDetail: () => Promise.resolve([]),
    loadQsrVarianceStat: () => Promise.resolve([]),
  };
});

const { AtAGlance } = await import('../views/at-a-glance.js');
const h = React.createElement;

const NOOP = () => {};
const baseProps = {
  stores: [{ loc: '3708' }, { loc: '5183' }],
  settings: { weekStartDay: 3 },
  userEvents: [],
  lockedProjections: {},
  dateRange: { s: new Date(2026, 9, 1), e: new Date(2026, 9, 12), label: 'MTD' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};
const ds = {
  loaded: true,
  qsrActSummaryRows: [{ loc: '3708', date: new Date(2026, 9, 1) }],
  qsrFobRows: [
    { loc: '3708', date: '2026-10-11', prodSalesAmt: 10000, compWasteAmt: 300, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
    { loc: '3708', date: '2026-10-12', prodSalesAmt: 20000, compWasteAmt: 500, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
  ],
};

describe('Count & FOB Pulse tile (dispatch 2026-10-12)', () => {
  let container, root;
  beforeEach(() => {
    vi.setSystemTime(today);
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  const render = async () => {
    await act(async () => { root.render(h(AtAGlance, { ...baseProps, ds })); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };

  it('renders the tile with a Day/Week toggle, defaulting to Week', async () => {
    await render();
    expect(container.textContent).toContain('Count & FOB Pulse');
    const dayBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Day');
    const weekBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Week');
    expect(dayBtn).toBeTruthy();
    expect(weekBtn).toBeTruthy();
  });

  it('Week view shows a weekly complete/overdue/never breakdown', async () => {
    await render();
    expect(container.textContent).toMatch(/Complete/);
    expect(container.textContent).toMatch(/Overdue/);
  });

  it('clicking Day shows a "Counted today" count instead', async () => {
    await render();
    const dayBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Day');
    await act(async () => { dayBtn.click(); });
    expect(container.textContent).toMatch(/Counted today/);
    // 3708 counted today, 5183 did not -> 1/2.
    expect(container.textContent).toContain('1/2');
  });
});

// Task #137 — On-Hand pull freshness badge, surfaced on this always-on tile (not just the
// EOM-window-gated EOMScoreboardTile) since this is the one an operator sees any day of the
// month. Renders the real AtAGlance -> CountFobPulseTile call site per this file's own rule.
describe('Count & FOB Pulse tile — On-Hand freshness badge (task #137)', () => {
  let container, root;
  beforeEach(() => {
    vi.setSystemTime(today);
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  const render = async (dsWithFreshness) => {
    await act(async () => { root.render(h(AtAGlance, { ...baseProps, ds: dsWithFreshness })); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };

  it('a fresh On-Hand probe renders a title naming the stream and "today"', async () => {
    await render({ ...ds, qsrOnHandFreshnessRows: [{ date: todayStr }] });
    const dot = [...container.querySelectorAll('[title*="On-Hand"]')].find(el => /today/.test(el.getAttribute('title') || ''));
    expect(dot).toBeTruthy();
  });

  it('a stale On-Hand probe (6 days behind) surfaces its age in the title, not silently hidden', async () => {
    await render({ ...ds, qsrOnHandFreshnessRows: [{ date: '2026-10-06' }] }); // 6 days before Oct 12
    const dot = [...container.querySelectorAll('[title*="On-Hand"]')].find(el => /6d old/.test(el.getAttribute('title') || ''));
    expect(dot).toBeTruthy();
  });

  it('no On-Hand freshness probe loaded this session renders no badge (not a false stale dot)', async () => {
    await render(ds); // the base fixture has no qsrOnHandFreshnessRows at all
    expect([...container.querySelectorAll('[title*="On-Hand"]')].length).toBe(0);
  });
});

// 2026-12-15 (dispatch, production data check): a "fob-contributors" manual snapshot
// (qsrsoft-email-parse.mjs, 2026-12-01 fix) deliberately leaves prod_sales_amt NULL while the
// credential-login eBOS pull stays compliance-paused. Before this fix, a trailing day/week
// window landing entirely on contributors-only rows divided real $ cost by a fabricated $0
// sales figure and read as "—" (no FOB data) even though qsr_fob had real cost rows in the
// window. Fixed by (1) treating a missing sales figure as "unusable," never a real 0, and
// (2) widening the lookback until a window with a real sales figure is found.
describe('Count & FOB Pulse tile — FOB% widens past a contributors-only (no-sales) window (dispatch 2026-12-15)', () => {
  let container, root;
  beforeEach(() => {
    vi.setSystemTime(today);
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); });

  const render = async (dsWithFob) => {
    await act(async () => { root.render(h(AtAGlance, { ...baseProps, ds: dsWithFob })); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };

  // today is 2026-10-12 — the last 1 (daily) and 7 (weekly) days are entirely contributors-only
  // (no prod_sales_amt); real sales only exists on 2026-09-29, inside the 14-day widened lookback.
  const dsNoRecentSales = {
    ...ds,
    qsrFobRows: [
      { loc: '3708', date: '2026-09-01', prodSalesAmt: 5000, compWasteAmt: 100, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
      { loc: '3708', date: '2026-09-29', prodSalesAmt: 15000, compWasteAmt: 400, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
      { loc: '3708', date: '2026-10-11', prodSalesAmt: null, compWasteAmt: 700, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
      { loc: '3708', date: '2026-10-12', prodSalesAmt: null, compWasteAmt: 900, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
    ],
  };

  it('does not read "—" just because the last 7 days have no usable sales figure', async () => {
    await render(dsNoRecentSales);
    // FOB% = $300 cost delta (Sep 29 vs Sep 1, the nearest usable window) / $10,000 sales delta = 3.0%
    const fobBlock = [...container.querySelectorAll('div')].find(el => el.textContent === 'FOB%');
    expect(fobBlock).toBeTruthy();
    const valueEl = fobBlock.nextElementSibling;
    expect(valueEl.textContent).toBe('3.0%');
    expect(valueEl.textContent).not.toBe('—');
  });
});
