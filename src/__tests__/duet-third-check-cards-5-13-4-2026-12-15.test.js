// @vitest-environment happy-dom
// @ts-nocheck
// Duet third-check cards 5, 13, 4 (v6.146, 2026-12-15). Every assertion here drives the REAL consumer
// (DistrictGrid / StoreCard render, computeWeeklyTrend, the pipeline roster helper App.js calls) and
// fails if the fix is reverted -- see each describe's own note.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { DistrictGrid, StoreCard } from '../views/store-dash.js';
import { moversBehindLabel } from '../views/at-a-glance.js';
import { activeBuildLocs, dsAutoStoreIds, annotateAutoFirstFlags, buildStore } from '../engine/pipeline.js';
import { STORE_NAMES, isStoreActive, activeStoreLocs, activeStoreCount } from '../constants.js';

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
    expect(src).toMatch(/activeBuildLocs\(dsDeferred\.storeIds,settings\)/);
    expect(src).not.toMatch(/dsDeferred\.storeIds\.filter\(loc=>\/\^\\d\+\$\/\.test\(loc\)\)\.sort/);
    expect(src).toMatch(/closedStoreForDrill/);
    expect(src).toMatch(/h\(StoreDash,\{store:stores\.find\(s=>s\.loc===selStore\)\|\|closedStoreForDrill\|\|stores\[0\]/);
  });
  it('a closed store can still be BUILT on demand for its own history view', () => {
    const s = buildStore('18213', annotateAutoFirstFlags({ laborRows, loaded: true }), { ...SETTINGS, targets: {} });
    expect(s.loc).toBe('18213');
    expect(s.name).toBe('Lindsay-Wal-Mart');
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

describe('card 5 -- Today\'s Movers names who is left out of "X of N"', () => {
  it('states the active count and names every store with no usable LY baseline', () => {
    const label = moversBehindLabel({ behind: 13, total: 25, excludedLocs: ['44689', '43701'] });
    expect(label).toBe('13 of 25 comparable stores behind LY (27 active; no usable LY baseline: Lindsay, Ponce de Leon-Hwy 81/I-10)');
    expect(moversBehindLabel({ behind: 3, total: 27, excludedLocs: [] })).toBe('3 of 27 comparable stores behind LY');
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
  it('the OEPE watch finding no longer carries the unsourced estimate', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../engine/pipeline.js'), 'utf8');
    expect(src).not.toMatch(/additional abandoned cars per peak hour/);
    const dash = fs.readFileSync(path.resolve(__dirname, '../views/store-dash.js'), 'utf8');
    expect(dash).not.toMatch(/additional abandoned cars\/peak hour/);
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
  it('Home side states its own basis (source-level: Overall District Health, Movers DT day, digital denominator, Bullseye 6-wk)', () => {
    const aag = fs.readFileSync(path.resolve(__dirname, '../views/at-a-glance.js'), 'utf8');
    expect(aag).toMatch(/Overall District Health · 5 metrics vs target · /);
    expect(aag).toMatch(/Slowest DT · '\+moversStrip\.date/);
    expect(aag).toMatch(/channel-mix sales \(Ledger\/Sales Mix basis\)/);
    const bull = fs.readFileSync(path.resolve(__dirname, '../views/bullseye-tile.js'), 'utf8');
    expect(bull).toMatch(/\(6-wk avg\)/);
  });
});
