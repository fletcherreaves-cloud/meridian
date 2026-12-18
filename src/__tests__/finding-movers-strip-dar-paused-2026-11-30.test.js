// @vitest-environment happy-dom
// @ts-nocheck
// Owner mid-session message, with a screenshot of the Home panel's "Today's Movers" strip
// reading "sales & DT speed · as of Nov 17" (13 days stale on the day this was reported,
// 2026-11-30): "Need to update this as well. Old data source i am guessing."
//
// Measured live against qsr_daily_activity_rollup (service-role, 2026-11-30): max(dt) is
// genuinely 2026-11-17 -- the date the strip showed was real, not a computation bug. Root
// cause: DAR ('dar' in src/engine/stream-freshness.js's STREAMS) is one of the 32 QSRSoft
// credential-login pulls paused for compliance since 2026-11-16/17 (CLAUDE.md's QSRSoft
// Operator Security Notice; memory/finding-qsrsoft-security-notice-2026-11-16.md), with no
// live successor for this strip's specific per-store sales-vs-LY + DT-until-serve shape --
// or so this file originally concluded, flagging the strip as "frozen" instead of rewiring it.
//
// ✅ RESOLVED 2026-12-02 (owner: "Ned to wire active data stream to movers") -- that premise
// was wrong, re-measured: sales_ledger_daily (emailed, never subject to the credential-
// scraping pause) carries a real same-date LY column, and lifelenz_dar (hourly pull, also
// unaffected) carries avg_dt_service_time. at-a-glance.js's moversStrip now sources through
// this app's own shared auto-first helpers (vs-ly.js's matchedVsLY, metric-source.js's
// metricDaily) instead of reading qsrActSummaryRows directly, and the special "⏸ Movers
// (frozen)" presentation is gone -- the strip degrades the same way every other auto-first
// metric in the app does, and states which source actually answered instead of a pause flag.
// This file now tests THAT behavior instead of the frozen one it used to test.
//
// Renders the real AtAGlance -> Today's Movers strip call site (this repo's "verification
// must touch the call site" rule), not just moversStrip's computation in isolation.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadQsrRawItemDetail: () => Promise.resolve([]), loadQsrVarianceStat: () => Promise.resolve([]) };
});

const { AtAGlance } = await import('../views/at-a-glance.js');
const h = React.createElement;
const NOOP = () => {};

const baseProps = {
  stores: [{ loc: '3708' }, { loc: '6178' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: new Date(2026, 10, 17), e: new Date(2026, 10, 17), label: 'Today' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

// A real "mover" needs a real LY baseline (>=$1k) and a sane swing (<=200%) -- the comp guard.
function darRow(loc, date, sales, lySales) {
  return { loc, date, sales, lySales, _dtCars: 0, _dtTotal: 0 };
}
function ledgerRow(loc, date, allNetSales, allNetSalesLY, updatedAt) {
  return { loc, date, allNetSales, allNetSalesLY, updatedAt: updatedAt ?? null };
}

function render(ds) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(h(AtAGlance, { ...baseProps, ds: { loaded: true, ...ds } }));
  });
  return { container, root };
}

// 2026-12-14 fix: `querySelectorAll('div')` returns elements in document order (ancestors
// before descendants), so a plain `.find()` for the first div whose textContent includes
// 'Movers' grabbed the outermost AtAGlance root div (which also contains that substring,
// since the real Movers strip is nested inside it) -- not the strip itself. That silently
// scoped every assertion below to the WHOLE rendered page instead of just the strip, which
// only became visible once the page started containing other, unrelated text these tests
// check for ('paused': At-A-Glance's Controls & Integrity T-Red cells also legitimately show
// it now, for a different, unrelated reason -- see finding-controls-tred-unavailable-vs-zero-
// 2026-12-14.md). Picking the SMALLEST matching div reliably finds the innermost (most
// specific) container instead.
function findStrip(container) {
  const matches = [...container.querySelectorAll('div')].filter(d => d.textContent.includes('Movers'));
  return matches.reduce((best, d) => (!best || d.textContent.length < best.textContent.length) ? d : best, null);
}

describe('"Today\'s Movers" strip — no more permanently-frozen state (resolved 2026-12-02)', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = null; root = null; });

  it('a day DAR genuinely has data for renders normally, with no "frozen" language at all', async () => {
    const rows = [
      darRow('3708', new Date(2026, 10, 17), 12829, 10000),
      darRow('6178', new Date(2026, 10, 17), 8135, 10000),
    ];
    ({ container, root } = render({ qsrActSummaryRows: rows }));
    const strip = findStrip(container);
    expect(strip).toBeTruthy();
    expect(strip.textContent).toMatch(/📊 (Latest-day|Yesterday’s) Movers/);
    expect(strip.textContent).not.toContain('frozen');
    expect(strip.textContent).not.toContain('paused');
    expect(strip.textContent).toContain('as of Nov 17');
    // DAR answered this day directly -- no "via Sales Ledger" qualifier.
    expect(strip.textContent).not.toContain('via Sales Ledger');
  });

  it('when DAR is stale but Sales Ledger has a FRESHER day, the strip moves forward to it instead of staying frozen', async () => {
    // DAR's last real day is still Nov 17 (the pause); Sales Ledger (unaffected by the
    // pause) already has Dec 1 -- the strip should show Dec 1, sourced from Ledger, not
    // silently stay pinned to Nov 17 the way it used to.
    const ds = {
      qsrActSummaryRows: [
        darRow('3708', new Date(2026, 10, 17), 12829, 10000),
        darRow('6178', new Date(2026, 10, 17), 8135, 10000),
      ],
      salesLedgerRows: [
        ledgerRow('3708', new Date(2026, 11, 1), 13500, 10200, new Date('2026-12-01T18:30:00Z')),
        ledgerRow('6178', new Date(2026, 11, 1), 7600, 9800, new Date('2026-12-01T18:30:00Z')),
      ],
    };
    ({ container, root } = render(ds));
    const strip = findStrip(container);
    expect(strip).toBeTruthy();
    expect(strip.textContent).toContain('as of Dec 1');
    expect(strip.textContent).not.toContain('as of Nov 17');
    expect(strip.textContent).not.toContain('frozen');
    expect(strip.textContent).toContain('via Sales Ledger + LifeLenz DAR');
  });

  it('the data itself still renders real store names + percentages under the new sourcing', async () => {
    const ds = {
      salesLedgerRows: [
        ledgerRow('3708', new Date(2026, 11, 1), 12829, 10000),
        ledgerRow('6178', new Date(2026, 11, 1), 8135, 10000),
      ],
    };
    ({ container, root } = render(ds));
    const strip = findStrip(container);
    expect(strip.textContent).toContain('Ardmore-Broadway');
    expect(strip.textContent).toContain('Chipley-St Rd 77');
    expect(strip.textContent).toContain('28.29'); // (12829-10000)/10000
    expect(strip.textContent).toContain('18.65'); // (8135-10000)/10000
  });
});
