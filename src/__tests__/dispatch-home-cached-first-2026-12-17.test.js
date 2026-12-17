// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797517740001 items 1-3 (cached-first Home).  Renders the REAL AtAGlance (not just the helpers) so a revert of
// either the engine (home-cache.js) or the call site (gateAagTile / App wiring) is detected.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';

vi.mock('../lib/supabase.js', async (importOriginal) => ({ ...(await importOriginal()), supabase: null }));
const { AtAGlance, aagCachedTileOk, AAG_CACHE_TILE_IDS } = await import('../views/at-a-glance.js');
const HC = await import('../engine/home-cache.js');
const { default: HomeOutline } = await import('../components/HomeOutline.js');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const baseProps = {
  stores: [{ loc: '3708' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
  dateRange: { s: recent(10), e: recent(1) }, onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP, viewAsAltitude: 'district',
};
const cachedDs = () => ({ loaded: true, qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }], laborRows: [], ctrlRows: [{ loc: '3708', date: recent(1) }] });
const ASOF = new Date(Date.now() - 3600e3);
const GATES_CLOSED = { coreReady: false, controlsReady: false, homeReady: false, allStreamsReady: false };

function mount(props) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  const render = p => act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ...p })); });
  render(props);
  return { container, render, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

describe('cached-first Home -- the as-of label is always there while cached, gone once the gate opens', () => {
  beforeEach(() => localStorage.clear());

  it('second open: cached tiles paint from the restored ds WITH "As of ..., updating"; the rest stay outline', () => {
    const { container, unmount } = mount({ ds: cachedDs(), ...GATES_CLOSED, cachedAsOf: ASOF });
    const cached = [...container.querySelectorAll('[data-aag-cached]')].map(e => e.getAttribute('data-aag-cached'));
    expect(cached).toContain('sales');
    for (const id of cached) {
      expect(AAG_CACHE_TILE_IDS.has(id)).toBe(true);
      const label = container.querySelector(`[data-aag-cached-label="${id}"]`);
      expect(label, `${id} has its label`).toBeTruthy();
      expect(label.textContent).toMatch(/^As of .+, updating$/);
    }
    // non-snapshot tiles are placeholders, not cached figures
    const loading = [...container.querySelectorAll('[data-aag-loading]')].map(e => e.getAttribute('data-aag-loading'));
    expect(loading.length).toBeGreaterThan(3);
    for (const id of loading) expect(AAG_CACHE_TILE_IDS.has(id) && cached.includes(id)).toBe(false);
    unmount();
  });

  it('the label and the cached wrapper disappear when the tile\'s own gate opens (core tiles at coreReady)', () => {
    const m = mount({ ds: cachedDs(), ...GATES_CLOSED, cachedAsOf: ASOF });
    expect(m.container.querySelector('[data-aag-cached-label="sales"]')).toBeTruthy();
    m.render({ ds: cachedDs(), ...GATES_CLOSED, coreReady: true, cachedAsOf: null }); // App passes null once coreReady
    expect(m.container.querySelector('[data-aag-cached-label="sales"]')).toBeNull();
    expect(m.container.querySelector('[data-aag-cached="sales"]')).toBeNull();
    expect(m.container.querySelector('[data-aag-loading="sales"]')).toBeNull(); // real tile, not a placeholder
    // Controls still waits for T3: no label either way once cachedAsOf is null, it is back to the outline
    m.unmount();
  });

  it('no stamp (first-ever open / other user / stale): outline only, never a cached figure', () => {
    const { container, unmount } = mount({ ds: cachedDs(), ...GATES_CLOSED, cachedAsOf: null });
    expect(container.querySelectorAll('[data-aag-cached]').length).toBe(0);
    expect(container.querySelectorAll('[data-aag-loading]').length).toBeGreaterThan(5);
    unmount();
  });

  it('empty slice or no stores: outline, not a stale/empty figure', () => {
    const empty = mount({ ds: { loaded: false, laborRows: [], qsrActSummaryRows: [] }, ...GATES_CLOSED, cachedAsOf: ASOF });
    expect(empty.container.querySelectorAll('[data-aag-cached]').length).toBe(0);
    empty.unmount();
    const noStores = mount({ ds: cachedDs(), ...GATES_CLOSED, stores: [], cachedAsOf: ASOF });
    expect(noStores.container.querySelectorAll('[data-aag-cached]').length).toBe(0);
    noStores.unmount();
  });

  it('calmer loading: placeholder tiles carry no per-tile "Loading…" text; one status line says it once', () => {
    const { container, unmount } = mount({ ds: cachedDs(), ...GATES_CLOSED, cachedAsOf: null });
    const tiles = [...container.querySelectorAll('[data-aag-loading]')];
    expect(tiles.length).toBeGreaterThan(5);
    for (const t of tiles) expect(t.textContent).not.toContain('Loading');
    expect((container.textContent.match(/Loading your data/g) || []).length).toBe(1);
    unmount();
  });

  it('aagCachedTileOk: needs the tile\'s own slice', () => {
    expect(aagCachedTileOk('sales', { qsrActSummaryRows: [{}] })).toBe(true);
    expect(aagCachedTileOk('sales', { qsrActSummaryRows: [] })).toBe(false);
    expect(aagCachedTileOk('controls', { qsrActSummaryRows: [{}] })).toBe(false);
    expect(aagCachedTileOk('fob', { qsrActSummaryRows: [{}], laborRows: [{}] })).toBe(false);
  });
});

describe('home-cache stamp -- per device, per user, per scope, bounded age', () => {
  beforeEach(() => localStorage.clear());
  const now = Date.UTC(2026, 11, 17, 15, 0, 0);
  it('round trips for the same user, role and scope', () => {
    HC.writeHomeCacheStamp('u1', { role: 'admin', accessibleLocs: null, now });
    expect(HC.readHomeCacheStamp('u1', { role: 'admin', accessibleLocs: null, now: now + 3600e3 }).asOf.getTime()).toBe(now);
  });
  it('NEVER another user\'s stamp', () => {
    HC.writeHomeCacheStamp('u1', { role: 'admin', now });
    expect(HC.readHomeCacheStamp('u2', { role: 'admin', now })).toBeNull();
  });
  it('shared machine: A settles, B settles, A reads -> null (the device stamp names the LAST user to settle)', () => {
    HC.writeHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now });
    HC.writeHomeCacheStamp('admin', { role: 'admin', accessibleLocs: null, now: now + 1000 });
    expect(HC.readHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now: now + 2000 })).toBeNull();
    expect(HC.readHomeCacheStamp('admin', { role: 'admin', accessibleLocs: null, now: now + 2000 })).not.toBeNull();
  });
  it('B signs in but never settles (snapshot changes owner without a stamp write): claiming drops A\'s stamp', () => {
    HC.writeHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now });
    HC.claimHomeCache('admin');                       // B identified; B\'s partial load now overwrites the OPFS file
    expect(localStorage.getItem(HC.HOME_CACHE_KEY)).toBeNull();
    expect(HC.readHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now })).toBeNull();
  });
  it('claiming as the SAME user keeps the stamp', () => {
    HC.writeHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now });
    HC.claimHomeCache('maria');
    expect(HC.readHomeCacheStamp('maria', { role: 'gm', accessibleLocs: ['3708'], now })).not.toBeNull();
  });
  it('never shown when the viewer\'s role or store scope differs (padded and unpadded locs are the same scope)', () => {
    HC.writeHomeCacheStamp('u1', { role: 'gm', accessibleLocs: ['3708'], now });
    expect(HC.readHomeCacheStamp('u1', { role: 'gm', accessibleLocs: ['0003708'], now })).not.toBeNull();
    expect(HC.readHomeCacheStamp('u1', { role: 'gm', accessibleLocs: ['5183'], now })).toBeNull();
    expect(HC.readHomeCacheStamp('u1', { role: 'admin', accessibleLocs: ['3708'], now })).toBeNull();
    expect(HC.readHomeCacheStamp('u1', { role: 'gm', accessibleLocs: null, now })).toBeNull();
  });
  it('older than 36 h, or from the future, or corrupt: no cache', () => {
    HC.writeHomeCacheStamp('u1', { role: 'admin', now });
    expect(HC.readHomeCacheStamp('u1', { role: 'admin', now: now + 37 * 3600e3 })).toBeNull();
    expect(HC.readHomeCacheStamp('u1', { role: 'admin', now: now - 1000 })).toBeNull();
    localStorage.setItem(HC.HOME_CACHE_KEY, '{nope');
    expect(HC.readHomeCacheStamp('u1', { role: 'admin', now })).toBeNull();
  });
  it('formatAsOf: time for today, date + time otherwise', () => {
    const n = new Date(2026, 11, 17, 15, 0); const t = new Date(2026, 11, 17, 9, 41);
    expect(HC.formatAsOf(t, n)).toMatch(/^9:41\s?AM$/);
    expect(HC.formatAsOf(new Date(2026, 11, 16, 9, 41), n)).toMatch(/^Dec 16, 9:41\s?AM$/);
  });
});

describe('outline + App wiring', () => {
  const APP = readFileSync(join(process.cwd(), 'src/app/App.js'), 'utf8');
  const GATE = readFileSync(join(process.cwd(), 'src/components/AuthGate.js'), 'utf8');
  it('HomeOutline: greyed tiles and exactly one status line', () => {
    const c = document.createElement('div'); document.body.appendChild(c); const r = createRoot(c);
    act(() => r.render(React.createElement(HomeOutline)));
    expect(c.querySelectorAll('[data-home-outline-tile]').length).toBeGreaterThan(3);
    expect(c.querySelectorAll('[role="status"]').length).toBe(1);
    act(() => r.unmount());
  });
  it('both pre-identity screens use it instead of a bare text screen (regex: App() cannot be mounted here)', () => {
    expect(APP).toMatch(/if \(!identityResolved\) \{\s*return h\(HomeOutline,null\);/);
    expect(GATE).toMatch(/if \(loading\) \{[\s\S]*?return h\(HomeOutline, null\);/);
  });
  it('App reads the stamp for this user/scope, passes it to AtAGlance only until coreReady, and writes it when Home settles', () => {
    expect(APP).toMatch(/claimHomeCache\(userId\)/);
    expect(APP).toMatch(/readHomeCacheStamp\(userId, \{ role: userRole, accessibleLocs \}\)/);
    expect(APP).toMatch(/cachedAsOf:aagGates\.coreReady\?null:homeCacheAsOf/);
    expect(APP).toMatch(/aagGates\.done && !aagLoadStalled && userId && identityResolved && !isProvisionalMode\(\)\) writeHomeCacheStamp/);
  });
  it('role front doors (My Store Today / My Patch): label + cached panel with a stamp and a slice, outline otherwise, live at coreReady', () => {
    expect(APP).toMatch(/const frontDoorGate = \(panelEl\) => \{\s*\n\s*if \(aagGates\.coreReady \|\| aagLoadStalled\) return panelEl;/);
    expect(APP).toMatch(/homeCacheAsOf && haveSlice && scopedStores\.length>0/);
    expect(APP).toMatch(/'As of '\+formatAsOf\(homeCacheAsOf\)\+', updating'/);
    expect(APP).toMatch(/frontDoorGate\(h\(MyStoreTodayPanel,/);
    expect(APP).toMatch(/frontDoorGate\(h\(PatchFrontDoorPanel,/);
    expect(APP).toMatch(/return h\(HomeOutline,\{message:'Loading your data…',embedded:true\}\);/);
  });
});
