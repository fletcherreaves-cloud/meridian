// @vitest-environment happy-dom
// @ts-nocheck
// View As Role scoping — the 9-panel gap named in
// memory/master-rbac-release-recommendation-2026-12-05.md §3.2/§4.8 (owner-approved synthesis,
// 2026-12-06 dispatch #88 follow-up): district-lens, composite-indices, trend-report,
// yoy-trends, trends, signals, dar-daypart, aiscan, news all read App.js's raw, unscoped
// `stores` prop at their render site instead of the shared `scopedStores` the admin "View As
// Role" preview sandbox computes (see App.js's own `scopedStores` useMemo, just above
// `rawStores`) — so an admin previewing as a single-store GM still saw the full 27-store
// company list in these 9 panels specifically. Not a live data leak for a REAL restricted login
// (Supabase RLS on `accessible_locs` still narrows actual rows regardless of this prop) — this
// is purely about making the preview sandbox trustworthy to validate the separate, owner-level
// per-role preset decision in progress.
//
// Fixed two ways, per panel:
//  - App.js's render site for all 9 now passes `stores:scopedStores` instead of `stores`
//    (district-lens, dar-daypart, aiscan, news, signals needed ONLY this -- their components
//    already derived their own loc universe correctly from a `stores` prop, so the render-site
//    swap alone closes the gap).
//  - composite-indices, trend-report, trends, yoy-trends didn't even ACCEPT a `stores` prop --
//    each built its picker from a module-level `Object.keys(STORE_NAMES)`/`ALL_STORES` constant.
//    These four needed the `stores` prop added to the component signature AND their
//    ALL_LOCS/ALL_STORES constant re-derived from it (useMemo), on top of the same render-site
//    fix -- same shape as district-lens.js's own 2026-11-11 fix, which these four are now
//    brought into line with.
//
// Per the standing "would this verification still pass if reverted" rule (and following
// dispatch-viewas-scope-batch-2026-11-11/batch2's own precedent of live-rendering a
// representative sample rather than 9+ near-identical mounts): 6 of the 9 are rendered for real
// through ONE parameterized block below, each via the one surface that's ALWAYS in the DOM
// regardless of data/tab state -- the location picker (a native <select>/<option> tree, or a
// pill/table row list) -- and asserted to narrow when `stores` narrows.
//  - news (NewsPanel) gets its own small render test, not the shared parameterized one: its
//    LocationSelector is `mode:'progressive'`, and (per its own pre-existing, deliberately-kept
//    test in news-panel-location-selector.test.js's "shows both stories with All Locations
//    selected") the default 'all' scope intentionally shows every story regardless of the
//    `stores` prop -- that's existing, tested product behavior, not part of this gap, and this
//    file does not touch it. What the `stores` prop DOES control is which State/Patch/Store tiers
//    are even offered to drill into, so this panel's test drills the picker (OK state -> patch
//    tier) instead of reading default-view textContent.
//  - district-lens (DistrictLensPanel) and aiscan (AIBacktestScanner) are NOT re-rendered here:
//    both already had the CORRECT internal `stores`-derived scoping before this dispatch
//    (confirmed by direct code reading, not just carried over from the audit's claim --
//    DistrictLensPanel's own `ALL_LOCS` comment and AIBacktestScanner's own `allowedScan` Set), so
//    their only live change is the App.js render-site prop swap, covered by the grep assertions
//    below plus the same code-reading this file's own header describes.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadHourlyProjectionAccuracy: () => Promise.resolve([]),
    // One dummy article (NOT for GOOD/BAD -- its loc is irrelevant to what's being tested here)
    // so NewsPanel's `articles.length` gate passes and it actually renders its LocationSelector
    // picker, which is gated off entirely when there are zero articles.
    loadNewsMentions: () => Promise.resolve([
      { itemKey: 'dummy', title: 'dummy', url: '', outlet: 'x', published: new Date('2026-08-01'), loc: '9999', locs: ['9999'], signals: [], ambiguous: false, tier: 'local' },
    ]),
    loadQsrActSummary: () => Promise.resolve([]),
    loadOpsLaborSummary: () => Promise.resolve([]),
    loadSettledSalesRows: () => Promise.resolve({ ops: [], ledger: [], labor: [] }),
    loadQsrFob: () => Promise.resolve([]),
    loadOpsCashSheet: () => Promise.resolve([]),
  };
});

const { DARDaypartPanel } = await import('../views/labor-tools.js');
const { NewsPanel } = await import('../views/news-panel.js');
const { CompositeIndicesPanel } = await import('../views/composite-indices.js');
const { TrendExplorerPanel } = await import('../views/trends.js');
const { TrendReportPanel } = await import('../views/trend-report.js');
const { YoyTrendsPanel } = await import('../views/yoy-trends.js');
const { SignalsPanel } = await import('../views/signals.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const GOOD = '3708';   // Ardmore-Broadway
const BAD = '5183';    // Chickasha-So 4th
const GOOD_NAME = 'Ardmore-Broadway';
const BAD_NAME = 'Chickasha-So 4th';

// Each entry renders its real panel with a given `stores` array and returns the mounted
// container's full text, so the same two assertions (scoped -> BAD absent, unscoped -> BAD
// present) apply uniformly across all 7 very differently-shaped components.
const PANELS = [
  {
    name: 'dar-daypart (DARDaypartPanel)',
    render: (stores) => React.createElement(DARDaypartPanel, { stores, ds: { darRows: [] }, settings: {}, onClose: () => {} }),
  },
  {
    name: 'composite-indices (CompositeIndicesPanel)',
    render: (stores) => React.createElement(CompositeIndicesPanel, { stores, ds: {}, onClose: () => {} }),
  },
  {
    name: 'trends (TrendExplorerPanel)',
    render: (stores) => React.createElement(TrendExplorerPanel, { stores, ds: {}, onClose: () => {} }),
  },
  {
    name: 'trend-report (TrendReportPanel)',
    render: (stores) => React.createElement(TrendReportPanel, { stores, ds: {}, onClose: () => {} }),
  },
  {
    name: 'yoy-trends (YoyTrendsPanel)',
    render: (stores) => React.createElement(YoyTrendsPanel, { stores, ds: {}, onClose: () => {} }),
  },
  {
    name: 'signals (SignalsPanel, Projection Accuracy tab)',
    render: (stores) => React.createElement(SignalsPanel, {
      stores, ds: {}, signals: [], customSignalDefs: [], darRows: [], refreshDar: () => {}, initialTab: 'projacc',
    }),
  },
];

// 2026-12-15: Performance Trends' location picker is now a COLLAPSED dropdown (one trigger button,
// store checklist only in the DOM once opened, portaled to document.body) -- open it first, then
// read the whole body. A panel with an always-visible picker has no trigger, so this is a no-op
// for the other panels and their assertions read exactly what they always read.
async function openCollapsedPicker() {
  const t = document.querySelector('[data-location-trigger]');
  if (t) await act(async () => { t.click(); await Promise.resolve(); });
}
const pickerText = () => document.body.textContent;

describe.each(PANELS)('$name — View As Role sandbox: location picker respects the caller\'s actual store scope', ({ render }) => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('scoped to one store (admin previewing as a single-store GM), a second real company store never appears in the picker', async () => {
    await act(async () => { root.render(render([{ loc: GOOD }])); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await openCollapsedPicker();
    expect(pickerText()).toContain(GOOD_NAME);
    expect(pickerText()).not.toContain(BAD_NAME);
  });

  it('unscoped (both stores known — no simulation, or a real unrestricted login), both real stores remain reachable in the picker', async () => {
    await act(async () => { root.render(render([{ loc: GOOD }, { loc: BAD }])); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await openCollapsedPicker();
    expect(pickerText()).toContain(GOOD_NAME);
    expect(pickerText()).toContain(BAD_NAME);
  });
});

describe('news (NewsPanel) — View As Role sandbox: location picker tiers respect the caller\'s actual store scope', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  // GOOD (Ardmore-Broadway) and BAD (Chickasha-So 4th) are both Oklahoma, but in different real
  // supervisor patches ('ZüKarr Eaves' vs 'Krystiana Langford', constants.js SUPERVISOR_PATCHES
  // via supervisorOf()) -- so drilling the progressive picker's OK state tier down to the patch
  // tier is a real, store-scope-sensitive signal even though both stores share a state.
  function clickButton(label) {
    const b = [...container.querySelectorAll('button')].find(x => x.textContent === label);
    expect(b, `button "${label}" not found`).toBeTruthy();
    act(() => { b.click(); });
  }

  it('scoped to one store, the other store\'s patch never appears as a selectable tier', async () => {
    await act(async () => { root.render(React.createElement(NewsPanel, { stores: [{ loc: GOOD }], onClose: () => {} })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    clickButton('OK');
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toContain('ZüKarr Eaves');
    expect(labels).not.toContain('Krystiana Langford');
  });

  it('unscoped (both stores known), both real patches remain selectable -- never changes behavior for a real, unscoped login', async () => {
    await act(async () => { root.render(React.createElement(NewsPanel, { stores: [{ loc: GOOD }, { loc: BAD }], onClose: () => {} })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    clickButton('OK');
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toContain('ZüKarr Eaves');
    expect(labels).toContain('Krystiana Langford');
  });
});

// district-lens and aiscan get no live render here (see header comment -- both already had
// correct internal `stores`-derived scoping before this dispatch, confirmed by direct code
// reading), only the render-site regex check below, alongside the other 7's own render-site
// check, as a cheap regression guard against any of the 9 swaps being reverted.
// All 9 panels, in one place: every render site now reads `scopedStores`, never the raw `stores`.
describe('All 9 audited panels — App.js render sites use scopedStores', () => {
  const appJs = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
  const expectations = [
    ['district-lens', /showDistrictLens&&h\(DistrictLensPanel,\{stores:scopedStores,/],
    ['composite-indices', /routePanel==='composite-indices'&&h\(CompositeIndicesPanel,\{ds:dsView,stores:scopedStores,/],
    ['trend-report', /routePanel==='trend-report'&&h\(TrendReportPanel,\{ds:dsView,stores:scopedStores,/],
    ['yoy-trends', /routePanel==='yoy-trends'&&h\(YoyTrendsPanel,\{ds:dsView,stores:scopedStores,/],
    ['trends', /routePanel==='trends'&&h\(TrendExplorerPanel,\{ds:dsView,stores:scopedStores,/],
    ['signals', /h\(SignalsPanel,\{ds:dsView,stores:scopedStores,/],
    ['dar-daypart', /showDARDaypart&&h\(DARDaypartPanel,\{stores:scopedStores,/],
    ['aiscan', /h\(AIBacktestScanner,\{stores:scopedStores,/],
    ['news', /routePanel==='news'&&h\(NewsPanel,\{stores:scopedStores,/],
  ];
  it.each(expectations)('%s render site uses scopedStores', (_id, re) => {
    expect(appJs).toMatch(re);
  });
});
