// @vitest-environment happy-dom
// @ts-nocheck
// Found 2026-12-02 while wiring the At-A-Glance Movers strip to active data streams: both
// at-a-glance.js's salesRecon (the "✓ Sales reconciled" indicator) and smart-targets.js's
// `sales` METRICS entry read `r.prodSales` off ds.salesLedgerRows -- a field that has NEVER
// existed there. loadSalesLedger (src/lib/supabase.js) and parseSalesLedger (src/parsers/
// index.js) both only ever set `sales`/`allNetSales` -- this report has no separate Product
// Net Sales column at all. sumOf's `r[field]||0` silently turned every Ledger row into 0, so:
//   - salesRecon.ledTot was ALWAYS 0, `if(ledTot>0) src.Ledger=...` never fired, and since that
//     also kept `count` from ever reaching 2, the "✓ Sales reconciled"/"⚠ Sales sources differ"
//     indicator (live UI AND the printed report's "Sales Reconciliation" hero card) has never
//     once rendered since it shipped.
//   - smart-targets.js's Sales metric `mem()` produced `sales: undefined` for every row, so its
//     "instant" in-memory fast path never actually fired -- always fell through to the heavy
//     DAR-aggregate fetch (a real but silent performance regression, not a wrong-number one,
//     since the fallback path still computed correct numbers).
// Fixed by reading `allNetSales` (the field that actually exists) instead of `prodSales`.
//
// Renders the real AtAGlance -> salesRecon indicator call site (this repo's "verification must
// touch the call site" rule), not salesRecon's computation in isolation (it's not exported).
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

const day = new Date(2026, 10, 1);
const baseProps = {
  stores: [{ loc: '3708' }, { loc: '6178' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: day, e: day, label: 'Today' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

function render(ds) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(h(AtAGlance, { ...baseProps, ds: { loaded: true, ...ds } })); });
  return { container, root };
}

function findIndicator(container) {
  // Daybreak hero rewrite (2026-12-10) converted this indicator from a hand-rolled <div> to a
  // real StatusPill (a <span>) -- querying both tags, not just 'div', so this test still finds
  // the real converted markup instead of silently matching nothing. The text content itself is
  // unchanged by the conversion (CSS textTransform doesn't touch textContent), so every
  // assertion below still holds against the real output.
  return [...container.querySelectorAll('div, span')].find(
    d => d.textContent === '✓ Sales reconciled' || /^⚠ Sales sources differ/.test(d.textContent));
}

describe('salesRecon — Sales Ledger leg reads allNetSales, not the phantom prodSales field (2026-12-02)', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = null; root = null; });

  it('shows "✓ Sales reconciled" once DAR + Sales Ledger both have data for the period and agree', async () => {
    const ds = {
      qsrActSummaryRows: [
        { loc: '3708', date: day, sales: 10000 },
        { loc: '6178', date: day, sales: 6000 },
      ],
      salesLedgerRows: [
        { loc: '3708', date: day, allNetSales: 10050 }, // within 2%
        { loc: '6178', date: day, allNetSales: 6020 },
      ],
    };
    ({ container, root } = render(ds));
    const indicator = findIndicator(container);
    expect(indicator).toBeTruthy();
    expect(indicator.textContent).toBe('✓ Sales reconciled');
    expect(indicator.title).toContain('Sales Ledger (all net sales — no product-sales column on this report): $16,070');
    expect(indicator.title).toContain('DAR (Σ product sales): $16,000');
  });

  it('shows "⚠ Sales sources differ" when the two totals genuinely diverge >2%', async () => {
    const ds = {
      qsrActSummaryRows: [{ loc: '3708', date: day, sales: 10000 }],
      salesLedgerRows: [{ loc: '3708', date: day, allNetSales: 12000 }], // 20% off
    };
    ({ container, root } = render(ds));
    const indicator = findIndicator(container);
    expect(indicator).toBeTruthy();
    expect(indicator.textContent).toContain('⚠ Sales sources differ');
  });

  it('shows NO indicator when only one source has data -- count never fakes a reconciliation out of one leg', async () => {
    const ds = { qsrActSummaryRows: [{ loc: '3708', date: day, sales: 10000 }] };
    ({ container, root } = render(ds));
    expect(findIndicator(container)).toBeUndefined();
  });
});
