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

const { AtAGlance, AAG_CORE_TILE_IDS, AAG_CONTROLS_TILE_IDS } = await import('../views/at-a-glance.js');
const { PatchHeatmap, tileTooltip, tallyStatuses } = await import('../views/patch-heatmap.js');
const { sName, activeStoreLocs } = await import('../constants.js');
const { computeAagGates } = await import('../app/startup-tiers.js');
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

  it('core ready but T3 + T2 not: Sales/Digital/Labor render real figures NOW; Controls, heatmap and alerts still say Loading', () => {
    const ds = withSales({
      salesLedgerRows: [{ loc: '3708', date: recent(1), allNetSales: 5000, dtSales: 3000, mopSales: 1000, kioskSales: 500, delivSales: 500 }],
    });
    const { container, unmount } = mount({ ds, coreReady: true, controlsReady: false, homeReady: false, allStreamsReady: false });
    const t = container.textContent;
    expect(t).toContain('Sales & Guest Counts');
    expect(t).toContain('Digital Sales');
    expect(t).toContain('40.00%'); // real digital mix: (1000+500+500)/5000 -- a real figure, not a placeholder
    const loadingIds = Array.from(container.querySelectorAll('[data-aag-loading]')).map(e => e.getAttribute('data-aag-loading'));
    expect(loadingIds).toContain('patch-heatmap');
    expect(loadingIds).toContain('tolerance');
    expect(loadingIds).toContain('controls'); // ctrl_rows (T3) not in yet
    // Time-to-first-number: the T3 wait is NOT applied to the tiles that never read T3 data.
    for (const id of AAG_CORE_TILE_IDS) expect(loadingIds, `${id} must not wait for T3`).not.toContain(id);
    expect(t).not.toMatch(/stores? at red model health/);
    expect(t).toContain('Loading your data');
    unmount();
  });

  it('controls tile appears once T3 has landed (controlsReady), while the home-only tiles are still placeholders', () => {
    const ds = withSales({});
    const { container, unmount } = mount({ ds, coreReady: true, controlsReady: true, homeReady: false, allStreamsReady: false });
    const ids = Array.from(container.querySelectorAll('[data-aag-loading]')).map(e => e.getAttribute('data-aag-loading'));
    for (const id of AAG_CONTROLS_TILE_IDS) expect(ids).not.toContain(id);
    expect(ids).toContain('patch-heatmap');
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

  describe('roster still pending (device with no persisted storeLifecycle) -- gates come from the REAL computeAagGates', () => {
    const SETTLED = { homeCoreSettled: true, laborMergeSettled: true, standaloneSettled: true, t3Settled: true, homeT2Settled: true, cloudStreamsReady: true };
    // App.js holds `stores` EMPTY while the roster is pending (aagStores returns [] unless rosterReady)
    it('pending: Home shows Loading -- never "No data loaded", $0, 0.00% or "N stores at red" -- even though every stream has landed', () => {
      const g = computeAagGates({ rosterReady: false, ...SETTLED });
      const { container, unmount } = mount({ ds: withSales({}), stores: [], coreReady: g.coreReady, controlsReady: g.controlsReady, homeReady: g.homeReady, allStreamsReady: g.allStreamsReady });
      const t = container.textContent;
      expect(t).toContain('Loading your data');
      expect(t).not.toContain('No data loaded');
      expect(t).not.toContain('Upload Operations Report');
      expect(t).not.toContain('0.00%');
      expect(t).not.toMatch(/\$0(?![\d.,])/);
      expect(t).not.toMatch(/stores? at red model health/);
      expect(container.querySelectorAll('[data-aag-loading]').length).toBeGreaterThan(5);
      unmount();
    });
    it('same render, roster resolved: the placeholders and the loading text are gone', () => {
      const g = computeAagGates({ rosterReady: true, ...SETTLED });
      const { container, unmount } = mount({ ds: withSales({}), coreReady: g.coreReady, controlsReady: g.controlsReady, homeReady: g.homeReady, allStreamsReady: g.allStreamsReady });
      expect(container.querySelectorAll('[data-aag-loading]').length).toBe(0);
      expect(container.textContent).not.toContain('Loading your data');
      unmount();
    });
  });

  it('150 s watchdog (loadStalled): tiles stop hiding behind placeholders, a visible banner says so, and the alert/verdict surfaces STAY OFF', () => {
    const ds = withSales({ salesLedgerRows: [{ loc: '3708', date: recent(1), allNetSales: 5000, dtSales: 5000 }] });
    const { container, unmount } = mount({ ds, coreReady: false, controlsReady: false, homeReady: false, allStreamsReady: false, loadStalled: true });
    const t = container.textContent;
    expect(container.querySelectorAll('[data-aag-loading]').length).toBe(0);          // tiles shown
    expect(container.querySelector('[data-aag-stalled]')).toBeTruthy();                // ...behind a visible banner
    expect(t).toMatch(/Still loading some data/);
    // ...and partial data does NOT bring back the Card 8 verdicts
    expect(t).not.toMatch(/stores? at red model health/);
    expect(t).not.toMatch(/projection commit/i);
    expect(t).not.toMatch(/unknown amount of time/i);
    expect(t).not.toMatch(/auto-sync may be down/i);
    expect(t).not.toContain('Action required');
    expect(t).toMatch(/Still loading — some data has not arrived/); // rule comment says so instead of giving a verdict
    unmount();
  });

  it('once the loader really finishes, the stalled banner goes away even if loadStalled was set', () => {
    const { container, unmount } = mount({ ds: withSales({}), coreReady: true, controlsReady: true, homeReady: true, allStreamsReady: true, loadStalled: true });
    expect(container.querySelector('[data-aag-stalled]')).toBeNull();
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

  function render(stores) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => { root.render(React.createElement(PatchHeatmap, { ds: {}, stores, onOpenStore: NOOP })); });
    return { container, unmount: () => { act(() => { root.unmount(); }); container.remove(); } };
  }

  // Closed stores are removed by #2451's single roster (App.js's aagStores), BEFORE the heatmap sees them; this
  // goes through the real constants.js filter so the pair is tested together.
  const ACTIVE = activeStoreLocs(STORES, undefined, LIFECYCLE).map(x => x);

  it('the active roster drops the closed store, and the header counter sums to the stores SHOWN (3), clean = healthy on every dimension', () => {
    expect(ACTIVE.map(x => x.loc)).toEqual(['3708', '24471', '43380']);
    const { container, unmount } = render(ACTIVE);
    const t = container.textContent;
    expect(t).toContain('1 critical');
    expect(t).toContain('1 watch');
    expect(t).toContain('1 clean');
    const total = ['critical', 'watch', 'clean'].reduce((n, w) => n + Number((t.match(new RegExp('(\\d+) ' + w)) || [0, 0])[1]), 0);
    expect(total).toBe(3);
    expect(t).not.toContain('Lindsay-Wal-Mart');
    unmount();
  });

  it('the heatmap itself does no closure filtering (one roster, one place): handed the closed store it counts it', () => {
    const { container, unmount } = render(STORES);
    const t = container.textContent;
    const total = ['critical', 'watch', 'clean'].reduce((n, w) => n + Number((t.match(new RegExp('(\\d+) ' + w)) || [0, 0])[1]), 0);
    expect(total).toBe(4);
    unmount();
  });

  it('hover shows the tile\'s own figures -- the exact title of the critical store, not just any title', () => {
    const { container, unmount } = render(ACTIVE);
    const titleOf = loc => {
      const els = Array.from(container.querySelectorAll('[title]')).filter(e => (e.getAttribute('title') || '').startsWith(sName(loc) + ' —'));
      expect(els.length, `exactly one tile titled for ${sName(loc)}`).toBe(1);
      return els[0].getAttribute('title');
    };
    // The COMPLETE hover text: verdict line, then every real dimension worst-first with its own figure + verdict.
    expect(titleOf('3708')).toBe([
      `${sName('3708')} — critical: worst is Sales`,
      'Sales: -30.0% vs LY (critical)',
      'Controls: 90 score (healthy)',
      'Speed: 140s vs 140s target (healthy)',
    ].join('\n'));
    // a clean store reads as healthy, with its figures too -- never "No data available"
    const clean = titleOf('24471');
    expect(clean.split('\n')[0]).toBe(`${sName('24471')} — healthy on every dimension`);
    expect(clean).toContain('Sales: +0.0% vs LY (healthy)');
    // the watch store names its worst dimension and carries the same line format
    const watch = titleOf('43380');
    expect(watch.split('\n')[0]).toBe(`${sName('43380')} — watch: worst is Controls`);
    expect(watch).toContain('Controls: 60 score (watch)');
    expect(Array.from(container.querySelectorAll('[title]')).some(e => /No data available/.test(e.getAttribute('title')))).toBe(false);
    unmount();
  });

  it('a patch tile carries its member-store split and says its totals exclude Controls', () => {
    const { container, unmount } = render(ACTIVE);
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

describe('CARD 1 -- App.js wiring (the loader is a closure in a mount effect; behaviour is in startup-tiers.test.js -- this only checks App calls it)', () => {
  const SRC = readFileSync(join(__dirname, '../app/App.js'), 'utf8');

  it('App drives the tiers through runStartupTiers with the seed gate as `seeded`, the real T2_BACKGROUND_STAGES, and its own settle setters', () => {
    expect(SRC).toMatch(/await runStartupTiers\(\{[\s\S]*?backgroundStages: T2_BACKGROUND_STAGES,[\s\S]*?seeded: \(\) => dsSeedRef\.current\.promise,/);
    expect(SRC).toMatch(/t3Settled: \(\) => setT3Settled\(true\)/);
    expect(SRC).toMatch(/t2Settled: \(\) => setCloudStreamsReady\(true\)/);
    expect(SRC).toMatch(/t2HomeSettled: \(\) => setHomeT2Settled\(true\)/);
    expect(SRC).not.toMatch(/const _t3 = _t2\.then\(/);
  });

  it('EVERY standalone ds merge awaits the seed gate -- including loadLaborExceptionsDaily (reviewer: it was missed)', () => {
    for (const fn of ['loadLaborRows', 'loadLaborAnalysisDaily', 'loadLaborExceptionsDaily', 'loadAllNewStoreLaunchPlans']) {
      const m = SRC.match(new RegExp(fn + '\\(\\)\\.then\\(async (?:sbRows|rows)=>\\{[\\s\\S]{0,260}?await dsSeedRef\\.current\\.promise'));
      expect(m, `${fn} must await dsSeedRef`).toBeTruthy();
    }
  });

  it('the seed gate is released by the committed-ds effect, started at mount with an empty-shell timeout, and cancelled on unmount', () => {
    expect(SRC).toMatch(/React\.useEffect\(\(\) => \{ if \(ds\) dsSeedRef\.current\.resolve\(\); \}, \[ds\]\);/);
    expect(SRC).toMatch(/dsSeedRef\.current\.start\(\(\) => \{[\s\S]*?setDs\(prev => prev \|\| makeEmptyDsShell\(\)\);/);
    expect(SRC).toMatch(/return \(\) => dsSeedRef\.current\.cancel\(\);/);
    // dsLatestRef is mirrored from committed state, never written inside a setState updater
    expect(SRC).toMatch(/React\.useEffect\(\(\) => \{ dsLatestRef\.current = ds; \}, \[ds\]\);/);
    expect(SRC).not.toMatch(/dsLatestRef\.current = annotated/);
  });

  it('a restore that answers after the seed deadline is dropped (auto path only), a user re-restore always applies', () => {
    expect(SRC).toMatch(/if \(auto && dsSeedRef\.current\.timedOut\)/);
    expect(SRC).toMatch(/performFullIDBRestore\(\{ auto: true \}\)/);
  });

  it('the heal skips when the committed cache is null/empty, and re-asks as a full load only when behind', () => {
    expect(SRC).toMatch(/_cached && _cached\.length && qsrActCacheBehind\(_cached, qsrActDeltaRows\)[\s\S]{0,300}loadQsrActSummary\(_days, \{ since: null \}\);\s*\n\s*qsrActSince = null;/);
  });

  it('AtAGlance gets the gates from computeAagGates + the watchdog flag, and no bare setTimeout flips a ready flag', () => {
    expect(SRC).toMatch(/h\(AtAGlance,\{[^\n]*coreReady:aagGates\.coreReady,controlsReady:aagGates\.controlsReady,homeReady:aagGates\.homeReady,allStreamsReady:aagGates\.allStreamsReady,loadStalled:aagLoadStalled,/);
    expect(SRC).not.toMatch(/setAagLoadTimedOut/);
  });

  it('App feeds the roster flag into the gates, and the !supabase branch sets the roster AND every settled flag', () => {
    expect(SRC).toMatch(/computeAagGates\(\{ rosterReady, homeCoreSettled,/);
    expect(SRC).toMatch(/if \(!supabase\) \{ setCloudStreamsReady\(true\); setLaborMergeSettled\(true\); setHomeCoreSettled\(true\); setHomeT2Settled\(true\); setT3Settled\(true\); setStandaloneSettled\(true\); dispatchRoster\(\{type:'noSupabase'\}\); return; \}/);
    expect(SRC).toMatch(/\}\)\.catch\(\(\)=>\{\}\)\.finally\(_standaloneDone\);\s*\n\s*\/\/ Roster gate[\s\S]{0,260}_orgConfigBatch\.then\(cfg=>dispatchRoster\(\{type:'cloud',cfg\}\)/);
    expect(SRC).toMatch(/h\(AtAGlance,\{stores:aagStores,closedLocs:aagClosedLocs,/);
  });

  it('startup-tiers exports are re-exported from App (existing importers keep one entry point)', () => {
    expect(App.AAG_LOAD_WATCHDOG_MS).toBeGreaterThan(60000);
    expect(App.T2_BACKGROUND_STAGES.has('T2 lifelenzJobHours')).toBe(true);
    expect(App.T2_BACKGROUND_STAGES.has('T2 smgComments')).toBe(false);
    expect(typeof App.qsrActCacheBehind).toBe('function');
  });
});
