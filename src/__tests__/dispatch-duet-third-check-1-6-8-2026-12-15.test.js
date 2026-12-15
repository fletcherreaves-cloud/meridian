// @vitest-environment happy-dom
// @ts-nocheck
// Duet "third check" cards 1 / 6 / 8 (observed on v6.146, 2026-12-15) -- At-A-Glance load-state fixes.
//
//   CARD 8  while loading, At a Glance said "No data loaded -- Upload Operations Report" and "27 stores at red
//           model health" and the Patch Heatmap showed grey "?" tiles, then switched to real figures.
//           -> the page now renders a plain "Loading..." state until App.js's loader has COMMITTED the streams
//              each tile reads (coreReady / homeReady / allStreamsReady props).
//   CARD 6  Patch Heatmap hover said "No data available" / one-word verdicts, the header counter summed to 28
//           against 27 stores (a closed store was counted), and two patch tiles said "All dimensions healthy"
//           while 0 stores were clean.
//           -> tile hover shows the tile's own figures; closed stores are excluded; patch tiles carry their
//              member split.
//   CARD 1  numbers change between loads. Root causes fixed in App.js (structural guards below, same precedent as
//           dispatch-ataglance-loading-race-watermark-commit-2026-12-15.test.js, since the startup loader is a
//           closure inside App's mount effect) + the Service tile now reads the MCP stream (real render).
//
// Every UI test renders the REAL AtAGlance / PatchHeatmap component -- per this repo's "would this still pass if
// reverted" rule a test of the helper alone could not tell "fixed" from "fixed but never wired in".
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, supabase: null };
});

const { AtAGlance, AAG_CORE_TILE_IDS } = await import('../views/at-a-glance.js');
const { PatchHeatmap, tileTooltip, tallyStatuses } = await import('../views/patch-heatmap.js');
const App = await import('../app/App.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const baseProps = {
  stores: [{ loc: '3708' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: recent(10), e: recent(1) },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP,
  viewAsAltitude: 'district',
};
const withSales = extra => ({ loaded: true, qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }], ...extra });

function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ...props })); });
  return { container, unmount: () => { act(() => { root.unmount(); }); container.remove(); } };
}

describe('CARD 8 -- At a Glance shows a plain loading state, never a verdict, before the loader has delivered', () => {
  beforeEach(() => localStorage.clear());

  const EMPTY = { loaded: false, laborRows: [], qsrActSummaryRows: [] };

  it('empty ds + loader NOT done: "Loading your data...", and none of the three offending strings', () => {
    const { container, unmount } = mount({ ds: EMPTY, coreReady: false, homeReady: false, allStreamsReady: false });
    const t = container.textContent;
    expect(t).toContain('Loading your data');
    expect(t).not.toContain('No data loaded');
    expect(t).not.toContain('Upload Operations Report');
    expect(t).not.toMatch(/stores? at red model health/);
    expect(t).not.toMatch(/no data loaded — check connection/i);
    unmount();
  });

  it('SAME empty ds + loader DONE: the "No data loaded" prompt IS shown (the gate, not a deletion, is what changed)', () => {
    const { container, unmount } = mount({ ds: EMPTY, coreReady: true, homeReady: true, allStreamsReady: true });
    expect(container.textContent).toContain('No data loaded');
    unmount();
  });

  it('cached/partial ds + loader not done: every grid tile is a "Loading..." placeholder, no $0 / 0.00% / red alerts', () => {
    const ds = withSales({
      salesLedgerRows: [{ loc: '3708', date: recent(1), allNetSales: 5000, dtSales: 5000 }], // channel row with NO digital -> used to read 0.00%
    });
    const { container, unmount } = mount({ ds, coreReady: false, homeReady: false, allStreamsReady: false });
    const t = container.textContent;
    expect(container.querySelectorAll('[data-aag-loading]').length).toBeGreaterThan(5);
    expect(t).toContain('Loading…');
    expect(t).not.toContain('0.00%');
    expect(t).not.toMatch(/stores? at red model health/);
    expect(t).not.toMatch(/projection commit/i);
    expect(t).not.toMatch(/unknown amount of time/i);
    expect(t).not.toContain('Action required');
    unmount();
  });

  it('core ready but T2 not: sales/digital/controls/labor render real figures, heatmap + alerts still say Loading', () => {
    const ds = withSales({
      salesLedgerRows: [{ loc: '3708', date: recent(1), allNetSales: 5000, dtSales: 3000, mopSales: 1000, kioskSales: 500, delivSales: 500 }],
    });
    const { container, unmount } = mount({ ds, coreReady: true, homeReady: false, allStreamsReady: false });
    const t = container.textContent;
    expect(t).toContain('Sales & Guest Counts');
    expect(t).toContain('Digital Sales');
    expect(t).toContain('40.00%'); // real digital mix: (1000+500+500)/5000 -- a real figure, not a placeholder
    // the heatmap + the T2-fed tiles are still placeholders
    const loadingIds = Array.from(container.querySelectorAll('[data-aag-loading]')).map(e => e.getAttribute('data-aag-loading'));
    expect(loadingIds).toContain('patch-heatmap');
    expect(loadingIds).toContain('tolerance');
    for (const id of AAG_CORE_TILE_IDS) expect(loadingIds, `${id} must not be a placeholder once core is ready`).not.toContain(id);
    expect(t).not.toMatch(/stores? at red model health/);
    expect(t).toContain('Loading your data');
    unmount();
  });

  it('everything ready: placeholders are gone and the verdict/alert surfaces return', () => {
    const ds = withSales({});
    const { container, unmount } = mount({ ds, coreReady: true, homeReady: true, allStreamsReady: true });
    expect(container.querySelectorAll('[data-aag-loading]').length).toBe(0);
    expect(container.textContent).not.toContain('Loading your data');
    expect(container.textContent).toContain('Patch Heatmap');
    expect(container.textContent).toContain('Action Checklist');
    unmount();
  });

  it('omitted props default to READY (every pre-existing caller/test renders exactly as before)', () => {
    const { container, unmount } = mount({ ds: withSales({}) });
    expect(container.querySelectorAll('[data-aag-loading]').length).toBe(0);
    unmount();
  });
});

describe('CARD 1 -- the Service tile reads the MCP stream, so R2P / DT Parked have a post-pause source', () => {
  beforeEach(() => localStorage.clear());

  it('R2P, DT Parked and OEPE come from qsrMcpServiceTimeStatsRows when nothing else covers the day', () => {
    const ds = withSales({
      qsrMcpServiceTimeStatsRows: [
        // real MCP row shape (loadQsrMcpServiceTimeStats): r2p 95.0389 is the value measured EXACT against QSRSoft's own
        // DAR-derived R2P for store 3708 on 2026-11-16; dtPctPullForward 0.1342 == QSRSoft park 0.1342.
        { loc: '3708', date: recent(1), oepeNoPark: 150, r2p: 95.0389, dtPctPullForward: 0.1342, kvsTimePerTran: 40 },
      ],
    });
    const { container, unmount } = mount({ ds });
    const t = container.textContent;
    expect(t).toContain('95s');      // R2P (was "—" on every post-pause day)
    expect(t).toContain('13.42%');   // DT Parked (was "—")
    expect(t).toContain('150s');     // OEPE w/o parked
    unmount();
  });

  it('a layer that already covers the day still WINS over the MCP fallback (auto-first order unchanged)', () => {
    const ds = withSales({
      glimpseRows: [{ loc: '3708', date: recent(1), oepe: 120 }],
      qsrMcpServiceTimeStatsRows: [{ loc: '3708', date: recent(1), oepeNoPark: 150, r2p: 95.0389 }],
    });
    const { container, unmount } = mount({ ds });
    expect(container.textContent).toContain('120s');
    expect(container.textContent).not.toContain('150s');
    unmount();
  });
});

describe('CARD 6 -- Patch Heatmap', () => {
  beforeEach(() => localStorage.clear());

  // store.p / store.t are the same objects buildStore produces (see storeDimensions()).
  const mk = (loc, { pSales, pLY, labor, ctrl, oepe }) => ({
    loc, pSales, pLY, p: { laborPct: labor, oepe }, t: { tFOBTarget: 0.04, tOepe: 140, tLaborPct: 0.22 }, ctrlScore: ctrl,
  });
  // 3708 + 24471 + 43380 are one real patch (ZüKarr Eaves); 18213 is the CLOSED Lindsay-Wal-Mart.
  const STORES = [
    mk('3708',  { pSales: 70,  pLY: 100, labor: 0.22, ctrl: 90, oepe: 140 }),  // sales -30% -> critical
    mk('24471', { pSales: 100, pLY: 100, labor: 0.22, ctrl: 95, oepe: 140 }),  // clean on everything
    mk('43380', { pSales: 100, pLY: 100, labor: 0.22, ctrl: 60, oepe: 140 }),  // controls 60 -> watch
    mk('18213', { pSales: 10,  pLY: 100, labor: 0.22, ctrl: 10, oepe: 140 }),  // closed store: must not be counted
  ];
  const LIFECYCLE = { '18213': '2026-11-10' };

  function render(stores, settings) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => { root.render(React.createElement(PatchHeatmap, { ds: {}, stores, settings, onOpenStore: NOOP })); });
    return { container, unmount: () => { act(() => { root.unmount(); }); container.remove(); } };
  }

  it('header counter sums to the stores SHOWN (closed store excluded), and clean = healthy on every dimension', () => {
    const { container, unmount } = render(STORES, { storeLifecycle: LIFECYCLE });
    const t = container.textContent;
    expect(t).toContain('1 critical');
    expect(t).toContain('1 watch');
    expect(t).toContain('1 clean');
    const total = ['critical', 'watch', 'clean'].reduce((n, w) => n + Number((t.match(new RegExp('(\\d+) ' + w)) || [0, 0])[1]), 0);
    // store tiles = grid cells that carry a title but are not the patch row
    expect(total).toBe(3);
    expect(t).not.toContain('Lindsay-Wal-Mart');
    unmount();
  });

  it('REVERT CHECK: with no lifecycle the closed store IS counted (28-vs-27 symptom) -- proves the filter is what fixes it', () => {
    const { container, unmount } = render(STORES, { storeLifecycle: {} });
    const t = container.textContent;
    const total = ['critical', 'watch', 'clean'].reduce((n, w) => n + Number((t.match(new RegExp('(\\d+) ' + w)) || [0, 0])[1]), 0);
    expect(total).toBe(4);
    unmount();
  });

  it('hover shows the tile\'s own figures -- never "No data available" for a tile that has data', () => {
    const { container, unmount } = render(STORES, { storeLifecycle: LIFECYCLE });
    const titles = Array.from(container.querySelectorAll('[title]')).map(e => e.getAttribute('title'));
    expect(titles.some(x => /No data available/.test(x))).toBe(false);
    const crit = titles.find(x => x.startsWith('3708') || /Ardmore-Broadway|Tishomingo/i.test(x.split('\n')[0]) && /critical/.test(x));
    expect(crit, 'critical store tile title').toBeTruthy();
    expect(crit).toContain('Sales: -30.0% vs LY');
    expect(crit).toMatch(/Controls: 90 score \(healthy\)/);
    unmount();
  });

  it('a patch tile carries its member-store split and says its totals exclude Controls', () => {
    const { container, unmount } = render(STORES, { storeLifecycle: LIFECYCLE });
    const patchTitle = Array.from(container.querySelectorAll('[title]')).map(e => e.getAttribute('title')).find(x => /patch \(totals/.test(x));
    expect(patchTitle).toBeTruthy();
    expect(patchTitle).toContain('Stores: 1 critical · 1 watch · 1 clean');
    unmount();
  });

  it('tileTooltip: unknown (zero real dimensions) is the ONLY case that says nothing landed', () => {
    expect(tileTooltip('X', { key: 'unknown', dims: [] })).toMatch(/no Sales \/ FOB \/ Labor \/ Speed \/ Controls figure/);
    const s = { key: 'warn', label: 'Labor', dims: [{ label: 'Sales', band: 100, detail: '+1.0% vs LY' }, { label: 'Labor', band: 60, detail: '24.00% vs 22.00% target' }] };
    const out = tileTooltip('Store', s);
    expect(out.split('\n')[0]).toBe('Store — watch: worst is Labor');
    expect(out).toContain('Labor: 24.00% vs 22.00% target (watch)');
    expect(out.indexOf('Labor:')).toBeLessThan(out.indexOf('Sales:')); // worst first
  });

  it('tallyStatuses is the one function behind both the header and the patch split', () => {
    expect(tallyStatuses([{ status: { key: 'crit' } }, { status: { key: 'crit' } }, { status: { key: 'clean' } }, { status: { key: 'unknown' } }]))
      .toEqual({ crit: 2, warn: 0, clean: 1, unknown: 1 });
  });
});

describe('CARD 1 -- App.js startup loader (structural guards against the live source; the loader is a closure in a mount effect)', () => {
  const SRC = readFileSync(join(__dirname, '../app/App.js'), 'utf8');

  it('every _flushDs() that follows a network stage first awaits the ds seed gate', () => {
    expect(SRC).toMatch(/await dsSeedRef\.current\.promise;\s*\n\s*_flushDs\(\); \/\/ T1/);
    expect(SRC).toMatch(/performFullIDBRestore[\s\S]*?dsSeedRef\.current\.resolve\(\)/);
  });

  it('standalone mount-effect merges also wait on the gate before touching ds', () => {
    expect(SRC).toMatch(/loadLaborRows\(\)\.then\(async sbRows=>\{\s*await dsSeedRef\.current\.promise;/);
    expect(SRC).toMatch(/loadLaborAnalysisDaily\(\)\.then\(async sbRows=>\{[\s\S]{0,120}await dsSeedRef\.current\.promise;/);
    expect(SRC).toMatch(/loadAllNewStoreLaunchPlans\(\)\.then\(async rows=>\{[\s\S]{0,120}await dsSeedRef\.current\.promise;/);
  });

  it('T3 starts right after T1 (concurrent with T2), flushes + settles on its OWN completion', () => {
    expect(SRC).not.toMatch(/const _t3 = _t2\.then\(/);
    expect(SRC).toMatch(/const _t3Start = performance\.now\(\);\s*\n\s*const _t3 = Promise\.allSettled\(\[/);
    expect(SRC).toMatch(/\]\)\.then\(\(\) => \{\s*\n\s*_flushDs\(\);[^\n]*\n[^\n]*\n\s*setT3Settled\(true\);/);
  });

  it('T2 is split: _t2 (cloudStreamsReady) still awaits EVERY stage; _t2Home awaits all but the background set', () => {
    expect(SRC).toMatch(/const _t2 = Promise\.all\(_t2Timed\.map\(\(\[, p\]\) => p\)\);/);
    expect(SRC).toMatch(/_t2Home = Promise\.all\(_t2Timed\.filter\(\(\[label\]\) => !T2_BACKGROUND_STAGES\.has\(label\)\)/);
    expect(SRC).toMatch(/setHomeT2Settled\(true\)/);
    // cloudStreamsReady's own meaning/timing is untouched
    expect(SRC).toMatch(/_t2\.then\(\(\) => \{\s*\n\s*_t2Done = performance\.now\(\);\s*\n\s*_flushDs\(\);[\s\S]{0,1500}setCloudStreamsReady\(true\);/);
  });

  it('every T2_BACKGROUND_STAGES label is a real T2 stage, and none of them is a ds key At a Glance / the heatmap read', () => {
    const stageLabels = [...SRC.matchAll(/\['(T2 [A-Za-z0-9]+)', _st[A-Za-z0-9]+\]/g)].map(m => m[1]);
    expect(stageLabels.length).toBeGreaterThanOrEqual(40);
    for (const l of App.T2_BACKGROUND_STAGES) expect(stageLabels, `${l} is not a real T2 stage`).toContain(l);
    const aag = readFileSync(join(__dirname, '../views/at-a-glance.js'), 'utf8') + readFileSync(join(__dirname, '../views/patch-heatmap.js'), 'utf8');
    for (const key of ['complianceAuditRows', 'scheduleVarianceRows', 'jobHours', 'employeePerformanceRows', 'payrollReadinessRows', 'daypartActivityRows', 'voiceDaypart', 'squadleChecklistRows', 'hmeDtRows']) {
      expect(aag, `${key} is read by AtAGlance/PatchHeatmap -- its stage cannot be background`).not.toMatch(new RegExp('ds\\??\\.' + key));
    }
  });

  it('fail-open: a loader that never settles does not leave "Loading..." forever (own flag, never touches cloudStreamsReady)', () => {
    expect(SRC).toMatch(/setTimeout\(\(\) => setAagLoadTimedOut\(true\), AAG_LOAD_WATCHDOG_MS\)/);
    expect(App.AAG_LOAD_WATCHDOG_MS).toBeGreaterThan(60000);
    expect(SRC).not.toMatch(/setAagLoadTimedOut[\s\S]{0,80}setCloudStreamsReady/);
  });

  it('the home gate props AtAGlance receives are the loader\'s own settle flags', () => {
    expect(SRC).toMatch(/h\(AtAGlance,\{[^}]*coreReady:aagLoadTimedOut\|\|\(homeCoreSettled&&t3Settled&&laborMergeSettled&&standaloneSettled\),homeReady:aagLoadTimedOut\|\|\([^)]*homeT2Settled\),allStreamsReady:aagLoadTimedOut\|\|cloudStreamsReady,/);
    expect(SRC).toMatch(/_flushDs\(\); \/\/ T1: 5 stages → 1 commit\s*\n\s*setHomeCoreSettled\(true\);/);
  });
});

describe('CARD 1 -- stale-cache heal for a frozen rollup (the since-delta path that returned [] forever)', () => {
  const NOW = Date.parse('2026-12-15T18:00:00Z');
  const d = s => ({ date: new Date(s + 'T00:00:00Z') });

  it('qsrActCacheBehind: cache + delta both end in November -> behind (do a full load with tail fill)', () => {
    expect(App.qsrActCacheBehind([d('2026-11-17'), d('2026-11-16')], [], NOW)).toBe(true);
  });
  it('qsrActCacheBehind: a current cache is NOT behind (healthy stream pays zero extra requests)', () => {
    expect(App.qsrActCacheBehind([d('2026-12-14')], [], NOW)).toBe(false);
    expect(App.qsrActCacheBehind([d('2026-11-17')], [d('2026-12-14')], NOW)).toBe(false);
  });
  it('qsrActCacheBehind: an EMPTY cache with a watermark (cache cleared, watermark kept) is behind -> full load', () => {
    expect(App.qsrActCacheBehind([], [], NOW)).toBe(true);
    expect(App.qsrActCacheBehind(undefined, undefined, NOW)).toBe(true);
  });

  it('_stQsrsoftActSummary redoes the call as a full load (since:null) when the cache is behind', () => {
    const SRC = readFileSync(join(__dirname, '../app/App.js'), 'utf8');
    expect(SRC).toMatch(/if \(qsrActCacheBehind\(_cached, qsrActDeltaRows\)\) \{[\s\S]{0,400}loadQsrActSummary\(_days, \{ since: null \}\);\s*\n\s*qsrActSince = null;/);
    // and the empty-delta early return only applies when that heal did NOT run
    expect(SRC).toMatch(/qsrActSince = null;\s*\n\s*\}\s*\n\s*\}\s*\n\s*if \(qsrActSince && !qsrActDeltaRows\.length\) return;/);
  });
});
