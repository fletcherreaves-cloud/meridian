// @vitest-environment happy-dom
// @ts-nocheck
// Reports hub card (v6.200): the hub lists exactly 17 reports, grouped by question, filtered by the
// reader's role through the SAME panel gate the sidebar uses, with favorites + recents on top, and
// no old Reports screen lost. Renders the REAL ReportsHub as the GM role (bundle model) and as admin.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ReportsHub, togglePin, pushRecent, PINS_LS_KEY, RECENTS_LS_KEY } from '../views/reports-hub.js';
import { reportsCatalog, REPORTS_17, REPORT_GROUPS } from '../app/reports-catalog.js';
import { PANEL_BY_ID, PANELS, SECTIONS } from '../app/panel-registry.js';
import { DEFAULT_ROLES, buildBundleMigration, canSeePanel } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const roles = buildBundleMigration(DEFAULT_ROLES); // every built-in role on its default bundles
const seesAs = (roleId) => (p) => canSeePanel(p, { roleId, roles, globalList: [] });
const seesAll = () => true;

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(ReportsHub, { onOpenPanel: () => {}, onLaunchSubscription: () => {}, onClose: () => {}, ...props })); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}
const ids = (container) => [...container.querySelectorAll('[data-report-id]')].map(n => n.getAttribute('data-report-id'));
const uniq = (a) => [...new Set(a)];

// The 26 screens that carried section:'reports' before this change (measured against main, v6.198).
const OLD_REPORTS_26 = ['my-reports', 'above-store', 'gm-brief', 'leader-one-pager', 'loss-prevention', 'custom-reports',
  'controls-food-cost-link', 'weather-impact', 'price-change-impact', 'location-dossier', 'item-velocity', 'channel-mix',
  'labor-opportunity-cost', 'cash-variance-pattern', 'fob-reference-table', 'targets-vs-actual', 'dt-oepe-report',
  'daypart-oepe-report', 'spot-check-ruler-report', 'conversion-efficiency', 'oil-efficiency', 'one-pager',
  'operator-summary', 'ranking', 'delivery-reconciliation', 'weekly-count-status'];

describe('the catalog is exactly 17 reports', () => {
  it('lists exactly 17 unique reports for a reader who can open everything', () => {
    const list = reportsCatalog(seesAll);
    expect(list).toHaveLength(17);
    expect(uniq(list.map(e => e.id))).toHaveLength(17);
    expect(REPORTS_17).toHaveLength(17);
    expect(list.map(e => e.group)).toEqual([...list.map(e => e.group)].sort((x, y) => REPORT_GROUPS.indexOf(x) - REPORT_GROUPS.indexOf(y))); // listed in group order
  });
  it('has the 17 names the owner approved, and the 8 groups in order, each non-empty', () => {
    expect(REPORTS_17.map(r => r.label).sort()).toEqual([
      'Cash and controls', 'Custom reports', 'Drive-thru speed', 'Food cost and inventory', 'Forecast accuracy',
      'Form completions', 'Guest experience', 'Item velocity', 'Labor opportunity cost', 'Leaderboards', 'Pay rate history',
      'Performance trends', 'Sales channels', 'Scorecard', 'Supplier efficiency', 'Visit readiness', 'What moved sales',
    ]);
    expect(REPORT_GROUPS).toEqual(['Today', 'Sales', 'Speed', 'Cash and food cost', 'People', 'Guests', 'Leadership', 'Custom']);
    for (const g of REPORT_GROUPS) expect(REPORTS_17.some(r => r.group === g), g).toBe(true);
    for (const r of REPORTS_17) expect(REPORT_GROUPS).toContain(r.group);
  });
  it('every screen a report points at is a real registry panel (never a dead link)', () => {
    for (const r of REPORTS_17) for (const id of r.screens) expect(PANEL_BY_ID[id], `${r.id} -> ${id}`).toBeTruthy();
  });
  it('the rendered admin hub shows exactly those 17 cards', async () => {
    const { container, root } = await mount({ sees: seesAll });
    expect(ids(container)).toHaveLength(17);
    expect(uniq(ids(container)).sort()).toEqual(REPORTS_17.map(r => r.id).sort());
    act(() => root.unmount()); container.remove();
  });
});

describe('no unique report is lost', () => {
  it('each of the 26 old Reports screens is still a registry panel, and is either a screen of one of the 17 or a deliberate move/host', () => {
    const inHub = new Set(REPORTS_17.flatMap(r => r.screens));
    const movedOrHub = { 'gm-brief': 'tools', 'delivery-reconciliation': 'tools', 'my-reports': 'the hub itself',
      'leader-one-pager': 'folded into above-store (scope selector) since #190' };
    for (const id of OLD_REPORTS_26) {
      expect(PANEL_BY_ID[id], `${id} deleted`).toBeTruthy();
      expect(inHub.has(id) || id in movedOrHub, `${id} unaccounted for`).toBe(true);
    }
  });
  it('no screen changed kind or lost its route: legacy-role restrictions (disabledPanels only express nav/test-kitchen) are untouched', () => {
    // rbac-tier-preset.js's EXPRESSIBLE_KINDS = nav + test-kitchen. Demoting a screen to kind:'internal' would
    // silently lift every per-role restriction on it for a role still on the legacy model -- so this card does not.
    const wasNav = OLD_REPORTS_26.filter(id => !['leader-one-pager', 'delivery-reconciliation'].includes(id));
    for (const id of wasNav) expect(PANEL_BY_ID[id].kind, id).toBe('nav');
    expect(PANEL_BY_ID['leader-one-pager'].kind).toBe('internal');
    expect(PANEL_BY_ID['delivery-reconciliation'].kind).toBe('test-kitchen');
  });
});

describe('moves out of Reports', () => {
  it('Delivery Reconciliation, GM Letters and Pricing Engine are in Tools; Events in Planning; Performance Reviews in People and HR', () => {
    expect(SECTIONS.map(s => s.id)).toContain('tools');
    expect(PANEL_BY_ID['delivery-reconciliation'].section).toBe('tools');
    expect(PANEL_BY_ID['gm-brief'].section).toBe('tools');
    expect(PANEL_BY_ID['pricing-engine'].section).toBe('tools');
    expect(PANEL_BY_ID['events'].section).toBe('planning');
    expect(PANEL_BY_ID['perf-reviews'].section).toBe('people');
  });
  it('none of the five is a screen of any of the 17', () => {
    const inHub = new Set(REPORTS_17.flatMap(r => r.screens));
    for (const id of ['delivery-reconciliation', 'gm-brief', 'pricing-engine', 'events', 'perf-reviews']) expect(inHub.has(id), id).toBe(false);
  });
  it('no panel is left in Reports that is not one of the old 26', () => {
    const stray = PANELS.filter(p => p.section === 'reports' && !OLD_REPORTS_26.includes(p.id)).map(p => p.id);
    expect(stray).toEqual([]);
  });
});

describe('role gating: the GM test login sees only what its role can open', () => {
  it('GM (bundle model): the listed set is exactly the reports with at least one screen the GM can open', async () => {
    const sees = seesAs('gm');
    const expected = REPORTS_17.filter(r => r.screens.some(id => sees(PANEL_BY_ID[id]))).map(r => r.id);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(17);
    const { container, root } = await mount({ sees });
    expect(ids(container)).toEqual(expected);
    // pinned down: the GM's bundles hold the target report + the starter scorecard, and none of the payroll / cash / speed ones
    expect(ids(container)).toEqual(['scorecard', 'custom-reports']);
    for (const hidden of ['pay-rate-history', 'cash-and-controls', 'drive-thru-speed', 'guest-experience', 'leaderboards']) {
      expect(ids(container)).not.toContain(hidden);
    }
    act(() => root.unmount()); container.remove();
  });
  it('a card opens the first screen the reader can open, and lists only the other screens they can open', () => {
    const sees = seesAs('gm');
    const sc = reportsCatalog(sees).find(e => e.id === 'scorecard');
    expect(sees(PANEL_BY_ID['one-pager'])).toBe(false);
    expect(sc.openId).toBe('targets-vs-actual');
    expect(sc.members.map(m => m.id)).toEqual(['location-dossier']);
    // never a screen the reader cannot open
    for (const e of reportsCatalog(sees)) for (const id of [e.openId, ...e.members.map(m => m.id)]) expect(sees(PANEL_BY_ID[id]), id).toBe(true);
  });
  it('a denied role sees nothing; a panel held systemwide drops out for GM but not for admin', () => {
    expect(reportsCatalog(() => false)).toEqual([]);
    const heldSees = (roleId) => (p) => canSeePanel(p, { roleId, roles, globalList: ['report'] });
    expect(reportsCatalog(heldSees('gm')).map(e => e.id)).toEqual(['scorecard']);
    expect(reportsCatalog(heldSees('admin'))).toHaveLength(17);
  });
  it('legacy fallback: with only a perm-key predicate, a report whose only screen needs payroll.view is hidden without it', () => {
    const can = (k) => k !== 'payroll.view';
    const got = reportsCatalog(p => !p.perm || can(p.perm)).map(e => e.id);
    expect(got).toContain('scorecard');
    expect(got).not.toContain('pay-rate-history');
    expect(got).toHaveLength(16);
  });
});

describe('opening, pinning and recents', () => {
  let container, root;
  beforeEach(() => { try { localStorage.clear(); } catch {} });
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });

  it('clicking a card opens its primary screen; an "Also in this report" link opens that screen', async () => {
    const opened = [];
    ({ container, root } = await mount({ sees: seesAll, onOpenPanel: id => opened.push(id) }));
    const card = container.querySelector('[data-report-id="drive-thru-speed"]');
    act(() => { card.querySelector('button').click(); });
    act(() => { card.querySelector('[data-member-id="daypart-oepe-report"]').click(); });
    expect(opened).toEqual(['dt-sos', 'daypart-oepe-report']);
  });
  it('pinning moves a report to a Pinned section on top, persists it, and unpinning removes it', async () => {
    ({ container, root } = await mount({ sees: seesAll }));
    const pinBtn = () => container.querySelector('[data-report-id="item-velocity"] button[aria-label^="Pin"], [data-report-id="item-velocity"] button[aria-label^="Unpin"]');
    expect(container.textContent).not.toContain('★ Pinned');
    act(() => { pinBtn().click(); });
    expect(container.textContent).toContain('★ Pinned');
    expect(JSON.parse(localStorage.getItem(PINS_LS_KEY)).pins).toEqual(['item-velocity']);
    expect(container.querySelectorAll('[data-report-id="item-velocity"]').length).toBe(2); // pinned copy + its group copy
    expect(container.querySelector('[data-report-id]').getAttribute('data-report-id')).toBe('item-velocity'); // first card on the page
    act(() => { pinBtn().click(); });
    expect(container.textContent).not.toContain('★ Pinned');
    expect(JSON.parse(localStorage.getItem(PINS_LS_KEY)).pins).toEqual([]);
  });
  it('a pinned report the reader can no longer open is not shown (role gating beats the saved pin)', async () => {
    localStorage.setItem(PINS_LS_KEY, JSON.stringify({ pins: ['pay-rate-history', 'custom-reports'], savedAt: 1 }));
    ({ container, root } = await mount({ sees: seesAs('gm') }));
    expect(ids(container)[0]).toBe('custom-reports');
    expect(ids(container)).not.toContain('pay-rate-history');
  });
  it('running a report records it under "Recently run" (device-local), most recent first', async () => {
    ({ container, root } = await mount({ sees: seesAll }));
    act(() => { container.querySelector('[data-report-id="item-velocity"] button').click(); });
    act(() => { container.querySelector('[data-report-id="leaderboards"] button').click(); });
    expect(JSON.parse(localStorage.getItem(RECENTS_LS_KEY))).toEqual(['leaderboards', 'item-velocity']);
    expect(container.textContent).toContain('Recently run');
  });
  it('pure helpers: togglePin / pushRecent', () => {
    expect(togglePin([], 'a')).toEqual(['a']);
    expect(togglePin(['a', 'b'], 'a')).toEqual(['b']);
    expect(pushRecent(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(pushRecent(['1', '2', '3', '4', '5'], '6')).toEqual(['6', '1', '2', '3', '4']);
  });
  it('My Reports is still its own tab and the old category names are gone', async () => {
    ({ container, root } = await mount({ sees: seesAll }));
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toContain('⭐ My Reports');
    expect(labels).toContain('All (17)');
    for (const old of ['Daily & Operations', 'Sales & Forecasting', 'Financial & Promotions']) expect(container.textContent).not.toContain(old);
  });
});
