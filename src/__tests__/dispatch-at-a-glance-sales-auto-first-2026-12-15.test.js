// @vitest-environment happy-dom
// @ts-nocheck
// Owner report (screenshot, 2026-12-15): At A Glance home screen (supervisor-scoped patch view,
// 12/9-12/14 window) -- "Sales & Guest Counts" tile read "$0 NET SALES / — GUEST COUNT / — AVG
// CHECK" and "Store Leaderboard" (Sales tab) read "No data for this period", while sibling
// tiles (FOB & Food Cost, Controls & Integrity) for the SAME window had real numbers.
//
// Root cause, confirmed by reading the code: `salesSec`'s totSales/totGC/avgChk and the
// leaderboard's `sales.getVal` both filtered `labInRange` directly (ds.laborRows merged with
// ds.qsrActSummaryRows only) instead of going through the shared auto-first resolvers --
// exactly the "never filter raw rows for a metric in a panel" standing rule, and the same class
// of bug tasks #54/#55 already fixed elsewhere in this same file (see the Movers strip, above
// salesSec in at-a-glance.js). metric-source.js's own declared 'sales'/'gc' chains include TWO
// MORE tiers (lifelenzDarDailyRows, darManualDailyRows, plus glimpseRows for 'gc') that
// labInRange's narrower merge never reaches -- so a window with real data in one of those, but
// genuinely nothing in laborRows/qsrActSummaryRows (exactly what CLAUDE.md's QSRSoft-pause note
// describes for a post-2026-11-17 date), read as a bare "$0 / —" tile.
//
// This test proves the fix through the REAL entry point (the rendered AtAGlance component, not
// the engine function in isolation) with laborRows/qsrActSummaryRows both genuinely EMPTY and
// only lifelenzDarDailyRows carrying real data for the window -- the exact shape CLAUDE.md
// documents for a post-pause date. Fails on a revert to the old labInRange-only read, which
// would see zero rows and show the "No sales data"/"No data for this period" fallback text.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const LOC = '3708';
const baseProps = {
  stores: [{ loc: LOC }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: recent(6), e: recent(1) },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP,
};
// The top-level "no data loaded" screen (at-a-glance.js's own `noData`, a SEPARATE, broader
// gate than salesSec/lbData) checks `ds.laborRows.length || ds.qsrActSummaryRows.length` only --
// same narrow pair, one layer up, flagged as a related-but-not-fixed-here finding in this
// dispatch's report. A real production account always has SOME history in one of those two
// tables, so every fixture below carries one in-window, zero-value row purely to clear that
// gate (and `effectiveDateRange`'s own "does the selected window have anything" check, which
// also only looks at laborRows/qsrActSummaryRows/glimpseRows) without itself contributing any
// sales/gc -- isolating the bug this test targets (salesSec/leaderboard reading only
// labInRange, which misses lifelenzDarDailyRows/darManualDailyRows entirely) from that separate
// gate. sales:0/gc:0 don't register as real data in the 'pos'-mode metric chain (a day's value
// must be >0 to count), so this row clears the gates without affecting any total asserted below.
const _staleRow = { loc: LOC, date: recent(3), sales: 0, gc: 0 };

describe('At A Glance — Sales & Guest Counts / Store Leaderboard auto-first (2026-12-15)', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('Sales & Guest Counts tile shows real $ from lifelenzDarDailyRows alone -- laborRows and qsrActSummaryRows both genuinely empty', () => {
    const ds = {
      loaded: true,
      laborRows: [_staleRow], qsrActSummaryRows: [], // in-window: both EMPTY
      lifelenzDarDailyRows: [
        { loc: LOC, date: recent(2), netSales: 48231, transactions: 4150 },
        { loc: LOC, date: recent(3), netSales: 46102, transactions: 3980 },
      ],
    };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    // Before the fix: salesSec returned null (labInRange.length===0 for this window) and this
    // read "No sales data for this period" with a literal "$0" nowhere real to be found.
    expect(container.textContent).not.toContain('No sales data for this period');
    expect(container.textContent).toContain('$94,333'); // 48231+46102, f$ rounds to whole dollars
  });

  it('Store Leaderboard (Sales tab, the default) shows the store\'s real value under the same fixture', () => {
    const ds = {
      loaded: true,
      laborRows: [_staleRow], qsrActSummaryRows: [],
      lifelenzDarDailyRows: [
        { loc: LOC, date: recent(2), netSales: 48231, transactions: 4150 },
      ],
    };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    expect(container.textContent).not.toContain('No data for this period');
    expect(container.textContent).toContain('$48,231');
  });

  it('still shows the honest empty state when genuinely nothing resolves for the window', () => {
    const ds = { loaded: true, laborRows: [_staleRow], qsrActSummaryRows: [], lifelenzDarDailyRows: [] };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    expect(container.textContent).toContain('No sales data for this period');
  });

  it('darManualDailyRows (the 4th sales tier) alone also populates the tile', () => {
    const ds = {
      loaded: true,
      laborRows: [_staleRow], qsrActSummaryRows: [], lifelenzDarDailyRows: [],
      darManualDailyRows: [{ loc: LOC, date: recent(2), sales: 31000, gc: 2700 }],
    };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    expect(container.textContent).not.toContain('No sales data for this period');
    expect(container.textContent).toContain('$31,000');
  });

  it('a real manual laborRows value for the SAME window still renders (no regression on the already-working path)', () => {
    const ds = {
      loaded: true,
      laborRows: [{ loc: LOC, date: recent(2), sales: 52000, gc: 4500 }],
      qsrActSummaryRows: [],
    };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    expect(container.textContent).not.toContain('No sales data for this period');
    expect(container.textContent).toContain('$52,000');
  });
});
