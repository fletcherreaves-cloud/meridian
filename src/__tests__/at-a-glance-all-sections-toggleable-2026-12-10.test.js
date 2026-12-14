// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-10 fix (owner report: "can we make sure all sections are available to be toggled on
// or off"). Four grid tiles -- EOMScoreboardTile, OpportunityTile, ItemsRecountedTile,
// CountFobPulseTile -- rendered unconditionally in the "Loaded Data"/tile grid with no DEF_SECS
// entry at all, so there was no row for any of them in the Configure KPI Sections panel and no
// way to turn one off. Fixed by adding a DEF_SECS entry (default on:true, so nothing changes for
// an existing user until they explicitly toggle one) and gating each render on
// secs.find(s=>s.id===X&&s.on), the same mechanism every other section already used.
// Renders the real AtAGlance component (not a list of ids) per dispatch16's "would this
// verification still pass if the wiring were reverted" rule -- a test that only checked a
// hardcoded id list could pass even if a tile's render site were never actually gated.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const baseProps = {
  stores: [{ loc: '3708' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: recent(10), e: recent(1) },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP,
};
// Same minimal "clear the no-data gate" fixture every sibling AAG test file uses.
const withSales = extra => ({ loaded: true, qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }], ...extra });

const NEW_SECTIONS = [
  { id: 'eom-sb', label: 'EOM Count Progress' },
  { id: 'opportunity', label: 'Opportunity $' },
  { id: 'eom-recount', label: 'Items Recounted' },
  { id: 'count-fob-pulse', label: 'Count & FOB Pulse' },
];

// Renamed from "Sections ☰" to "✏️ Edit Layout" (dispatch: drag-and-drop layout editor,
// 2026-12-14) -- same boolean/same panel, just a clearer label now that it also puts the grid
// into drag mode. Matched by a stable substring that survives either its "editing" or "live"
// label state (the button also reads "✓ Done Editing" once toggled on).
const clickSectionsButton = container => {
  const btnEl = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('Edit Layout') || b.textContent.includes('Done Editing'));
  expect(btnEl, 'Edit Layout toggle button not found').toBeTruthy();
  act(() => { btnEl.click(); });
};

describe('every At-A-Glance grid tile has a Configure KPI Sections toggle', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('lists all four previously-ungated tiles as real chips in the Sections panel', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    clickSectionsButton(container);
    for (const { label } of NEW_SECTIONS) {
      expect(container.textContent, `${label} missing from Configure KPI Sections`).toContain(label);
    }
  });

  it('"Opportunity $" renders by default (on:true, unchanged behavior for existing users)', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('Opportunity $');
  });

  // secs is React.useState's LAZY initializer -- it only re-reads localStorage on a fresh
  // mount, not on a second render() to the same root/instance. Each "toggled off" case below
  // therefore sets mf_kpi_secs BEFORE its own single render(), the same one-shot pattern
  // home-did-it-work.test.js's own toggle test already uses -- a render-twice-on-one-root
  // version of this test silently proved nothing (caught in this dispatch's own first run).
  it('"Opportunity $" is hidden by the toggle, not just by its own data state', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'opportunity', label: 'Opportunity $', icon: '💰', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Opportunity $');
  });

  it('"Count & FOB Pulse" is hidden by the toggle even when its own data would otherwise let it render', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'count-fob-pulse', label: 'Count & FOB Pulse', icon: '📈', on: false }]));
    const ds = withSales({ qsrFobRows: [{ loc: '3708', date: recent(1), prodSalesAmt: 10000, rawWasteAmt: 50 }] });
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Count & FOB Pulse');
  });

  it('"Items Recounted" is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'eom-recount', label: 'Items Recounted', icon: '🔁', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Items Recounted');
  });
});

// Follow-on owner report, same session: "what are missing is Needs you today, opportunity $,
// items recounted, count & fob pulse, patch heatmap, bullseye, lock deadlines, sales & guest
// counts. controls & integrity there but labeled something else, just rename. also, give toggle
// for this week - district projection." Needs You Today / Sales & Guest Counts already had real
// toggles (ids 'attention'/'sales', confirmed by reading DEF_SECS directly) -- this second round
// targets the four genuinely-ungated items (Patch Heatmap and Bullseye are their own top-level
// grid children, not sub-parts of Intelligence Summary; Lock Deadlines and "This Week — District
// Projection" are their own separable render blocks within/after Projections & Forecasting) plus
// the Controls & Labor -> Controls & Integrity label correction.
describe('second round: Patch Heatmap / Bullseye / Lock Deadlines / This Week — District Projection toggles + the Controls label fix', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('lists all four as real chips in the Sections panel, and no longer lists the old "Controls & Labor" label', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    clickSectionsButton(container);
    for (const label of ['Patch Heatmap', 'Bullseye', 'Lock Deadlines', 'This Week — District Projection']) {
      expect(container.textContent, `${label} missing from Configure KPI Sections`).toContain(label);
    }
    expect(container.textContent).not.toContain('Controls & Labor');
  });

  it('the Controls tile\'s own on-screen header now matches its Configure KPI Sections chip', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('Controls & Integrity'); // the real tile header, unchanged
    clickSectionsButton(container);
    expect(container.textContent).toContain('Controls & Integrity'); // same label now used for the toggle chip
  });

  it('"Patch Heatmap" is hidden by the toggle (district-altitude fixture, so the viewAsAltitude!==\'store\' gate alone would otherwise show it)', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'patch-heatmap', label: 'Patch Heatmap', icon: '🗺', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, viewAsAltitude: 'district', onNav: NOOP })); });
    expect(container.textContent).not.toContain('Patch Heatmap');
  });

  it('"Bullseye" is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'bullseye', label: 'Bullseye', icon: '🎯', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, viewAsAltitude: 'district', onNav: NOOP })); });
    expect(container.textContent).not.toContain('Bullseye');
  });

  it('"Lock Deadlines" renders by default (on:true, unchanged behavior)', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('Lock Deadlines');
  });

  // Same lazy-initializer gotcha as the first round above -- set localStorage BEFORE the one
  // render() call in each of these, never re-render the same root a second time with it.
  it('"Lock Deadlines" is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'lock-deadlines', label: 'Lock Deadlines', icon: '🔒', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Lock Deadlines');
  });

  it('"This Week — District Projection" renders by default (on:true, unchanged behavior)', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('This Week — District Projection');
  });

  it('"This Week — District Projection" is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'week-district-projection', label: 'This Week — District Projection', icon: '📊', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('This Week — District Projection');
  });
});

// Third round, same owner report thread: "Action Checklist should also be able to be toggled
// along with scanner pulse and today's movers... add the loaded data strip to toggle also."
describe('third round: Action Checklist / Scanner Pulse / Today\'s Movers / Loaded Data strip toggles', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('lists all four as real chips in the Sections panel', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    clickSectionsButton(container);
    for (const label of ['Scanner Pulse', "Today's Movers", 'Action Checklist', 'Loaded Data']) {
      expect(container.textContent, `${label} missing from Configure KPI Sections`).toContain(label);
    }
  });

  // Scanner Pulse and Today's Movers both gate on component-internal state (a live Scanner
  // fetch effect / moversStrip) rather than a plain ds row, so forcing them to actually render
  // in a unit fixture would mean re-mocking that internal plumbing -- the structural chip check
  // above is this round's proof that a toggle exists for them; Action Checklist and Loaded Data
  // below are driven straight off ds/autoItems, so a full render-based toggle-off proof is cheap
  // and worth doing for those two.

  it('"Action Checklist" renders by default (autoItems flags model health from the base fixture) and is hidden by the toggle', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('Action Checklist');
  });

  it('"Action Checklist" is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'action-checklist', label: 'Action Checklist', icon: '📋', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Action Checklist');
  });

  it('"Loaded Data" strip renders by default and is hidden by the toggle', () => {
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).toContain('Loaded Data');
  });

  it('"Loaded Data" strip is hidden by the toggle', () => {
    localStorage.setItem('mf_kpi_secs', JSON.stringify([{ id: 'loaded-data-strip', label: 'Loaded Data', icon: '📂', on: false }]));
    const ds = withSales({});
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds, onNav: NOOP })); });
    expect(container.textContent).not.toContain('Loaded Data');
  });
});
