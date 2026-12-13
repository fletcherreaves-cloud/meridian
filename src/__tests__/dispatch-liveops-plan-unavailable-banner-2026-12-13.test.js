// @vitest-environment happy-dom
// @ts-nocheck
// Batch 4 / Wren, 2026-12-13 — DAR-pause ripple audit finding #3 (memory/finding-dar-pause-
// ripple-audit-2026-12-12.md): "Signals LiveOps 'Pace vs Plan' card has silently vanished since
// Nov 17." intradayPace() correctly returns null once every row is LifeLenz/manual-fallback
// (neither fallback shape carries QSRSoft's own proj_sales_dollars/proj_total_transactions),
// but the UI used to show NOTHING at all in that case — no error, no placeholder. This covers
// the fix: an explicit "Pace vs Plan unavailable" banner at the district level, and a "paused"
// (not a bare "—") Sales Pace label per store, both specifically when every row is
// fallback-sourced (`_src: 'lifelenz'|'manual'`) rather than for any other reason a value might
// be null.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LiveOpsTab } from '../views/signals.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function todayStr() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = null; root = null;
});

function mount(darRows) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root.render(React.createElement(LiveOpsTab, { darRows, refreshDar: () => {} })); });
  return container;
}

describe('LiveOpsTab — honest "plan unavailable" state during the DAR compliance pause', () => {
  it('shows the "Pace vs Plan unavailable" banner (not silence) when every row is LifeLenz-fallback', () => {
    const rows = [1, 2, 3].map(h => ({
      loc: '3708', hour_slot: String(h).padStart(2, '0') + ':00',
      product_sales: 500, trans_scrubbed: 40, _src: 'lifelenz',
      // no proj_sales_dollars / proj_total_transactions -- the fallback shape never carries them
    }));
    const el = mount(rows);
    expect(el.textContent).toMatch(/Pace vs Plan unavailable/i);
    expect(el.textContent).toMatch(/schedule-paused/i);
    // Actual sales still show -- this is "no plan," not "no data"
    expect(el.textContent).toMatch(/\$1,500/);
  });

  it('shows "paused" (not a bare dash) for Sales Pace on an all-fallback store', () => {
    const rows = [1, 2].map(h => ({
      loc: '3708', hour_slot: String(h).padStart(2, '0') + ':00',
      product_sales: 500, trans_scrubbed: 40, _src: 'lifelenz',
    }));
    const el = mount(rows);
    expect(el.textContent).toMatch(/paused/);
  });

  it('renders the REAL Pace vs Plan cards (no banner) when real QSRSoft projection data is present', () => {
    const rows = [1, 2].map(h => ({
      loc: '3708', hour_slot: String(h).padStart(2, '0') + ':00',
      product_sales: 500, mean_sales: 480, transactions: 40,
      proj_sales_dollars: 450, proj_total_transactions: 38,
      // no _src tag -- real QSRSoft tier-1 rows never carry one
    }));
    const el = mount(rows);
    expect(el.textContent).not.toMatch(/Pace vs Plan unavailable/i);
    expect(el.textContent).toMatch(/Pace vs Plan/i);
    expect(el.textContent).not.toMatch(/>paused</);
  });
});
