// @vitest-environment happy-dom
// @ts-nocheck
// Owner req (2026-11-01), from a screenshot of the Home panel's "Today's Movers" strip: "can we
// simply add time of the most recent data for that as well." Measured live against
// qsr_daily_activity_rollup (service-role curl, 2026-11-01): the table carries a real
// `refreshed_at` timestamptz, written by scripts/qsrsoft-dar-pull.mjs's refreshRollup() on every
// pull. Sales Ledger (sales_ledger_daily) carries its own `updated_at` the same way.
//
// 2026-12-02: at-a-glance.js's moversStrip was rewired off raw qsrActSummaryRows onto this app's
// shared auto-first helpers (vs-ly.js's matchedVsLY, metric-source.js's metricDaily) so it no
// longer goes permanently stale when QSRSoft DAR is paused (see
// finding-movers-strip-dar-paused-2026-11-30.test.js). The refreshedAt behavior this file tests
// is unchanged in spirit -- "show the real wall-clock time the data landed" -- but now reads
// whichever source (DAR's refreshedAt, or Sales Ledger's updatedAt) actually answered that day.
//
// Renders the REAL AtAGlance -> Today's Movers strip call site (this repo's "verification must
// touch the call site" rule), not just a standalone computation.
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
  dateRange: { s: new Date(2026, 10, 1), e: new Date(2026, 10, 1), label: 'Today' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

// A real "mover" row needs: lySales>=1000 + |pct|<=200 (comp guard).
function darRow(loc, { date, sales, lySales, refreshedAt }) {
  return { loc, date, sales, lySales: lySales ?? 10000, _dtCars: 0, _dtTotal: 0, refreshedAt: refreshedAt ?? null };
}
function ledgerRow(loc, { date, allNetSales, allNetSalesLY, updatedAt }) {
  return { loc, date, allNetSales, allNetSalesLY: allNetSalesLY ?? 10000, updatedAt: updatedAt ?? null };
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

describe('Today\'s Movers strip — refreshed-at time', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = null; root = null; });

  it('shows "updated <time>" when the DAR rollup row carries a real refreshedAt', async () => {
    const refreshedAt = new Date('2026-11-01T19:17:05.428Z');
    const rows = [
      darRow('3708', { date: new Date(2026, 10, 1), sales: 12829, refreshedAt }),
      darRow('6178', { date: new Date(2026, 10, 1), sales: 8135, refreshedAt }),
    ];
    ({ container, root } = render({ qsrActSummaryRows: rows }));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes("Today’s Movers"));
    expect(strip).toBeTruthy();
    expect(strip.textContent).toContain('as of Nov 1');
    expect(strip.textContent).toContain('updated');
    expect(strip.textContent).toMatch(/updated \d{1,2}:\d{2}\s?(AM|PM)/);
  });

  it('falls back to date-only (no "updated" text) when no row has a refreshedAt — the hourly-fallback path', async () => {
    const rows = [
      darRow('3708', { date: new Date(2026, 10, 1), sales: 12829 }),
      darRow('6178', { date: new Date(2026, 10, 1), sales: 8135 }),
    ];
    ({ container, root } = render({ qsrActSummaryRows: rows }));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes("Today’s Movers"));
    expect(strip).toBeTruthy();
    expect(strip.textContent).toContain('as of Nov 1');
    expect(strip.textContent).not.toContain('updated');
  });

  it('uses the MAX refreshedAt across rows when stores were written at slightly different times', async () => {
    const earlier = new Date('2026-11-01T14:05:00.000Z');
    const later = new Date('2026-11-01T19:17:05.428Z');
    const rows = [
      darRow('3708', { date: new Date(2026, 10, 1), sales: 12829, refreshedAt: earlier }),
      darRow('6178', { date: new Date(2026, 10, 1), sales: 8135, refreshedAt: later }),
    ];
    ({ container, root } = render({ qsrActSummaryRows: rows }));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes("Today’s Movers"));
    // 19:17 UTC renders as a specific local time depending on the test runner's TZ; assert the
    // EARLIER 14:05 time's hour does NOT win by checking the strip picked the later timestamp's
    // literal ISO hour against the same toLocaleTimeString the component itself uses.
    const expected = later.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(strip.textContent).toContain('updated ' + expected);
  });

  it('when sourced from Sales Ledger instead of DAR, shows "updated <time>" from the Ledger row\'s updatedAt', async () => {
    const updatedAt = new Date('2026-12-01T18:30:00.000Z');
    const rows = [
      ledgerRow('3708', { date: new Date(2026, 11, 1), allNetSales: 12829, updatedAt }),
      ledgerRow('6178', { date: new Date(2026, 11, 1), allNetSales: 8135, updatedAt }),
    ];
    ({ container, root } = render({ salesLedgerRows: rows }));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes("Today’s Movers"));
    expect(strip).toBeTruthy();
    expect(strip.textContent).toContain('as of Dec 1');
    const expected = updatedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(strip.textContent).toContain('updated ' + expected);
  });
});
