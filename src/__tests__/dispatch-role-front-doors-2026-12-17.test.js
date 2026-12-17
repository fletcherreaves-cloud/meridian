// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797365100006 (role plan 6 of 10), "Give each role its own front door" -- tested through the REAL consumers:
// the landing decision App.js calls (landingPanelFor + the real canSeePanel/bundles), and the two panels rendered into
// real DOM. Only the network edges are stubbed (Supabase loaders, and the alert feed's inputs).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';

const shiftLoader = vi.fn();
vi.mock('../lib/supabase.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    loadUserSetting: async () => null,
    saveUserSetting: async () => {},
    loadGradedVisits: async () => [],
    loadSavedCorrelations: async () => [],
    loadEomCountExceptions: async () => ({}),
    loadEomIntegrityFlags: async () => [],
    loadCustomLocationGroups: async () => [],
    loadLifeLenzShiftAssignments: (...a) => shiftLoader(...a),
  };
});
const feedSpy = vi.fn();
vi.mock('../views/attention-now.js', async (orig) => {
  const real = await orig();
  return { ...real, useAttentionFeed: (args) => { feedSpy(args); return FEED(args); } };
});
let FEED = () => [];

import { landingPanelFor, frontDoorFor, storesInScope, pickStore } from '../engine/role-front-door.js';
import { canSeePanel, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';
import { ROLE_DEFAULT_BUNDLES } from '../engine/panel-bundles.js';
import { MyStoreTodayPanel } from '../views/my-store-today.js';
import { PatchFrontDoorPanel } from '../views/patch-front-door.js';
import { computeMyStoreToday } from '../engine/my-store-today.js';
import { metricAvg } from '../engine/metric-source.js';
import { layerServiceRows, rangeOrRecentWeek, avgOf } from '../engine/service-effective.js';
import { periodPace, intradayPace } from '../engine/tracking-to-plan.js';

const NOW = new Date('2026-12-18T15:00:00');
const D = (s) => new Date(s + 'T12:00:00Z');
const bundleRoles = DEFAULT_ROLES.map(r => ({ ...r, enabledBundles: ROLE_DEFAULT_BUNDLES[r.id] || r.enabledBundles }));
const sees = roleId => id => canSeePanel(PANEL_BY_ID[id], { roleId, roles: bundleRoles, globalList: [] });

const ds = () => ({
  glimpseRows: [
    { loc: '3708', date: D('2026-12-16'), oepe: 150, laborPct: 0.22 },
    { loc: '3708', date: D('2026-12-17'), oepe: 160, laborPct: 0.23 },
    { loc: '3708', date: D('2026-12-18'), oepe: 170, laborPct: 0.21 },
    { loc: '5183', date: D('2026-12-18'), oepe: 120, laborPct: 0.2 },
  ],
  ctrlRows: [
    { loc: '3708', date: D('2026-12-16'), actVsNeed: -3 }, { loc: '3708', date: D('2026-12-17'), actVsNeed: -1 }, { loc: '3708', date: D('2026-12-18'), actVsNeed: -2 },
    { loc: '5183', date: D('2026-12-18'), actVsNeed: 5 },
  ],
  qsrActSummaryRows: ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].flatMap(d => [
    { loc: '3708', date: D(d), sales: 3500 }, { loc: '5183', date: D(d), sales: 5000 }]),
});
const dar = [
  { loc: '0003708', dt: '2026-12-18', hour_slot: '10:00', proj_sales_dollars: 900, product_sales: 1000 },
  { loc: '0003708', dt: '2026-12-18', hour_slot: '11:00', proj_sales_dollars: 1100, product_sales: 0 },
];
const STORES = [{ loc: '3708' }, { loc: '5183' }, { loc: '5985' }];
const feed5 = () => [1, 2, 3, 4, 5].map(i => ({ id: 'a' + i, title: 'Alert ' + i, detail: 'detail ' + i, icon: '!', severity: 'crit', loc: '3708' }));

let root, el;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW);
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
  shiftLoader.mockReset(); feedSpy.mockReset(); FEED = feed5;
  shiftLoader.mockResolvedValue([
    { shiftId: 's1', loc: '3708', employeeName: 'Pat Example', roleName: 'Crew', shiftStart: '2026-12-18T14:00:00Z', shiftEnd: '2026-12-18T22:00:00Z', isAbsent: false },
    { shiftId: 's2', loc: '3708', employeeName: 'Sam Example', roleName: 'Manager', shiftStart: '2026-12-18T12:00:00Z', shiftEnd: '2026-12-18T20:00:00Z', isAbsent: false },
  ]);
  try { localStorage.clear(); } catch {}
});
afterEach(() => { act(() => root.unmount()); el.remove(); vi.useRealTimers(); });
const mount = async (node) => { await act(async () => { root.render(node); }); await act(async () => { await Promise.resolve(); }); };
const h = React.createElement;

describe('landing logic -- each role, through the real panel gate', () => {
  it('GM and SM/AM/DM land on My Store Today; AS, OM, DO on the patch front door', () => {
    for (const r of ['gm', 'sm_am_dm']) expect(landingPanelFor({ routePanel: null, view: 'command', roleId: r, canSee: sees(r) })).toBe('my-store-today');
    for (const r of ['area_supervisor', 'om', 'do']) expect(landingPanelFor({ routePanel: null, view: 'command', roleId: r, canSee: sees(r) })).toBe('patch-front-door');
  });
  it('VP, owner and admin keep the current Home (null = stay on Home)', () => {
    for (const r of ['vp', 'owner', 'admin']) expect(landingPanelFor({ routePanel: null, view: 'command', roleId: r, canSee: sees(r) })).toBeNull();
  });
  it('every door is a panel the role can actually open; roles without Home get no door', () => {
    for (const r of ['gm', 'sm_am_dm', 'area_supervisor', 'om', 'do']) expect(sees(r)(frontDoorFor(r))).toBe(true);
    for (const r of ['manager', 'office_staff', 'maintenance', 'it_tech']) {
      expect(frontDoorFor(r)).toBeNull();
      expect(landingPanelFor({ routePanel: null, view: 'command', roleId: r, canSee: sees(r) })).toBeNull();
    }
  });
  it('never overrides an explicit landing choice, and falls back to the old landing if the door is hidden', () => {
    expect(landingPanelFor({ routePanel: 'proj', view: 'command', roleId: 'gm', canSee: () => true })).toBeNull();
    expect(landingPanelFor({ routePanel: null, view: 'store', roleId: 'gm', canSee: () => true })).toBeNull();
    expect(landingPanelFor({ routePanel: null, view: 'command', roleId: 'gm', canSee: id => id === 'curated-home' })).toBe('curated-home');
    expect(landingPanelFor({ routePanel: null, view: 'command', roleId: 'gm', canSee: () => false })).toBeNull();
  });
  it('App.js routes the profile-load landing through landingPanelFor (reverting the wiring must fail this)', () => {
    const app = readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/landingPanelFor\(\{ routePanel, view, roleId: data\.role/);
    expect(app).toMatch(/routePanel==='my-store-today'&&h\(RoutePanelShell/);
    expect(app).toMatch(/routePanel==='patch-front-door'&&h\(RoutePanelShell/);
    expect(app).toMatch(/const MyStoreTodayPanel = lazyPanel\(/);
    expect(app).toMatch(/const PatchFrontDoorPanel = lazyPanel\(/);
  });
});

describe('scope helpers', () => {
  it('storesInScope narrows by accessible_locs (padded or not) and never widens; null = unrestricted', () => {
    expect(storesInScope(STORES, ['0003708', '5183']).map(s => s.loc)).toEqual(['3708', '5183']);
    expect(storesInScope(STORES, null).length).toBe(3);
    expect(storesInScope(STORES, ['9999']).length).toBe(0);
  });
  it('pickStore shows the picker only for more than one store and honours a saved choice still in scope', () => {
    expect(pickStore([{ loc: '3708' }], null)).toMatchObject({ loc: '3708', showPicker: false });
    expect(pickStore([{ loc: '3708' }, { loc: '5183' }], '0005183')).toMatchObject({ loc: '5183', showPicker: true });
    expect(pickStore([{ loc: '3708' }, { loc: '5183' }], '9999').loc).toBe('3708');
  });
});

describe('My Store Today -- GM with one store', () => {
  it('renders the one store, no picker, with every number equal to the same call the Home makes', async () => {
    const d = ds();
    await mount(h(MyStoreTodayPanel, { ds: d, stores: [{ loc: '3708' }], accessibleLocs: ['0003708'], darRows: dar, settings: {}, now: NOW }));
    const txt = el.textContent;
    expect(el.querySelector('[data-testid=store-name]').textContent).toBe('Ardmore-Broadway');
    expect(el.querySelector('[data-testid=store-picker]')).toBeNull();
    // OEPE: week mean of 150/160/170 = 160s vs the store's own 140s target; today (Dec 16) = 170s
    expect(txt).toContain('160s'); expect(txt).toContain('target 140s'); expect(txt).toContain('Today 170s');
    // Labor %: mean of .22/.23/.21 -> 22.00%, printed exactly like Home's (v*100).toFixed(2); Act vs Need mean -2.0 hrs
    expect(txt).toContain('22.00%'); expect(txt).toContain('-2.0 hrs');
    // Sales vs forecast: Daily = projectedEOD/fullProj = (1000+1100)/2000 = 105%
    expect(txt).toContain('105%');
    // ...and every figure is what the Home's own functions return for this store
    const wk = { s: new Date('2026-12-16T00:00:00'), e: new Date('2026-12-22T23:59:59') };
    expect(metricAvg(d, ['3708'], wk, 'laborPct')).toBeCloseTo(0.22, 10);
    const sel = rangeOrRecentWeek(layerServiceRows(d), wk);
    expect(avgOf(sel.rows.filter(r => r.loc === '3708'), 'oepe')).toBe(160);
    const m = computeMyStoreToday(d, '3708', { now: NOW, darRows: dar });
    expect(m.sales.weekPct).toBe(periodPace(d, ['3708'], { today: NOW }).weekly.pacePct);
    expect(m.sales.todayPct).toBeCloseTo(intradayPace(dar).projectedEOD / intradayPace(dar).fullProj * 100, 10);
    expect(m.oepe.week).toBe(160); expect(m.labor.avn).toBe(-2);
  });
  it('each tile states its date range', async () => {
    await mount(h(MyStoreTodayPanel, { ds: ds(), stores: [{ loc: '3708' }], accessibleLocs: ['3708'], darRows: dar, settings: {}, now: NOW }));
    const txt = el.textContent;
    expect(txt).toContain('wk 12/16-12/18');   // OEPE
    expect(txt).toContain('12/16-12/18');      // Labor
    expect(txt).toContain('today 12/18');      // Sales
    expect(txt).toContain('LifeLenz schedule'); // Crew
  });
  it('shows today\u2019s crew from the LifeLenz loader for THIS store only', async () => {
    await mount(h(MyStoreTodayPanel, { ds: ds(), stores: [{ loc: '3708' }], accessibleLocs: ['3708'], darRows: dar, settings: {}, now: NOW }));
    expect(shiftLoader).toHaveBeenCalledWith(expect.objectContaining({ start: '2026-12-18', end: '2026-12-18', locs: ['3708'] }));
    expect(el.querySelector('[data-testid=crew-list]').textContent).toContain('Sam Example');
    expect(el.textContent).toContain('2 scheduled');
  });
  it('lists exactly the top 3 alerts, from the single alert call site, scoped to this store', async () => {
    await mount(h(MyStoreTodayPanel, { ds: ds(), stores: STORES, accessibleLocs: ['3708'], darRows: dar, settings: {}, now: NOW }));
    const rows = el.querySelectorAll('[data-testid=alert-row]');
    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain('Alert 1');
    expect(feedSpy.mock.calls.at(-1)[0].stores.map(s => s.loc)).toEqual(['3708']);
  });
});

describe('My Store Today -- a user with more than one store', () => {
  it('shows a store picker, and switching it switches the whole screen', async () => {
    await mount(h(MyStoreTodayPanel, { ds: ds(), stores: STORES, accessibleLocs: ['3708', '5183'], darRows: dar, settings: {}, now: NOW }));
    const pick = el.querySelector('[data-testid=store-picker]');
    expect(pick).not.toBeNull();
    expect([...pick.options].map(o => o.textContent)).toEqual(['Ardmore-Broadway', 'Chickasha-So 4th']);
    expect(el.textContent).toContain('160s');
    await act(async () => { pick.value = '5183'; pick.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(el.querySelector('[data-testid=store-name]').textContent).toBe('Chickasha-So 4th');
    expect(el.textContent).toContain('120s');
    expect(el.textContent).toContain('+5.0 hrs');
  });
});

describe('Patch front door -- Area Supervisor', () => {
  it('heatmap carries only the supervisor\u2019s own stores, and exceptions are scoped to them', async () => {
    await mount(h(PatchFrontDoorPanel, { ds: ds(), stores: STORES, accessibleLocs: ['0003708', '0005183'] }));
    const page = el.textContent;
    expect(page).toContain('2 stores');
    expect(page).toContain('Ardmore'); expect(page).toContain('Chickasha');
    expect(page).not.toContain('Durant');
    expect(feedSpy.mock.calls.at(-1)[0].stores.map(s => s.loc)).toEqual(['3708', '5183']);
    expect(el.querySelectorAll('[data-testid=exception-row]').length).toBe(5);
  });
});

describe('Home is untouched for what it reads', () => {
  it('at-a-glance.js builds its Service tile rows through the shared layerServiceRows', () => {
    const src = readFileSync('src/views/at-a-glance.js', 'utf8');
    expect(src).toMatch(/import \{ layerServiceRows \} from '\.\.\/engine\/service-effective\.js'/);
    expect(src).toMatch(/_recentWeek\(layerServiceRows\(ds\)\)/);
  });
});
