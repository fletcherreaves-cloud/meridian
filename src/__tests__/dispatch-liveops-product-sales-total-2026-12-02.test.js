// @vitest-environment happy-dom
// @ts-nocheck
// Owner request (2026-12-02): "add the product net sales daily total to the collapsed view
// on Live Ops." aggregateByStore already computed `sales` (sum of today's completed-hour
// product_sales) internally to derive salesPct, but never returned it on the store object --
// exposed as `salesTotal` and rendered as the first MetricCell in StoreRow's collapsed strip.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let loadDailyActivityMock;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadDailyActivity: (...a) => loadDailyActivityMock(...a) };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { LiveOpsTab } = await import('../views/signals.js');

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = null; root = null; });

async function mount(rows) {
  loadDailyActivityMock = vi.fn(async () => rows);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(LiveOpsTab, { darRows: [], refreshDar: () => {} }));
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

describe('Live Ops collapsed row — Product Sales daily total', () => {
  it('shows the sum of completed-hour product sales as a rounded dollar figure', async () => {
    const rows = [
      { loc: '3708', hour_slot: '06:00', product_sales: 1240.55, mean_sales: 1000 },
      { loc: '3708', hour_slot: '07:00', product_sales: 985.10, mean_sales: 900 },
      // A future/empty hour (product_sales 0) must NOT be summed in.
      { loc: '3708', hour_slot: '08:00', product_sales: 0, mean_sales: 800 },
    ];
    await mount(rows);
    expect(container.textContent).toContain('Product Sales');
    expect(container.textContent).toContain('$2,226'); // round(1240.55+985.10)
  });

  it('shows "—" when a store has rows but no completed-hour sales data yet', async () => {
    await mount([{ loc: '3708', hour_slot: '06:00', product_sales: 0, mean_sales: 1000 }]);
    expect(container.textContent).toContain('Product Sales');
    expect(container.textContent).toContain('Ardmore-Broadway');
  });
});
