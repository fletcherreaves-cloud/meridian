// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Market Intelligence (features/location-
// intel.js's LocationIntelligence) owner note: "state the represented timeframe explicitly and
// make it selectable (not fixed)." The Avg Daily Sales / Est. Annual Revenue headline figures
// came from a hardcoded 42-day (6-week) trailing window with no UI control and only a generic
// "recent 6 weeks" caption -- never the real date span. liComputeAll now takes an optional
// windowDays param (default 42, exact prior behavior for every pre-existing call site), and
// LocationIntelligence renders a real selector plus the actual date span.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { liComputeAll, LocationIntelligence } from '../features/location-intel.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOC = '3708';
const d = (daysAgo) => new Date(Date.now() - daysAgo * 864e5);

function fixtureDs() {
  return {
    loaded: true,
    laborRows: [
      { loc: LOC, date: d(3), sales: 10000 },
      { loc: LOC, date: d(10), sales: 9000 },
      { loc: LOC, date: d(20), sales: 11000 },
      { loc: LOC, date: d(60), sales: 50000 }, // outside the default 42d window
    ],
  };
}

describe('liComputeAll -- windowDays param (default unchanged)', () => {
  it('defaults to 42 days when windowDays is omitted (every pre-existing call site)', () => {
    const stats = liComputeAll(LOC, fixtureDs(), {});
    expect(stats.windowDays).toBe(42);
    expect(stats.windowWeeks).toBe(6);
    // The d(60) row falls outside 42 days and must not count toward the window.
    expect(stats.salesWindowRows.some(r => r.sales === 50000)).toBe(false);
    expect(stats.salesWindowRows.length).toBe(3);
  });

  it('a wider explicit windowDays pulls in rows the default window excludes', () => {
    const stats = liComputeAll(LOC, fixtureDs(), {}, 90);
    expect(stats.windowDays).toBe(90);
    expect(stats.salesWindowRows.some(r => r.sales === 50000)).toBe(true);
    expect(stats.salesWindowRows.length).toBe(4);
  });

  it('avgWeeklySales divides by the REAL window length in weeks, not a hardcoded 6', () => {
    const ds = { loaded: true, laborRows: [{ loc: LOC, date: d(1), sales: 1400 }] };
    const stats26 = liComputeAll(LOC, ds, {}, 26 * 7); // 26-week window, one $1400 day
    // avgWeeklySales = sum / weeks = 1400 / 26, NOT 1400 / 6 (the old hardcoded divisor).
    expect(stats26.avgWeeklySales).toBeCloseTo(1400 / 26, 6);
  });
});

describe('LocationIntelligence -- real, selectable window + stated real date span', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  async function mount() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(LocationIntelligence, {
        store: { loc: LOC }, allStores: [{ loc: LOC }], ds: fixtureDs(), settings: {},
        scope: 'store', onClose: () => {},
      }));
    });
  }

  it('renders a window-length selector with the 2/4/6/13/26-week options, defaulted to 6W', () => {
    return mount().then(() => {
      const sel = [...container.querySelectorAll('select')].find(s =>
        [...s.options].some(o => o.textContent === '6W window'));
      expect(sel, 'window selector not found').toBeTruthy();
      expect(sel.value).toBe('6');
      const labels = [...sel.options].map(o => o.textContent);
      expect(labels).toEqual(['2W window', '4W window', '6W window', '13W window', '26W window']);
    });
  });

  it('states the real date span next to Avg Daily Sales, not a generic "recent 6 weeks" label', () => {
    return mount().then(() => {
      expect(container.textContent).not.toContain('recent 6 weeks');
      expect(container.textContent).not.toContain('based on 6W avg');
      // The parenthesized "(6W window)" form only comes from the real caption (spanTagInfo +
      // window length) -- distinct from the dropdown's own plain "6W window" option text.
      expect(container.textContent).toContain('(6W window)');
      // A real date (M/D or M/D–M/D) must be present, not just the window label alone.
      expect(container.textContent).toMatch(/\d{1,2}\/\d{1,2}(–\d{1,2}\/\d{1,2})? \(6W window\)/);
    });
  });

  it('widening the window selector to 26W changes the window applied (via a wider liComputeAll call)', async () => {
    await mount();
    const sel = [...container.querySelectorAll('select')].find(s =>
      [...s.options].some(o => o.textContent === '26W window'));
    await act(async () => {
      sel.value = '26';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(sel.value).toBe('26');
    // The caption next to Avg Daily Sales reflects the new window, not just the dropdown's own
    // (still-present) option list.
    expect(container.textContent).toContain('(26W window)');
    expect(container.textContent).not.toContain('(6W window)');
  });
});
