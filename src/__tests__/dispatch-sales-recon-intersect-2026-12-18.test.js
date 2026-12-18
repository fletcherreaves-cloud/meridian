// @vitest-environment happy-dom
// @ts-nocheck
// v6.248 -- the "Sales sources differ" badge summed DAR and the emailed Sales Ledger independently over the
// whole window. The ledger lags the DAR by a day, so "2 days vs 1 day" read as a ~50% disagreement that was
// not real (measured 2026-12-18). It now reconciles only over (store, day) pairs BOTH sources cover.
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
const d16 = new Date(2026, 11, 16), d17 = new Date(2026, 11, 17), d22 = new Date(2026, 11, 22);

function render(ds) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(h(AtAGlance, {
      stores: [{ loc: '3708' }, { loc: '6178' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
      dateRange: { s: d16, e: d22, label: 'This Week' }, ds: { loaded: true, ...ds },
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
    }));
  });
  return { container, root };
}
const pill = (c) => [...c.querySelectorAll('div, span')].find(d => d.textContent === '✓ Sales reconciled' || /^⚠ Sales sources differ/.test(d.textContent));

describe('salesRecon intersects (store, day) pairs before summing (v6.248)', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = root = null; });

  const dar = (extra = []) => [
    { loc: '3708', date: d16, sales: 10000 }, { loc: '6178', date: d16, sales: 6000 },
    { loc: '3708', date: d17, sales: 10500 }, { loc: '6178', date: d17, sales: 6200 }, ...extra,
  ];

  it('ledger lags a day: the one shared day agrees -> reconciled (was ~50% "differs")', () => {
    ({ container, root } = render({
      qsrActSummaryRows: dar(),
      salesLedgerRows: [{ loc: '3708', date: d16, allNetSales: 10050 }, { loc: '6178', date: d16, allNetSales: 6020 }],
    }));
    const p = pill(container);
    expect(p).toBeTruthy();
    expect(p.textContent).toBe('✓ Sales reconciled');
    expect(p.title).toContain('2 store-days');
    expect(p.title).toContain('DAR (Σ product sales): $16,000');          // Dec 16 only, not Dec 16 + 17
    expect(p.title).toContain('$16,070');
  });

  it('a real disagreement on the shared day is still flagged', () => {
    ({ container, root } = render({
      qsrActSummaryRows: dar(),
      salesLedgerRows: [{ loc: '3708', date: d16, allNetSales: 14000 }, { loc: '6178', date: d16, allNetSales: 6020 }],
    }));
    expect(pill(container).textContent).toContain('⚠ Sales sources differ');
  });

  it('no (store, day) pair in common -> no pill at all, never "differs"', () => {
    ({ container, root } = render({
      qsrActSummaryRows: [{ loc: '3708', date: d17, sales: 10500 }],
      salesLedgerRows: [{ loc: '3708', date: d16, allNetSales: 10050 }],
    }));
    expect(pill(container)).toBeUndefined();
    expect(container.textContent).not.toContain('Sales sources differ');
  });

  it('a store only one source has on a shared day is not counted against the other', () => {
    ({ container, root } = render({
      qsrActSummaryRows: dar(),
      salesLedgerRows: [{ loc: '3708', date: d16, allNetSales: 10050 }],       // 6178 missing from the ledger
    }));
    expect(pill(container).textContent).toBe('✓ Sales reconciled');
  });
});
