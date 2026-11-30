// @vitest-environment happy-dom
// @ts-nocheck
// Owner, driving, 2026-11-30: "should i be seeing data for eom we worked on last night?"
// Found live: the AAG "EOM Count Progress" tile (EOMScoreboardTile, at-a-glance.js) showed
// "28 Not Started" / "imported Nov 17" for every store, 13 days running, despite real counting
// clearly happening (qsr_onhand had fresh Nov 28/29 rows the same day this was found). Root
// cause: items_total/items_counted/pct_counted on eom_count_status are only ever recomputed by
// qsrsoft-onhand-pull.mjs's own upsert -- the automated QSRSoft credential-login pull paused
// for compliance since 2026-11-16 (CLAUDE.md). The new local-watcher pipeline keeps qsr_onhand
// itself fresh, but nothing recomputed this table's rollup from it. Fixed by computing progress
// LIVE from qsr_onhand via computeCountProgress -- the SAME engine eom-dashboard.js's own
// Scoreboard already uses -- so this tile can never disagree with the real dashboard again.
// diagnosisStatus/commsStatus still come from eom_count_status (real human actions, no live
// equivalent) -- this test proves BOTH halves: live count% ignores the stale table, and the
// workflow-state blend still works.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Oct 2026 has 31 days -- day 30 is within the last-3-days EOM window (>= 31-2=29).
const today = new Date(2026, 9, 30, 12);

// Store 3708: fully counted TODAY (believesDone/ready by live computation).
// Store 5183: never counted (notstarted by live computation).
const ONHAND = [
  { loc: '3708', wrin: 'F1', cls: 'Food', lastCounted: '2026-10-30' },
  { loc: '3708', wrin: 'C1', cls: 'Condiment', lastCounted: '2026-10-30' },
  { loc: '3708', wrin: 'P1', cls: 'Paper', lastCounted: '2026-10-30' },
  { loc: '5183', wrin: 'F1', cls: 'Food', lastCounted: null },
  { loc: '5183', wrin: 'C1', cls: 'Condiment', lastCounted: null },
];

// eom_count_status: stale, frozen at 0% for both stores (the real bug) -- but 3708 has a real,
// non-stale human diagnosisStatus that must still show through.
const COUNT_STATUS = [
  { loc: '3708', period: '2026-10', itemsTotal: 3, itemsCounted: 0, pctCounted: 0, diagnosisStatus: 'reviewed', commsStatus: 'none', updatedAt: '2026-10-17T17:02:49Z' },
  { loc: '5183', period: '2026-10', itemsTotal: 2, itemsCounted: 0, pctCounted: 0, diagnosisStatus: 'pending', commsStatus: 'none', updatedAt: '2026-10-17T17:02:48Z' },
];

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadQsrOnHand: () => Promise.resolve(ONHAND),
    loadEomCountStatus: () => Promise.resolve(COUNT_STATUS),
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
  dateRange: { s: new Date(2026, 9, 1), e: new Date(2026, 9, 30), label: 'MTD' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};
const ds = {
  loaded: true,
  qsrActSummaryRows: [{ loc: '3708', date: new Date(2026, 9, 1) }],
  qsrFobRows: [
    { loc: '3708', date: '2026-10-30', prodSalesAmt: 10000, compWasteAmt: 300, rawWasteAmt: 0, condimentsAmt: 0, empMgrMealsAmt: 0, statVarianceAmt: 0, unexplainedAmt: 0 },
  ],
};

describe('EOM Count Progress tile — live computation, not the stale eom_count_status table (2026-11-30)', () => {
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
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };

  it('never shows "Not Started" for a store that was actually counted today, even though eom_count_status says 0%', async () => {
    await render();
    expect(container.textContent).toContain('EOM Count Progress');
    // 3708 counted all 3 items today -- diagnosisStatus 'reviewed' buckets it as Reviewed, not
    // Not Started, proving the stale pct_counted:0 from eom_count_status was never used for it.
    const reviewedTile = [...container.querySelectorAll('div')].find(d => d.textContent === 'Reviewed');
    expect(reviewedTile).toBeTruthy();
    const reviewedCount = reviewedTile.parentElement.querySelector('div:last-child');
    expect(reviewedCount.textContent).toBe('1');
  });

  it('correctly shows the uncounted store as Not Started (live computation, not a stale freeze)', async () => {
    await render();
    const notStartedTile = [...container.querySelectorAll('div')].find(d => d.textContent === 'Not started');
    const notStartedCount = notStartedTile.parentElement.querySelector('div:last-child');
    expect(notStartedCount.textContent).toBe('1');
  });

  it('the freshness label reflects real count activity, not the dead script\'s old "imported" timestamp', async () => {
    await render();
    // Store 3708's live lastActivityAt is 2026-10-30 -- must not show the stale "Oct 17" from
    // eom_count_status.updatedAt, which this tile used to read.
    expect(container.textContent).toMatch(/last count Oct 30/);
    expect(container.textContent).not.toMatch(/imported/);
  });
});
