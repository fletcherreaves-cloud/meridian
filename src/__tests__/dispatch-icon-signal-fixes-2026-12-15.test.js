// @vitest-environment happy-dom
// @ts-nocheck
// Item 6, UI/UX review 2026-12-15 — "Icons/badges send the wrong signal":
//   1. District View's StoreCard put a 🏆 next to EVERY store's name whenever `hasRecords`
//      was true, which in practice is true for essentially every store (any store with sales
//      history has an all-time-best day by definition) — including stores flagged crit/warn
//      in the very same card. Fixed by dropping the inline badge from the name line.
//   2. At A Glance's Intelligence Summary "Sales (Period)"/"Guest Count (Period)" rows forced
//      a green dot ("▲ On Track") the moment ANY data existed, even though — per the SAME
//      row's own comment two lines above — this is just a period total with the vs-LY/target
//      comparison explicitly turned off. "On Track" is a verdict against a target; it must not
//      render when there is no target to grade against.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { StoreCard } from '../views/store-dash.js';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const NOOP = () => {};
const day = n => new Date(2026, 11, n, 12); // Dec n 2026, noon local

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  container = root = null;
});
function render(el) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(el));
}

describe('StoreCard — no trophy badge regardless of hasRecords', () => {
  const baseStore = {
    loc: '31357', name: 'Ponce de Leon', p: {}, t: {}, opsScore: 60, ctrlScore: 55,
    vel: null, pSales: 50000, pLY: 48000, findings: [{ t: 'crit', m: 'x' }], gm: null,
  };

  it('a flagged (crit) store with hasRecords:true shows its name with no 🏆', () => {
    render(React.createElement(StoreCard, { store: { ...baseStore, hasRecords: true }, onSelect: NOOP }));
    expect(container.textContent).toContain('Ponce de Leon');
    expect(container.textContent).not.toContain('🏆');
  });

  it('hasRecords:false renders identically (the badge was never a real differentiator)', () => {
    render(React.createElement(StoreCard, { store: { ...baseStore, hasRecords: false }, onSelect: NOOP }));
    expect(container.textContent).not.toContain('🏆');
  });
});

describe('At A Glance Intelligence Summary — "On Track" requires a real target', () => {
  const dateRange = { s: day(9), e: day(13), label: 'Test Period' };
  const baseProps = {
    stores: [{ loc: '10422' }],
    settings: { weekStartDay: 3 },
    userEvents: [], lockedProjections: {}, dateRange,
    onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
    onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
  };

  it('a real period total (sales data present, no vs-LY/target comp) never claims "On Track"', async () => {
    const ds = {
      loaded: true,
      laborRows: [{ loc: '10422', date: day(10), sales: 50000, allNetSales: 50000, gc: 4000 }],
    };
    await act(async () => { root = createRoot(container = document.body.appendChild(document.createElement('div'))); root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    // The row renders with real data (not "—"/No Data)...
    expect(container.textContent).toMatch(/Sales \(Period\)/);
    // fmtCompact$ (src/utils/fmt.js, item 5 fix landed in the same dispatch) always shows one
    // decimal on a K/M figure — see that helper's own comment for why.
    expect(container.textContent).toContain('$50.0K');
    // ...but asserts no verdict it has no target to back up.
    expect(container.textContent).not.toMatch(/On Track/);
  });
});

describe('At A Glance Store Leaderboard — no medals on the bottom-3 (worst) list', () => {
  const dateRange = { s: day(9), e: day(13), label: 'Test Period' };
  // 6 stores, distinct sales, so top3 and bottom3 are genuinely different stores.
  const LOCS = ['10001', '10002', '10003', '10004', '10005', '10006'];
  const VALUES = [90000, 80000, 70000, 30000, 20000, 10000]; // best -> worst
  const baseProps = {
    stores: LOCS.map(loc => ({ loc })),
    settings: { weekStartDay: 3 },
    userEvents: [], lockedProjections: {}, dateRange,
    onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
    onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
  };

  it('the worst-3 rows never render a medal emoji, only the top-3 rows do', async () => {
    const ds = {
      loaded: true,
      laborRows: LOCS.map((loc, i) => ({ loc, date: day(10), allNetSales: VALUES[i], sales: VALUES[i], gc: 1000 })),
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });

    const text = container.textContent;
    expect(text).toMatch(/Top 3/i);
    expect(text).toMatch(/Bottom 3/i);
    // Exactly 3 medals total (top3's own), never 6 — the bug gave every row (both lists) a
    // medal since `rank<3` is true for every row in BOTH 3-row lists.
    const medalCount = (text.match(/🥇|🥈|🥉/g) || []).length;
    expect(medalCount).toBe(3);
  });
});
