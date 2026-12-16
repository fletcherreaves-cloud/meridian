// @vitest-environment happy-dom
// @ts-nocheck
// Owner, live, 2026-12-15, on Performance Trends > Store Detail: "the location picker should
// definitely not be fully visible. needs to be a dropdown. Also, there are 2 location pickers on
// this panel." Then: "add the by state options as well."
//
// What the screenshot actually showed (measured by rendering the real panel, see below):
//   1. LocationSelector variant:'checklist' multi:true -- rendered fully expanded (a PATCH chip
//      row, an OPERATOR chip row and a checkbox for every store, FL 7 / OK 21) in the page header.
//   2. RANK_MODES pills "All Locations | Top 25% | Top 50% | Bottom 50% | Bottom 25%" -- NOT a
//      location picker; a ranking filter over the per-store rows already inside the scope
//      (rankFilterRows). It read as a second picker because its first pill was labelled
//      "All Locations" and it sat in the same header row in the same pill style.
// (RoutePanelShell adds only the back arrow and the screenshot Share button; ReportShell is not used.)
//
// Every test renders the REAL panel (call-site tests per the repo's "would this still pass if the
// change were reverted" rule); the revert check is recorded in the PR body.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const mock = vi.hoisted(() => ({ act: [], labor: [] }));
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadQsrActSummary: vi.fn().mockImplementation(() => Promise.resolve(mock.act)),
  loadOpsLaborSummary: vi.fn().mockImplementation(() => Promise.resolve(mock.labor)),
  loadSettledSalesRows: () => Promise.resolve({ ops: [], ledger: [], labor: [] }),
  loadQsrFob: vi.fn().mockResolvedValue([]),
  loadOpsCashSheet: vi.fn().mockResolvedValue([]),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { TrendReportPanel } = await import('../views/trend-report.js');
const { activeStoreLocs, INV_ORG_COORDS, STORE_NAMES } = await import('../constants.js');
const { LocationSelector, locationScopeLabel, buildLocationHierarchy } = await import('../components/PanelControls.js');

const ALL = activeStoreLocs().filter(l => /^\d+$/.test(l));
const OK = ALL.filter(l => INV_ORG_COORDS[l]?.state === 'OK');
const FL = ALL.filter(l => INV_ORG_COORDS[l]?.state === 'FL');
const AMANDA = ['11657', '20475', '31357']; // supervisorGroups 'Amanda Estrada' (constants.js)

// Every active store gets 70 days of sales, distinct per store so ranks differ.
function seed() {
  mock.act = []; mock.labor = [];
  const today = new Date();
  ALL.forEach((loc, i) => {
    for (let back = 1; back < 70; back++) {
      const d = new Date(today); d.setDate(d.getDate() - back);
      const dt = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const sales = 2000 + i * 100;
      mock.act.push({ loc, date: dt, sales, gc: 150 + i });
      mock.labor.push({ loc, date: dt, laborDollar: sales * 0.2 });
    }
  });
}

describe('Performance Trends -- ONE location control, collapsed by default (owner 2026-12-15)', () => {
  let container, root;
  beforeEach(() => { seed(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

  async function mount() {
    await act(async () => {
      root.render(React.createElement(TrendReportPanel, { ds: { glimpseRows: [], qsrActSummaryRows: [] }, onClose: () => {} }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  }
  const trigger = () => document.querySelector('[data-location-trigger]');
  const popover = () => document.querySelector('[data-location-popover]');
  const press = async (el) => { await act(async () => { el.click(); await Promise.resolve(); }); };
  const openPicker = async () => { await press(trigger()); expect(popover()).toBeTruthy(); };
  const chip = (kind, textStart) => [...popover().querySelectorAll(`[data-kind="${kind}"]`)].find(e => e.textContent.startsWith(textStart));
  const tableLocs = () => {
    const first = container.querySelector('table tbody');
    return [...first.querySelectorAll('tr')].map(tr => tr.querySelectorAll('td')[1].textContent.trim());
  };

  it('reproduces the owner screenshot: today the picker is a closed button, and the store checklist is NOT in the DOM', async () => {
    await mount();
    expect(trigger()).toBeTruthy();
    expect(popover()).toBeNull();
    expect(document.querySelectorAll('[role="checkbox"]').length).toBe(0);   // 0 store/patch/operator rows
    expect(document.querySelector('[data-checklist-body]')).toBeNull();
    // the "+ Add group..." select lives inside the popover too, so the only <select> left is the metric picker
    expect(container.querySelectorAll('select').length).toBe(1);
    expect(trigger().textContent).toContain('All stores');
  });

  it('exactly ONE location-picker control exists; the ranking filter is clearly a different control', async () => {
    await mount();
    expect(document.querySelectorAll('[data-location-picker]').length).toBe(1);
    expect(document.querySelectorAll('[data-location-trigger]').length).toBe(1);
    // No button anywhere is still labelled "All Locations" (the old rank pill that read as picker #2).
    const btns = [...document.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(btns).not.toContain('All Locations');
    // The rank filter is its own labelled control, in the body toolbar, not in the picker.
    const rf = container.querySelector('[data-rank-filter]');
    expect(rf).toBeTruthy();
    expect(rf.textContent).toContain('Show:');
    expect(rf.textContent).toContain('All ranks');
    expect(rf.textContent).toContain('Top 25%');
    expect(rf.querySelector('[data-location-picker]')).toBeNull();
    expect(rf.textContent).toContain('ranked within All stores');
    // ...and the page header (RoutePanelShell headerExtra) no longer carries any rank pill.
    expect(btns.filter(t => /^(Top|Bottom) \d+%$/.test(t)).length).toBe(4);
    const headerRowText = trigger().parentElement.parentElement.textContent;
    expect(headerRowText).not.toContain('Top 25%');
  });

  it('opening shows the existing hierarchy in order: All/Clear/Add group -> State -> Patch -> Operator -> Store', async () => {
    await mount();
    await openPicker();
    const pop = popover();
    const addGroup = [...pop.querySelectorAll('select')].find(s => s.textContent.includes('+ Add group'));
    expect(addGroup).toBeTruthy();
    const btnTexts = [...pop.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(btnTexts).toContain('All');
    expect(btnTexts).toContain('Clear');
    const sections = [...pop.querySelectorAll('[data-section]')].map(s => s.getAttribute('data-section'));
    expect(sections.indexOf('state')).toBe(0);
    expect(sections.indexOf('state')).toBeLessThan(sections.indexOf('patch'));
    expect(sections.indexOf('patch')).toBeLessThan(sections.indexOf('operator'));
    expect(sections.indexOf('operator')).toBeLessThan(sections.indexOf('store'));
    // State chips come from INV_ORG_COORDS.state (21 OK / 7 FL today), not a hardcoded pair.
    const states = [...pop.querySelectorAll('[data-kind="state"]')].map(e => e.textContent);
    expect(states).toEqual([`Florida (${FL.length})`, `Oklahoma (${OK.length})`]);
    expect(pop.querySelectorAll('[data-kind="store"]').length).toBe(ALL.length);
  });

  it('picking a STATE sets the scope to that state\'s stores: closed label, combined label and table all change', async () => {
    await mount();
    expect(tableLocs().length).toBe(ALL.length);
    await openPicker();
    await press(chip('state', 'Oklahoma'));
    expect(trigger().textContent).toContain(`Oklahoma (${OK.length} stores)`);
    expect(tableLocs().sort()).toEqual([...OK].sort());
    expect(container.textContent).toContain(`Oklahoma (${OK.length} stores)`);     // combined-figure label, not "All Locations"
    expect(chip('state', 'Oklahoma').getAttribute('aria-checked')).toBe('true');
    expect(popover()).toBeTruthy();                                                 // still open until dismissed
    await press(chip('state', 'Florida'));                                          // exclusive: replaces, does not add
    expect(trigger().textContent).toContain(`Florida (${FL.length} stores)`);
    expect(tableLocs().sort()).toEqual([...FL].sort());
    await press(chip('state', 'Florida'));                                          // pressing the active state returns to All
    expect(trigger().textContent).toContain('All stores');
    expect(tableLocs().length).toBe(ALL.length);
  });

  it('picking a PATCH, then single stores, then Add group / Clear / All all still change scope and table', async () => {
    await mount();
    await openPicker();
    await press(chip('patch', 'Amanda Estrada'));
    expect(trigger().textContent).toContain('Patch: Amanda Estrada');
    expect(tableLocs().sort()).toEqual([...AMANDA].sort());

    await press(popover().querySelector('button[data-location-done]'));            // Done closes
    expect(popover()).toBeNull();
    await openPicker();
    await press([...popover().querySelectorAll('button')].find(b => b.textContent.trim() === 'Clear'));
    expect(trigger().textContent).toContain('No stores');
    expect(container.textContent).toContain('No data for this period/scope.');

    await press(chip('store', AMANDA[0]));
    expect(trigger().textContent).toContain(AMANDA[0]);                            // one store: named
    await press(chip('store', AMANDA[1]));
    expect(trigger().textContent).toContain('2 stores');
    expect(tableLocs().sort()).toEqual([AMANDA[0], AMANDA[1]].sort());

    // "+ Add group..." quick-add still works (adds FL on top of the two stores).
    const add = [...popover().querySelectorAll('select')].find(s => s.textContent.includes('+ Add group'));
    await act(async () => { add.value = 'state:FL'; add.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve(); });
    expect(tableLocs().sort()).toEqual([AMANDA[0], AMANDA[1], ...FL].sort());
    expect(trigger().textContent).toContain(`${FL.length + 2} stores`);

    await press([...popover().querySelectorAll('button')].find(b => b.textContent.trim() === 'All'));
    expect(trigger().textContent).toContain('All stores');
    expect(tableLocs().length).toBe(ALL.length);
  });

  it('closes on Escape, on an outside press, and NOT on a press inside the popover', async () => {
    await mount();
    await openPicker();
    await act(async () => { popover().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(popover()).toBeTruthy();
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(popover()).toBeNull();

    await openPicker();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(popover()).toBeNull();

    await openPicker();
    await press(trigger());                                                         // trigger toggles
    expect(popover()).toBeNull();
  });

  it('keyboard: opening moves focus inside the popover and Tab / Shift+Tab never leave it; Escape returns focus to the trigger', async () => {
    await mount();
    trigger().focus();
    await act(async () => { trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); trigger().click(); await Promise.resolve(); });
    const pop = popover();
    expect(pop).toBeTruthy();
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.getAttribute('aria-modal')).toBe('true');
    // focus landed INSIDE (on the first control, the Add group select), not on the trigger / page
    expect(pop.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger());
    const focusables = [...pop.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
    const tab = async (shiftKey) => act(async () => { document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })); });
    // Tab from the LAST control wraps to the first; Shift+Tab from the FIRST wraps to the last.
    focusables[focusables.length - 1].focus();
    await tab(false);
    expect(document.activeElement).toBe(focusables[0]);
    await tab(true);
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);
    // a stray focus outside the popover is pulled back in on the next Tab
    trigger().focus();
    await act(async () => { pop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); });
    expect(pop.contains(document.activeElement)).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('a11y + naming: State chips sit in a labelled radiogroup, and the Add group select names the states (Florida/Oklahoma), not raw FL/OK codes', async () => {
    await mount();
    await openPicker();
    const group = popover().querySelector('[role="radiogroup"]');
    expect(group).toBeTruthy();
    expect(group.getAttribute('aria-label')).toBe('State');
    expect(group.querySelectorAll('[role="radio"]').length).toBe(2);
    const add = [...popover().querySelectorAll('select')].find(s => s.textContent.includes('+ Add group'));
    const stateOpts = [...add.querySelectorAll('optgroup[label="By State"] option')];
    expect(stateOpts.map(o => o.textContent)).toEqual(['Florida', 'Oklahoma']);
    expect(stateOpts.map(o => o.value)).toEqual(['state:FL', 'state:OK']);       // values (and so behavior) unchanged
  });

  it('phone width: the open popover is clamped inside the viewport and scrolls on its own', async () => {
    window.innerWidth = 375; window.innerHeight = 667;
    // Trigger sits against the right edge, low on the screen -- the worst case for overflow.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      return this.hasAttribute('data-location-trigger')
        ? { left: 280, right: 370, top: 560, bottom: 590, width: 90, height: 30, x: 280, y: 560 }
        : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    });
    await mount();
    await openPicker();
    const st = popover().style;
    const left = parseFloat(st.left), width = parseFloat(st.width);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + width).toBeLessThanOrEqual(375 - 8);
    expect(width).toBeLessThanOrEqual(375 - 16);
    expect(st.position).toBe('fixed');
    expect(st.overflowY).toBe('auto');
    // Little room below (667-590-12=65px) and much more above -> it flips above the trigger and its height never exceeds that room.
    expect(st.bottom).not.toBe('');
    // popover occupies [innerHeight - bottom - maxHeight, innerHeight - bottom]: fully on screen.
    expect(667 - parseFloat(st.bottom) - parseFloat(st.maxHeight)).toBeGreaterThanOrEqual(0);
    expect(667 - parseFloat(st.bottom)).toBeLessThanOrEqual(560); // ends above the trigger
  });

  it('the rank filter keeps its behavior: Top 25% narrows the rows inside the chosen scope', async () => {
    await mount();
    expect(tableLocs().length).toBe(ALL.length);
    const top25 = [...container.querySelectorAll('[data-rank-filter] button')].find(b => b.textContent.trim() === 'Top 25%');
    await press(top25);
    const n = tableLocs().length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(ALL.length);
    expect(top25.getAttribute('aria-pressed')).toBe('true');
    // and it ranks within the location scope, which it says
    await openPicker();
    await press(chip('state', 'Oklahoma'));
    expect(container.querySelector('[data-rank-filter]').textContent).toContain(`ranked within Oklahoma (${OK.length} stores)`);
    expect(tableLocs().every(l => OK.includes(l))).toBe(true);
  });
});

describe('LocationSelector collapsed:true is opt-in -- every other call site is unchanged', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); document.body.innerHTML = ''; });
  const stores = ALL.map(loc => ({ loc }));
  const render = (extra) => act(async () => {
    root.render(React.createElement(LocationSelector, { stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: { level: 'all', id: null }, onChange() {}, variant: 'checklist', multi: true, ...extra }));
  });

  it('without `collapsed` the checklist renders inline exactly as before (no trigger, no State chips, store rows in place)', async () => {
    await render({});
    expect(container.querySelector('[data-location-trigger]')).toBeNull();
    expect(container.querySelector('[data-checklist-body]')).toBeTruthy();
    expect(container.querySelectorAll('[data-kind="store"]').length).toBe(ALL.length);
    expect(container.querySelector('[data-kind="state"]')).toBeNull();
    const add = [...container.querySelectorAll('select')].find(x => x.textContent.includes('+ Add group'));
    expect([...add.querySelectorAll('optgroup[label="By State"] option')].map(o => o.textContent)).toEqual(['FL', 'OK']); // inline variant byte-identical
  });
  it('with `collapsed` nothing of the body is in the DOM until the trigger is pressed', async () => {
    await render({ collapsed: true });
    expect(container.querySelector('[data-checklist-body]')).toBeNull();
    expect(document.querySelector('[data-checklist-body]')).toBeNull();
    expect(container.querySelector('[data-location-trigger]')).toBeTruthy();
  });
});

describe('locationScopeLabel (pure)', () => {
  const tree = buildLocationHierarchy(ALL.map(loc => ({ loc })), INV_ORG_COORDS, STORE_NAMES);
  it('names whole states, patches, single stores, counts and the empty/all cases', () => {
    expect(locationScopeLabel({ level: 'all', id: null }, tree)).toBe('All stores');
    expect(locationScopeLabel({ level: 'multi', ids: [...ALL] }, tree)).toBe('All stores');
    expect(locationScopeLabel({ level: 'multi', ids: [...OK] }, tree)).toBe(`Oklahoma (${OK.length} stores)`);
    expect(locationScopeLabel({ level: 'multi', ids: [...FL] }, tree)).toBe(`Florida (${FL.length} stores)`);
    expect(locationScopeLabel({ level: 'multi', ids: [...AMANDA] }, tree)).toBe('Patch: Amanda Estrada');
    expect(locationScopeLabel({ level: 'multi', ids: [AMANDA[0]] }, tree)).toBe(tree.storeLabel(AMANDA[0]));
    expect(locationScopeLabel({ level: 'multi', ids: [AMANDA[0], FL[0]] }, tree)).toBe('2 stores');
    expect(locationScopeLabel({ level: 'multi', ids: [] }, tree)).toBe('No stores');
    expect(locationScopeLabel({ level: 'state', id: 'OK' }, tree)).toBe(`Oklahoma (${OK.length} stores)`);
  });
});
