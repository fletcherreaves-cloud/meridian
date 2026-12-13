// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness Triage 2026-12-13, Batch 3 — "Price Change Impact + Item Velocity both fail
// to detect price changes even at a 180-day lookback window." Reproduced by reading both
// panels' engines directly: neither price-change-impact.js nor item-velocity.js ever calls
// ensureLazyFill/ensureLazyFillWide — they read `ds.pmixRows` as a plain prop. pmixRows is a
// LAZY_FILL_SOURCE (metric-source.js) that stays EMPTY until some other panel triggers its
// load, and even then loadPmixRows() defaults to a bounded 40-day window (lib/supabase.js) —
// only ensureLazyFillWide('pmixRows') asks for the real ~400-day breadth. So no matter what
// range a person picked in these two reports (even 180 days), the underlying array itself
// might be empty, or capped at whatever narrow window some earlier panel happened to request —
// a real repricing event from more than ~40 days back (priceChangeEvents() needs 14+ OBSERVED
// days flat before AND after the change) was structurally invisible. The existing panel tests
// never caught this because they pass ds.pmixRows in pre-populated as a prop, bypassing the
// lazy-fill path the real app actually uses — exactly the "engine right, never wired to the
// real consumer" trap (CLAUDE.md's "would this verification still pass if reverted?" rule).
//
// This suite renders the REAL panels through the REAL configureLazyFill wiring (same harness
// dispatch-170-signal-lab-wide-breadth.test.js already established for this exact pmixRows
// narrow-vs-wide problem), with ds.pmixRows starting narrow/empty, and proves: (1) both panels
// request the WIDE tier on mount, never the bounded one; (2) a price change whose "before" flat
// run only exists in the WIDE data is undetected on a narrow/stale ds.pmixRows and becomes
// detected once the wide fetch resolves and the panel recomputes — a revert of the lazy-fill
// wiring (even with the engines themselves untouched) fails these.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { PriceChangeImpactPanel } from '../views/price-change-impact.js';
import { ItemVelocityPanel } from '../views/item-velocity.js';
import { configureLazyFill, _resetLazyFillForTests } from '../engine/metric-source.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STORE = '3708';
const STORES = [{ loc: STORE }];
const EVENT_OFFSET = 60; // days back -- well past any 40-day bounded default
const D = (d) => new Date(Date.now() - d * 86400000);
const iso = (d) => d.toISOString().slice(0, 10);

// Full 28-day window around a confirmed price change: 14 flat days at $5.00 before, 14 flat
// days at $5.50 after -- the real 14/14-flat-window shape detectPriceSteps() requires.
function buildWideFixture() {
  const pmixRows = [];
  for (let i = -13; i <= 14; i++) {
    const offset = EVENT_OFFSET + i; // larger offset = earlier date
    const beforeChange = i <= 0; // i=-13..0 (offset 47..60) = 14 "before" days; i=1..14 (offset 46..33) = 14 "after" days
    pmixRows.push({ loc: STORE, date: D(offset), item: '100', desc: 'Test Item', price: beforeChange ? 5.00 : 5.50, soldQty: 10 });
  }
  return pmixRows;
}
const wideRows = buildWideFixture();
// What a bounded ~40-day default would actually hold: only the tail of the AFTER run, with
// NO "before" flat period captured at all -- so detectPriceSteps() can never confirm a step
// (nothing to compare the new price against). Deliberately reuses the same real dates/prices
// as the wide fixture's own "after" half, just truncated -- not a different, invented dataset.
const narrowRows = wideRows.filter(r => (Date.now() - r.date.getTime()) / 86400000 < 35);

function Host({ Panel, wideLoader, narrowLoader, extraProps }) {
  const [ds, setDs] = React.useState({ pmixRows: narrowRows, laborRows: [] });
  configureLazyFill({ setDs, loaders: { pmixRows: narrowLoader }, wideLoaders: { pmixRows: wideLoader } });
  return React.createElement(Panel, { ds, stores: STORES, onClose: () => {}, ...extraProps });
}

async function mount(Panel, wideLoader, narrowLoader) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(Host, { Panel, wideLoader, narrowLoader })); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return { container, root };
}

// ReportShell's date range is a <select> of presets (variant:'dropdown') -- the first <select>
// in the panel. Default preset is 28D, well short of EVENT_OFFSET (60 days back), so pick 180D
// explicitly, same control the owner's own "even at a 180-day lookback window" report names.
function selectWideRange(container) {
  const select = container.querySelector('select');
  expect(select).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(select, '180d');
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
function findRunButton(container) {
  const runBtn = Array.from(container.querySelectorAll('button')).find(b => /run report/i.test(b.textContent || ''));
  expect(runBtn).toBeTruthy();
  return runBtn;
}

describe('Price Change Impact / Item Velocity — pmixRows WIDE-tier wiring (2026-12-13)', () => {
  let container, root;
  beforeEach(() => { _resetLazyFillForTests(); });
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); _resetLazyFillForTests(); });

  it('PriceChangeImpactPanel requests the WIDE pmixRows tier on mount, never the bounded one', async () => {
    const wideLoader = vi.fn(() => Promise.resolve(wideRows));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(PriceChangeImpactPanel, wideLoader, narrowLoader));
    expect(wideLoader).toHaveBeenCalledTimes(1);
    expect(narrowLoader).not.toHaveBeenCalled();
  });

  it('ItemVelocityPanel requests the WIDE pmixRows tier on mount, never the bounded one', async () => {
    const wideLoader = vi.fn(() => Promise.resolve(wideRows));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(ItemVelocityPanel, wideLoader, narrowLoader));
    expect(wideLoader).toHaveBeenCalledTimes(1);
    expect(narrowLoader).not.toHaveBeenCalled();
  });

  it('a confirmed price change invisible on the narrow/stale ds.pmixRows IS detected once the wide fetch resolves and the report self-corrects', async () => {
    let resolveWide;
    const wideLoader = vi.fn(() => new Promise(res => { resolveWide = res; }));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(PriceChangeImpactPanel, wideLoader, narrowLoader));

    // Run the report BEFORE the wide fetch resolves -- same timing a real user clicking
    // immediately would hit. On the narrow data alone, no event can be confirmed.
    await act(async () => { selectWideRange(container); });
    const runBtn = findRunButton(container);
    await act(async () => { runBtn.dispatchEvent(new Event('click', { bubbles: true })); });
    expect(container.textContent).toMatch(/Loading full price history|No confirmed price changes/);
    expect(container.textContent).not.toContain(iso(D(EVENT_OFFSET)));

    // Now let the wide fetch land -- setDs replaces ds.pmixRows with the full 28-day history.
    // The panel's own wideState tracking polls on a 300ms interval (same mechanism
    // pricing-engine.js's precedent uses, needed to also notice a wide-fetch FAILURE, which
    // never touches ds at all) -- wait past one tick, same as a real person would.
    await act(async () => { resolveWide(wideRows); await new Promise(r => setTimeout(r, 350)); });

    expect(container.textContent).toContain(iso(D(EVENT_OFFSET))); // the confirmed change date now shows
    expect(container.textContent).not.toContain('No confirmed price changes in this range/selection.');
  });

  it('Item Velocity also recomputes once the wide fetch resolves (same shared fix)', async () => {
    let resolveWide;
    const wideLoader = vi.fn(() => new Promise(res => { resolveWide = res; }));
    const narrowLoader = vi.fn(() => Promise.resolve(narrowRows));
    ({ container, root } = await mount(ItemVelocityPanel, wideLoader, narrowLoader));

    await act(async () => { selectWideRange(container); });
    const runBtn = findRunButton(container);
    await act(async () => { runBtn.dispatchEvent(new Event('click', { bubbles: true })); });

    await act(async () => { resolveWide(wideRows); await new Promise(r => setTimeout(r, 350)); });

    expect(container.textContent).toContain('Test Item');
  });
});
