// @vitest-environment happy-dom
// @ts-nocheck
// Duet third-check cards 5, 13, 4 (observed on v6.146, fixed in v6.151; 2026-12-15). Every assertion here drives the REAL consumer
// (DistrictGrid / StoreCard render, computeWeeklyTrend, the pipeline roster helper App.js calls) and
// fails if the fix is reverted -- see each describe's own note.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { DistrictGrid, StoreCard } from '../views/store-dash.js';
import { activeBuildLocs, dsAutoStoreIds, annotateAutoFirstFlags, buildStore, buildDrillStore } from '../engine/pipeline.js';
import { STORE_NAMES, FALLBACK_STORE_LIFECYCLE, lazyRoster, isStoreActive, isStoreActiveInWindow, locsForWindow, activeStoreLocs, activeStoreCount, setLiveStoreLifecycle, setLiveStoreOpenDates } from '../constants.js';
import { TabDigestRow } from '../views/store-analytics.js';
import { BullseyeTile } from '../views/bullseye-tile.js';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadQsrRawItemDetail: () => Promise.resolve([]), loadQsrVarianceStat: () => Promise.resolve([]) };
});
const { AtAGlance, moversBehindLabel, computeWeeklyTrend } = await import('../views/at-a-glance.js');
const h = React.createElement;
const NOOP = () => {};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The REAL live values (org_config 'app_settings', service-role read 2026-12-15).
const LIFECYCLE = { '18213': '2026-11-10' };
const OPEN_DATES = { '44689': '2026-11-16' };
const SETTINGS = { storeLifecycle: LIFECYCLE, storeOpenDates: OPEN_DATES };
const TODAY = new Date('2026-12-15T19:20:00Z');

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = undefined; });
function mount(el) { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); act(() => root.render(el)); }

describe('card 5 -- ONE active-store roster (constants.js)', () => {
  it('STORE_NAMES stays the full NAME registry (28, closed 18213 included) -- history/sName still resolve', () => {
    expect(Object.keys(STORE_NAMES).length).toBe(28);
    expect(STORE_NAMES['18213']).toBe('Lindsay-Wal-Mart');
  });
  it('the active roster is 27: 18213 out (closed 2026-11-10), 44689 in (open since 2026-11-16)', () => {
    const act27 = activeStoreLocs(null, TODAY, LIFECYCLE, OPEN_DATES);
    expect(act27).toHaveLength(27);
    expect(activeStoreCount(TODAY, LIFECYCLE, OPEN_DATES)).toBe(27);
    expect(act27).not.toContain('18213');
    expect(act27).toContain('44689');
  });
  it('is date-aware: before the close date 18213 is still active, before the open date 44689 is not', () => {
    const early = new Date('2026-11-01T12:00:00Z');
    expect(isStoreActive('18213', early, LIFECYCLE, OPEN_DATES)).toBe(true);
    expect(isStoreActive('44689', early, LIFECYCLE, OPEN_DATES)).toBe(false);
  });
});

describe('card 5 -- the leak: ds.storeIds is a union of data rows, so a closed store with history leaks', () => {
  // laborRows carry 18213 history (measured: 263 labor_rows since 2025-11) alongside every active store.
  const laborRows = Object.keys(STORE_NAMES).map(loc => ({ loc, date: '2026-11-05', sales: 1000 }));
  it('dsAutoStoreIds still lists all 28 (history is NOT deleted) ...', () => {
    expect(dsAutoStoreIds({ laborRows })).toHaveLength(28);
  });
  it('... but the roster App.js builds `stores` from (activeBuildLocs) is the 27 active, 44689 included', () => {
    const ds = annotateAutoFirstFlags({ laborRows });
    const locs = activeBuildLocs(ds.storeIds, SETTINGS, TODAY);
    expect(locs).toHaveLength(27);
    expect(locs).not.toContain('18213');
    expect(locs).toContain('44689');
    expect(locs).toEqual([...locs].sort((a, b) => +a - +b));
  });
  it('App.js builds rawStores through activeBuildLocs and has a closed-store drill fallback (wiring)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
    expect(src).toMatch(/activeBuildLocs\(dsDeferred\.storeIds,rosterSettings\)/);
    expect(src).not.toMatch(/dsDeferred\.storeIds\.filter\(loc=>\/\^\\d\+\$\/\.test\(loc\)\)\.sort/);
    expect(src).toMatch(/closedStoreForDrill/);
    expect(src).toMatch(/h\(StoreDash,\{store:stores\.find\(s=>s\.loc===selStore\)\|\|closedStoreForDrill\|\|stores\[0\]/);
  });
  it('buildDrillStore (what App.js\'s closedStoreForDrill calls): builds a closed store that HAS data, null for active/unknown', () => {
    const ds = annotateAutoFirstFlags({ laborRows, loaded: true });
    const active = activeBuildLocs(ds.storeIds, SETTINGS, TODAY);
    const closed = buildDrillStore('18213', ds, SETTINGS, {}, active);
    expect(closed).toBeTruthy();
    expect(closed.loc).toBe('18213');
    expect(closed.name).toBe('Lindsay-Wal-Mart');
    expect(buildDrillStore('3708', ds, SETTINGS, {}, active)).toBeNull();      // active -> already in `stores`
    expect(buildDrillStore('99999', ds, SETTINGS, {}, active)).toBeNull();     // unknown loc
    expect(active).not.toContain('18213');                                      // and it is NOT in the roster
  });
});

describe('card 5 -- District View "Stores Loaded" (real DistrictGrid render)', () => {
  const mk = loc => ({ loc, name: STORE_NAMES[loc], p: { _cov: {} }, t: {}, opsScore: 80, ctrlScore: 80, vel: null, pSales: 50000, pLY: 49000, findings: [], gm: null, hasRecords: false });
  const kpi = label => [...container.querySelectorAll('.kpi-card')].find(el => el.textContent.includes(label));
  it('28 ids in ds.storeIds (18213 history) reads 27/27, never 28/28', () => {
    const ds = { loaded: true, storeIds: Object.keys(STORE_NAMES) };
    mount(React.createElement(DistrictGrid, { stores: activeBuildLocs(ds.storeIds, SETTINGS).map(mk), ds, settings: SETTINGS, userEvents: [], onSelectStore: () => {} }));
    const t = kpi('Stores Loaded').textContent;
    expect(t).toContain('27/27');
    expect(t).not.toContain('28');
  });
  it('an active store with no data reads 26/27 and the tooltip NAMES it', () => {
    const ids = Object.keys(STORE_NAMES).filter(l => l !== '44689');
    const ds = { loaded: true, storeIds: ids };
    mount(React.createElement(DistrictGrid, { stores: [mk('3708')], ds, settings: SETTINGS, userEvents: [], onSelectStore: () => {} }));
    const card = kpi('Stores Loaded');
    expect(card.textContent).toContain('26/27');
    expect(card.getAttribute('title')).toContain('Lindsay');
  });
});

describe('card 5 -- Today\'s Movers names who is left out of "X of N", with the RIGHT reason', () => {
  it('states the active count and each exclusion\'s own reason (no LY match vs the >200% swing guard)', () => {
    const label = moversBehindLabel({ behind: 13, total: 25, activeCount: 27,
      excluded: [{ loc: '44689', reason: 'no last-year match' }, { loc: '43701', reason: 'swing over 200% (comp guard)' }] });
    expect(label).toBe('13 of 25 comparable stores behind LY (27 active; left out: Lindsay — no last-year match, Ponce de Leon-Hwy 81/I-10 — swing over 200% (comp guard))');
    expect(moversBehindLabel({ behind: 3, total: 27, activeCount: 27, excluded: [] })).toBe('3 of 27 comparable stores behind LY');
  });
});

describe('card 13(e) -- District View store-card alert is readable, not cut to ~35 chars', () => {
  const full = 'CRITICAL — CASH INTEGRITY: Cash Over/Short averaging 2.29% of sales. Exceeds the 0.5% threshold. Immediate video audit.';
  const store = { loc: '10422', name: 'Atoka', p: {}, t: {}, opsScore: 60, ctrlScore: 55, vel: null, pSales: 50000, pLY: 48000, gm: null, findings: [{ t: 'crit', m: full }] };
  it('renders the whole sentence on the card and in the tooltip', () => {
    mount(React.createElement(StoreCard, { store, onSelect: () => {} }));
    expect(container.textContent).toContain('Immediate video audit.');
    expect(container.textContent).not.toMatch(/\.\.\.$/);
    const tip = [...container.querySelectorAll('[title]')].map(e => e.getAttribute('title')).find(t => t && t.includes('Immediate video audit'));
    expect(tip).toBeTruthy();
  });
});

describe('card 13(d) -- no invented "abandoned cars per peak hour" number', () => {
  it('a store 120s over its OEPE target gets the WATCH finding WITHOUT the unsourced estimate', () => {
    const rows = [];
    for (let i = 1; i <= 40; i++) { const d = new Date(); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0); rows.push({ loc: '3708', date: d, oepe: 260, sales: 20000, laborPct: 0.2, tpph: 5, park: 0.1, r2p: 90, kvst: 50 }); }
    const ds = annotateAutoFirstFlags({ loaded: true, laborRows: rows, opsRows: rows.map(r => ({ ...r })), ctrlRows: [], weatherRows: [], darRows: [] });
    const st = buildStore('3708', ds, { targets: {} });
    const oepe = st.findings.find(f => f.rule === 'oepe');
    expect(oepe).toBeTruthy();
    expect(oepe.m).toMatch(/OEPE: 260s vs 140s target/);
    expect(oepe.m).not.toMatch(/abandon/i);
  });
});

describe('card 4 -- both sides of a disagreeing pair show their window / unit', () => {
  const mk = loc => ({ loc, name: STORE_NAMES[loc], p: { _cov: {} }, t: {}, opsScore: 50, ctrlScore: 50, vel: null, pSales: 1, pLY: 1,
    findings: [{ t: 'crit', m: 'a' }, { t: 'crit', m: 'b' }, { t: 'watch', m: 'c' }], gm: null, hasRecords: false });
  it('District View: score window + findings-vs-stores unit are visible text', () => {
    mount(React.createElement(DistrictGrid, { stores: ['3708', '5183'].map(mk), ds: { loaded: true, storeIds: ['3708', '5183'] }, settings: SETTINGS, userEvents: [], onSelectStore: () => {} }));
    const txt = container.textContent;
    expect(txt).toContain('Ops 60% + Controls 40% · trailing ~4-6 wk');
    expect(txt).toContain('findings in 2 stores');
    expect(txt).toContain('flags in 2 stores');
  });
});

// ── Review round 2 ──────────────────────────────────────────────────────────────────────────────────────

describe('card 5 review risk 1 -- LISTS/COUNTS use the active roster, but SUMS over a window keep every store open in it', () => {
  it('isStoreActiveInWindow / locsForWindow: a Nov window includes 18213, a Dec window does not, 44689 only once open', () => {
    expect(isStoreActiveInWindow('18213', '2026-11-01', '2026-11-30', LIFECYCLE, OPEN_DATES)).toBe(true);
    expect(isStoreActiveInWindow('18213', '2026-11-10', '2026-11-10', LIFECYCLE, OPEN_DATES)).toBe(true);   // the close date itself
    expect(isStoreActiveInWindow('18213', '2026-12-01', '2026-12-14', LIFECYCLE, OPEN_DATES)).toBe(false);
    expect(isStoreActiveInWindow('44689', '2026-11-01', '2026-11-15', LIFECYCLE, OPEN_DATES)).toBe(false); // before it opened
    expect(isStoreActiveInWindow('44689', '2026-11-01', '2026-11-30', LIFECYCLE, OPEN_DATES)).toBe(true);  // opened inside the window
    expect(locsForWindow(['3708'], ['18213'], '2026-11-01', '2026-11-30', LIFECYCLE, OPEN_DATES)).toEqual(['3708', '18213']);
    expect(locsForWindow(['3708'], ['18213'], '2026-12-01', '2026-12-14', LIFECYCLE, OPEN_DATES)).toEqual(['3708']);
  });

  // Real consumer: the Home page (AtAGlance). 2 active stores x $1,000 x 30 days + closed 18213 x $2,000 x Nov 1-9.
  const RANGE_NOV = { s: new Date(2026, 10, 1), e: new Date(2026, 10, 30, 23, 59, 59), label: 'Nov' };
  const RANGE_DEC = { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14, 23, 59, 59), label: 'Dec' };
  function rowsFor(year, month, days, locs, sales) {
    const out = [];
    for (let d = 1; d <= days; d++) for (const loc of locs) out.push({ loc, date: new Date(year, month, d), sales, lySales: sales * 0.9, gc: 100 });
    return out;
  }
  function renderAAG({ ds, stores, closedLocs, range, settings }) {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    act(() => root.render(h(AtAGlance, {
      stores, closedLocs, settings: { weekStartDay: 3, ...SETTINGS, ...(settings || {}) }, userEvents: [], lockedProjections: {}, dateRange: range,
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
      ds: { loaded: true, ...ds },
    })));
    return container.textContent.replace(/\s+/g, ' ');
  }
  const NOV_ROWS = [...rowsFor(2026, 10, 30, ['3708', '6178'], 1000), ...rowsFor(2026, 10, 9, ['18213'], 2000)]; // 60,000 + 18,000

  it('November district Sales INCLUDES 18213\'s Nov 1-9 days ($78.0K), while the roster shown stays the 2 active stores', () => {
    const txt = renderAAG({ ds: { qsrActSummaryRows: NOV_ROWS }, stores: [{ loc: '3708' }, { loc: '6178' }], closedLocs: ['18213'], range: RANGE_NOV });
    expect(txt).toContain('Sales (Period)$78.0K total');
    expect(txt).toContain('Nov · 2 locations');            // the COUNT is the active roster, not 3
  });
  it('control: without the closed-store sum roster the same page LOSES that revenue ($60.0K) -- the bug this guards', () => {
    const txt = renderAAG({ ds: { qsrActSummaryRows: NOV_ROWS }, stores: [{ loc: '3708' }, { loc: '6178' }], closedLocs: [], range: RANGE_NOV });
    expect(txt).toContain('Sales (Period)$60.0K total');
  });
  it('a December window (after the close) does not drag the closed store in', () => {
    const rows = [...rowsFor(2026, 11, 14, ['3708', '6178'], 1000), ...rowsFor(2026, 10, 9, ['18213'], 2000)];
    const txt = renderAAG({ ds: { qsrActSummaryRows: rows }, stores: [{ loc: '3708' }, { loc: '6178' }], closedLocs: ['18213'], range: RANGE_DEC });
    expect(txt).toContain('Sales (Period)$28.0K total');
  });
  it('"X locations" reads 27 for the real active roster', () => {
    const stores = activeStoreLocs(null, TODAY, LIFECYCLE, OPEN_DATES).map(loc => ({ loc }));
    const txt = renderAAG({ ds: { qsrActSummaryRows: rowsFor(2026, 10, 30, ['3708'], 1000) }, stores, closedLocs: ['18213'], range: RANGE_NOV });
    expect(txt).toContain('Nov · 27 locations');
  });
  it('the 6-week trend credits 18213 for the week it traded, and not for a week after it closed', () => {
    const rows = [...rowsFor(2026, 10, 30, ['3708'], 1000), ...rowsFor(2026, 11, 14, ['3708'], 1000), ...rowsFor(2026, 10, 9, ['18213'], 2000)];
    const ds = { loaded: true, qsrActSummaryRows: rows };
    const NOW = new Date(2026, 11, 15, 13, 20);
    const withClosed = computeWeeklyTrend(ds, ['3708'], 3, NOW, { closedLocs: ['18213'], lifecycle: LIFECYCLE, openDates: OPEN_DATES });
    const without = computeWeeklyTrend(ds, ['3708'], 3, NOW, { closedLocs: [], lifecycle: LIFECYCLE, openDates: OPEN_DATES });
    const wk = t => t.find(w => w.label === 'Nov 4');   // Wed Nov 4 - Tue Nov 10: 18213 traded Nov 4-9 (6 days x $2,000)
    expect(wk(withClosed).sales).toBe(7000 + 12000);
    expect(wk(without).sales).toBe(7000);
    const dec = t => t.find(w => w.label === 'Dec 2');  // entirely after the close
    expect(dec(withClosed).sales).toBe(dec(without).sales);
  });
});

describe('card 5 review risk 2/4 -- roster correct on FIRST paint, clearable, Central-day based', () => {
  afterEach(() => { setLiveStoreLifecycle({}); setLiveStoreOpenDates({}); vi.resetModules(); try { localStorage.clear(); } catch {} });
  it('an EMPTY map now clears the live lifecycle (clearing the last closure takes effect)', () => {
    setLiveStoreLifecycle(LIFECYCLE);
    expect(isStoreActive('18213', '2026-12-15')).toBe(false);
    setLiveStoreLifecycle({});
    expect(isStoreActive('18213', '2026-12-15')).toBe(true);
  });
  it('the no-argument roster reads the live singleton App.js now seeds in its render body (not a stale 28)', () => {
    setLiveStoreLifecycle(LIFECYCLE); setLiveStoreOpenDates(OPEN_DATES);
    expect(activeStoreCount('2026-12-15')).toBe(27);
    expect(activeStoreLocs(null, '2026-12-15')).not.toContain('18213');
  });
  it('a returning device is correct before ANY effect runs: constants.js seeds from persisted mf_settings at module load', async () => {
    localStorage.setItem('mf_settings', JSON.stringify({ storeLifecycle: LIFECYCLE, storeOpenDates: OPEN_DATES }));
    vi.resetModules();
    const fresh = await import('../constants.js');
    expect(fresh.activeStoreCount('2026-12-15')).toBe(27);
    expect(fresh.activeStoreLocs(null, '2026-12-15')).not.toContain('18213');
  });
  it('an explicit Date is its LOCAL calendar day (evening of Nov 9 Central is still Nov 9, not UTC Nov 10)', () => {
    expect(isStoreActive('18213', new Date(2026, 10, 9, 23, 30), LIFECYCLE, OPEN_DATES)).toBe(true);
    expect(isStoreActive('18213', new Date(2026, 10, 10, 0, 30), LIFECYCLE, OPEN_DATES)).toBe(false);
  });
  it('App.js seeds the singletons in its render body and gates `stores` on rosterReady (wiring; App has no mount harness in this repo)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
    expect(src).toMatch(/if\(!dsDeferred\|\|!rosterReady\) return \[\];/);
    expect(src).toMatch(/closedLocs:aagClosedLocs/);
  });
});

describe('card 13 -- rendered behavior', () => {
  it('(b) Controls & Integrity shows OT Hours exactly once', () => {
    const rows = []; const ctrl = [];
    for (let d = 1; d <= 30; d++) { rows.push({ loc: '3708', date: new Date(2026, 10, d), sales: 1000, lySales: 900, gc: 100 }); ctrl.push({ loc: '3708', date: new Date(2026, 10, d), otHrs: 0, laborPct: 0.2, tRedAPct: 0.001, tRedACnt: 1, cashOSPct: 0 }); }
    const txt = (() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
      act(() => root.render(h(AtAGlance, { stores: [{ loc: '3708' }], closedLocs: [], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: new Date(2026, 10, 1), e: new Date(2026, 10, 30, 23, 59, 59), label: 'Nov' },
        onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP, ds: { loaded: true, qsrActSummaryRows: rows, ctrlRows: ctrl } })));
      return container.textContent; })();
    expect(txt).toContain('Labor Metrics');
    expect(txt.split('OT Hours').length - 1).toBe(1);
  });

  it('(f) the Labor badge names a REAL target as "target", and a hardcoded fallback as "default target"', () => {
    const mount1 = loc => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
      const rows = []; const ctrl = [];
      for (let d = 1; d <= 30; d++) { rows.push({ loc, date: new Date(2026, 10, d), sales: 1000, lySales: 900, gc: 100 }); ctrl.push({ loc, date: new Date(2026, 10, d), laborPct: 0.2, otHrs: 0 }); }
      act(() => root.render(h(AtAGlance, { stores: [{ loc }], closedLocs: [], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: new Date(2026, 10, 1), e: new Date(2026, 10, 30, 23, 59, 59), label: 'Nov' },
        onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP, ds: { loaded: true, qsrActSummaryRows: rows, ctrlRows: ctrl } })));
      return container.textContent; };
    const real = mount1('3708');                                  // has an owner-set target
    expect(real).toMatch(/On Track · target \d+\.\d{2}%/);
    expect(real).not.toMatch(/default target/);
    act(() => root.unmount()); container.remove();
    const fallback = mount1('99999');                              // no target anywhere -> 22% fallback
    expect(fallback).toMatch(/On Track · default target 22\.00%/);
  });

  it('(g) store-page Labor & Scheduling tile states its window instead of "—" when no complete pay week exists', () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    act(() => root.render(h(TabDigestRow, { store: { loc: '31357', p: { laborPct: 0.2109 }, t: { tCrewLabor: 0.22 }, findings: [], opsScore: 80, ctrlScore: 80, name: 'Pauls Valley' },
      ds: { loaded: true, qsrActSummaryRows: [] }, settings: {}, setTab: NOOP })));
    const t = container.textContent;
    expect(t).toContain('21.09%');
    expect(t).toContain('6-wk avg (no complete pay week yet)');
    expect(t).not.toMatch(/LABOR & SCHEDULING.{0,6}—/);
    expect(t).toMatch(/CASH CONTROLS.*6 wk to [A-Z][a-z]{2} \d+/);    // cash tile labeled with its window (card 4)
  });

  it('(h) the store header city is populated (Pauls Valley), not blank', () => {
    const ds = annotateAutoFirstFlags({ loaded: true, laborRows: [{ loc: '31357', date: new Date(), sales: 1 }] });
    expect(buildStore('31357', ds, { targets: {} }).city).toBe('Pauls Valley');
    expect(buildStore('31357', ds, { targets: {} }).state).toBe('OK');
  });

  it('(a) trend: Home\'s 6-week sparkline caption and last bar say "this week to date" only when that is true', () => {
    const ds = { loaded: true, qsrActSummaryRows: [...rowsFor2(2026, 11, 2, 14, ['3708'], 1000)] };
    const t = computeWeeklyTrend(ds, ['3708'], 3, new Date(2026, 11, 15, 13, 20));
    expect(t[t.length - 1].label).toBe('Dec 9 WTD');
    expect(t[t.length - 1].partial).toBe(true);
  });
});
function rowsFor2(year, month, fromDay, toDay, locs, sales) {
  const out = [];
  for (let d = fromDay; d <= toDay; d++) for (const loc of locs) out.push({ loc, date: new Date(year, month, d), sales, lySales: sales, gc: 100 });
  return out;
}

describe('card 4 -- both sides render their window (rendered, not source-grepped)', () => {
  it('Home District Pulse says what "Overall District Health" is and for which range', () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const rows = rowsFor2(2026, 10, 1, 30, ['3708'], 1000);
    act(() => root.render(h(AtAGlance, { stores: [{ loc: '3708' }], closedLocs: [], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: new Date(2026, 10, 1), e: new Date(2026, 10, 30, 23, 59, 59), label: 'Nov' },
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP, ds: { loaded: true, qsrActSummaryRows: rows, ctrlRows: [{ loc: '3708', date: new Date(2026, 10, 3), laborPct: 0.2 }] } })));
    expect(container.textContent).toMatch(/Overall District Health · 5 metrics vs target · Nov/);
  });
  it('Bullseye states its values are trailing 6-week averages', () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    act(() => root.render(h(BullseyeTile, { stores: [{ loc: '3708', name: 'Ardmore', p: { oepe: 150 }, t: { tOepe: 140 } }], onOpenStore: NOOP })));
    expect(container.textContent).toMatch(/trailing ~6-wk average \(a single day can differ a lot\)/);
  });
});

describe('round 3 -- roster never wedges, never silently 28, and module constants are lazy', () => {
  afterEach(() => { vi.resetModules(); try { localStorage.clear(); } catch {} });
  it('no lifecycle EVER supplied (offline / no app_settings row): the roster falls back to the last-known closures -> 27, not 28', async () => {
    vi.resetModules();
    const fresh = await import('../constants.js');          // live singletons untouched (null)
    expect(FALLBACK_STORE_LIFECYCLE).toEqual({ '18213': '2026-11-10' });
    expect(fresh.activeStoreCount('2026-12-15')).toBe(27);
    expect(fresh.activeStoreLocs(null, '2026-12-15')).not.toContain('18213');
    // ...but an EXPLICIT {} from real settings still means "nothing has closed" and wins over the fallback
    fresh.setLiveStoreLifecycle({});
    expect(fresh.activeStoreCount('2026-12-15')).toBe(28);
  });
  it('a persisted EMPTY storeLifecycle ({} = the saved DEF_SETTINGS default) does not count as "known" at module load', async () => {
    localStorage.setItem('mf_settings', JSON.stringify({ storeLifecycle: {}, storeOpenDates: {} }));
    vi.resetModules();
    const fresh = await import('../constants.js');
    expect(fresh.activeStoreCount('2026-12-15')).toBe(27);   // fallback applies, not a stale 28
  });
  it('the org-group accessors are NOT affected by the roster fallback (their empty default is relied on elsewhere)', async () => {
    vi.resetModules();
    const fresh = await import('../constants.js');
    expect(fresh.DEF_SETTINGS.storeLifecycle).toEqual({});
  });
  it('lazyRoster reads the roster at ACCESS time: a constant created before settings load still reflects the real closures', async () => {
    vi.resetModules();
    const fresh = await import('../constants.js');
    fresh.setLiveStoreLifecycle({});                          // pretend settings had not closed anything yet
    const ALL = fresh.lazyRoster(() => fresh.activeStoreLocs());
    expect(ALL.length).toBe(28);
    expect(ALL.includes('18213')).toBe(true);
    fresh.setLiveStoreLifecycle({ '18213': '2026-11-10' });   // settings arrive later
    expect(ALL.length).toBe(27);
    expect(ALL.includes('18213')).toBe(false);
    expect([...ALL].length).toBe(27);                          // iteration
    expect(ALL.map(l => l).length).toBe(27);
    expect(Array.isArray(ALL)).toBe(true);
  });
  it('App.js: rosterSource has a no-Supabase branch, a 10 s watchdog, only a KNOWN source seeds the singletons, and a visible fallback notice (no mount harness for App)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
    expect(src).toMatch(/if \(!supabase\) \{ setCloudStreamsReady\(true\); setLaborMergeSettled\(true\); setRosterSource\(/);
    expect(src).toMatch(/setTimeout\(\(\)=>setRosterSource\(s=>s==='pending'\?'fallback':s\),10000\)/);
    expect(src).toMatch(/if\(rosterKnown\)\{ setLiveStoreLifecycle\(settings\?\.storeLifecycle\)/);
    expect(src).toMatch(/rosterSource==='fallback'&&div\(\{role:'status'/);
    expect(src).toMatch(/Object\.keys\(sv\.storeLifecycle\)\.length/);
  });
  it('closed-store history in the date-range report: App passes built closed stores as a SEPARATE prop (never listed)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
    expect(src).toMatch(/h\(DateRangeReport,\{stores:scopedStores,closedStores:closedStoresBuilt/);
    const an = fs.readFileSync(path.resolve(__dirname, '../views/analytics.js'), 'utf8');
    expect(an).toMatch(/\|\| \(closedStores\|\|\[\]\)\.find\(st=>st\.loc===loc\)/);
  });
});
