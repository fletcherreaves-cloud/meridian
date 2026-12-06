// @vitest-environment happy-dom
// @ts-nocheck
// Drill-through audit (2026-12-06): the owner's ask was "I should be able to open a panel and
// easily find what I am looking for" -- two gaps, same root cause, different symptom:
//
// 1. DateRangeReport (analytics.js's "Date-Range Comprehensive Report" / routePanel 'report')
//    had a real pill-based LocationSelector but its result rows were range-AGGREGATES ONLY,
//    with no click into daily detail or into the store's own Store Dashboard. Fixed with the
//    same Items/setDrillLoc expand-in-place pattern conversion-efficiency.js already
//    established, PLUS a "Store Dashboard →" deep link via the same goRoute(null)+goStore
//    convention LeaderboardPanel/AttentionPanel already use (wired in App.js, not testable from
//    here -- this file verifies the panel's own onOpenStore(loc) callback fires correctly).
//
// 2. MonthlyProjectionsPanel ("Monthly Proj") was a flat district-wide table with no
//    search/LocationSelector pills to narrow to one store/state/patch. Fixed by reusing the
//    same shared LocationSelector component (components/PanelControls.js, 'progressive' mode)
//    every ReportShell-based report already filters with.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

// This test environment has real Supabase credentials configured, so
// MonthlyProjectionsPanel's own listMonthlyTargetPeriods()/loadMonthlyTargets()/
// loadCustomMetricTargets() calls would otherwise make real network requests on mount -- slow
// and non-deterministic for a unit test, and irrelevant to what this file verifies (the new
// location-filter pills, not period discovery). Stubbed exactly like dispatch-62-monthly-
// targets-editor-2026-11-03.test.js already stubs the same three calls for the same reason.
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listMonthlyTargetPeriods: () => Promise.resolve([]),
    loadMonthlyTargets: () => Promise.resolve({}),
    loadCustomMetricTargets: () => Promise.resolve({}),
  };
});

const { DateRangeReport, MonthlyProjectionsPanel } = await import('../views/analytics.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(Component, props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(Component, props)); });
  return { container, root };
}

describe('DateRangeReport drill-through (dispatch, 2026-12-06)', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  function buildFixture() {
    const STORE = { loc: '3708', name: 'Ardmore-Broadway', opsScore: 80, ctrlScore: 80, p: {}, t: {} };
    const d1 = new Date(); d1.setDate(d1.getDate() - 3); d1.setHours(12, 0, 0, 0);
    const d2 = new Date(d1); d2.setDate(d2.getDate() + 1);
    const laborRows = [
      { loc: '3708', date: d1, sales: 12000, gc: 900 },
      { loc: '3708', date: d2, sales: 15000, gc: 1000 },
    ];
    const ds = { loaded: true, storeIds: ['3708'], laborRows, laborByLoc: {}, targets: {} };
    return { STORE, ds };
  }

  // buildReport() (analytics.js) awaits a REAL `setTimeout(r,0)` mid-build, not just a microtask
  // -- so waiting it out needs an actual macrotask tick (`setTimeout`), not `Promise.resolve()`,
  // which only drains microtasks and never reaches the timer phase. The original two
  // `Promise.resolve()` awaits here happened to be enough wall-clock-adjacent scheduling slack to
  // pass in isolation, but went intermittently red under the full suite's heavier concurrency
  // (confirmed: this test failed in a full-suite run, passed every time run alone or with this
  // file in isolation -- a real race in the test, not in the component). Fixed to match this
  // repo's own established pattern for the exact same situation (e.g.
  // at-a-glance-count-fob-pulse-tile.test.js's `await new Promise(r => setTimeout(r, 0))`).
  it('a "Days" click expands the real daily rows behind the range-aggregate row', async () => {
    const { STORE, ds } = buildFixture();
    ({ container, root } = await mount(DateRangeReport, {
      stores: [STORE], ds, settings: {}, userEvents: {}, onClose: () => {},
    }));
    const genBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
    await act(async () => { genBtn.click(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); });

    const row = container.querySelector('tbody tr');
    expect(row).toBeTruthy();
    expect(row.querySelector('td').textContent).toContain('Ardmore-Broadway');

    const daysBtn = [...row.querySelectorAll('button')].find(b => b.textContent === 'Days');
    expect(daysBtn, 'no Days drill-down button found on the aggregate row').toBeTruthy();
    await act(async () => { daysBtn.click(); });

    // The two real daily sales figures, distinct from the row's own $27,000 (12000+15000) total.
    expect(container.textContent).toContain('$12,000');
    expect(container.textContent).toContain('$15,000');

    const hideBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Hide days');
    expect(hideBtn).toBeTruthy();
  });

  it('"Store Dashboard →" calls onOpenStore with the row\'s real loc, for a deep link into that store\'s own dashboard', async () => {
    const { STORE, ds } = buildFixture();
    let opened = null;
    ({ container, root } = await mount(DateRangeReport, {
      stores: [STORE], ds, settings: {}, userEvents: {}, onClose: () => {},
      onOpenStore: (loc) => { opened = loc; },
    }));
    const genBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
    await act(async () => { genBtn.click(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); });

    const openBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Store Dashboard'));
    expect(openBtn, 'no Store Dashboard deep-link button found').toBeTruthy();
    await act(async () => { openBtn.click(); });

    expect(opened).toBe('3708');
  });

  it('renders with no "Store Dashboard" button when onOpenStore is not supplied (no dead click target)', async () => {
    const { STORE, ds } = buildFixture();
    ({ container, root } = await mount(DateRangeReport, {
      stores: [STORE], ds, settings: {}, userEvents: {}, onClose: () => {},
    }));
    const genBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
    await act(async () => { genBtn.click(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); });

    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Store Dashboard'))).toBe(false);
  });
});

describe('MonthlyProjectionsPanel location filter (dispatch, 2026-12-06)', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  function buildFixture() {
    const stores = [
      { loc: '3708', name: 'Ardmore-Broadway' },
      { loc: '5183', name: 'Durant' },
    ];
    const ds = {
      loaded: true,
      monthlyTargets: {
        '3708': { _year: 2026, _month: 11, tProdSales: 100000 },
        '5183': { _year: 2026, _month: 11, tProdSales: 90000 },
      },
    };
    return { stores, ds };
  }

  async function render(props) {
    ({ container, root } = await mount(MonthlyProjectionsPanel, props));
    // The panel resolves its initial selPeriod inside listMonthlyTargetPeriods().then(...) --
    // one microtask tick past the mount render (same wait dispatch-62's own render() helper
    // uses), needed before the flat-view grid (driven by selPeriod/mt) settles.
    await act(async () => { await Promise.resolve(); });
  }

  it('renders the shared LocationSelector pills and narrows the grid to one store on pick', async () => {
    const { stores, ds } = buildFixture();
    await render({ ds, stores, settings: {}, onClose: () => {}, embedded: true });

    // Both stores show in the unfiltered grid.
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('Durant');

    // The pill picker itself must be present (its own "All Locations" pill, same component
    // every ReportShell-based report already uses).
    const allPill = [...container.querySelectorAll('button')].find(b => b.textContent === 'All Locations');
    expect(allPill, 'no LocationSelector "All Locations" pill found').toBeTruthy();

    // 'progressive' mode reveals one tier at a time (All -> State -> Patch -> Store): 3708 is a
    // real OK store, in the 'Zukarr Eaves' seed supervisor group (constants.js's
    // DEF_SETTINGS.supervisorGroups -- the live-aware supervisorOf()'s seed fallback, which
    // takes priority over INV_ORG_COORDS['3708'].sup once any seed entry exists for the loc), so
    // the store pill only appears after clicking through its real State then Patch pill, same as
    // a person using the control would have to.
    const statePill = [...container.querySelectorAll('button')].find(b => b.textContent === 'OK');
    expect(statePill, 'no OK state pill found').toBeTruthy();
    await act(async () => { statePill.click(); });

    const patchPill = [...container.querySelectorAll('button')].find(b => b.textContent === 'Zukarr Eaves');
    expect(patchPill, 'no Zukarr Eaves patch pill found').toBeTruthy();
    await act(async () => { patchPill.click(); });

    const storePill = [...container.querySelectorAll('button')].find(b => (b.textContent || '').includes('3708'));
    expect(storePill, 'no per-store pill found').toBeTruthy();
    await act(async () => { storePill.click(); });

    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).not.toContain('Durant');

    // A "clear filter" affordance appears once narrowed, and restores the full grid.
    const clearBtn = [...container.querySelectorAll('button')].find(b => (b.textContent || '').includes('Clear filter'));
    expect(clearBtn).toBeTruthy();
    await act(async () => { clearBtn.click(); });
    expect(container.textContent).toContain('Durant');
  });
});
