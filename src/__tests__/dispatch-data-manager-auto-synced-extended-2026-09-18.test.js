// @vitest-environment happy-dom
// @ts-nocheck
// Backlog: "Data Manager — show source report per data type, extend to auto-synced sources."
// DataManagerPanel already labeled every data type's SOURCE via SRC_INFO for manual/legacy
// streams, and had a bespoke live-Supabase-query section for a handful of auto-synced ones
// (LifeLenz/FOB/eBOS/DAR/Security Events) -- but ~13 other streams already eager-loaded into
// ds at startup (the SAME src/engine/stream-freshness.js STREAMS entries the freshness
// checklist reads) had no row anywhere in this panel at all: Ops Cash/Labor/Service/Sales Mix,
// LifeLenz Attendance, Inventory Summary, Forecast Week Cache, and the 6 monthly Performance-
// Review streams (Roster Stats/Employee Roster/Turnover/Digital App/McDelivery/Shift Manager).
//
// Per "would this verification still pass if reverted?": these fields never appeared in
// DataManagerPanel's rendered output before this change -- every assertion below on a specific
// label/count fails against the old code, which simply never read these ds fields.
//
// Updated 2026-12-13 (Panel Readiness triage, Batch 5) — 11 of these 13 streams are QSRSoft
// compliance-paused (see PAUSED_DSFIELDS in analytics.js) and are now collapsed by default
// behind a single "⏸ N more streams" group header instead of showing as raw "—" rows; a click
// still reveals them. Only the two non-paused streams (LifeLenz Attendance, Forecast Week
// Cache) render directly without expanding anything. Tests below click the group header open
// before asserting on a paused stream's label/count, and separately assert the label is ABSENT
// before that click — the thing this change actually set out to do.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DataManagerPanel } from '../views/analytics.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root.unmount()); container.remove(); });

function mount(ds) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(DataManagerPanel, { ds, idbCoverage: {}, onClose: () => {} })));
}

// Finds the clickable "⏸ N more streams" group header row and clicks it to reveal the paused
// extended-auto rows underneath.
function expandPausedExtGroup() {
  const row = [...container.querySelectorAll('tr')]
    .find(tr => /more streams.*QSRSoft compliance pause/.test(tr.textContent));
  expect(row, 'paused-extended group header row not found').toBeTruthy();
  act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('DataManagerPanel -- extended auto-synced source labeling', () => {
  it('a paused stream (Ops Cash Sheet) is collapsed behind the group header until expanded', () => {
    const ds = { loaded: true, opsCashRows: [{ loc: '3708', date: '2026-09-15', amt: 1 }, { loc: '3708', date: '2026-09-16', amt: 1 }] };
    mount(ds);
    expect(container.textContent).not.toContain('Ops Cash Sheet');
    expandPausedExtGroup();
    expect(container.textContent).toContain('Ops Cash Sheet');
    expect(container.textContent).toContain('2');
  });

  it('shows source-attribution text (SRC_INFO) identifying a paused stream as auto-pulled, once expanded', () => {
    const ds = { loaded: true, opsLaborRows: [{ loc: '3708', date: '2026-09-16' }] };
    mount(ds);
    expandPausedExtGroup();
    expect(container.textContent).toMatch(/QSRSoft Ops Labor Summary.*auto-pulled/);
  });

  it('a monthly Performance-Review stream (dateField "month") resolves without throwing and shows its label once expanded', () => {
    const ds = { loaded: true, rosterStatsRows: [{ loc: '3708', month: '2026-08' }, { loc: '3708', month: '2026-09' }] };
    expect(() => mount(ds)).not.toThrow();
    expandPausedExtGroup();
    expect(container.textContent).toContain('Roster Statistics');
    expect(container.textContent).toContain('2');
  });

  it('a non-paused extended-auto stream (Forecast Week Cache) renders directly, no expand needed', () => {
    const ds = { loaded: true };
    expect(() => mount(ds)).not.toThrow();
    expect(container.textContent).toContain('Forecast Week Cache');
  });

  it('all 11 paused streams are hidden by default and all appear once the group is expanded', () => {
    const ds = { loaded: true };
    mount(ds);
    const pausedLabels = [
      'Ops Cash Sheet', 'Ops Labor Summary', 'Ops Service Stats', 'Ops Sales Mix',
      'Inventory Summary/Usage', 'Roster Statistics', 'Employee Roster', 'Turnover',
      'Digital App', 'McDelivery', 'Shift Manager',
    ];
    for (const label of pausedLabels) {
      expect(container.textContent, `should be hidden before expand: ${label}`).not.toContain(label);
    }
    expandPausedExtGroup();
    for (const label of pausedLabels) {
      expect(container.textContent, `missing label after expand: ${label}`).toContain(label);
    }
    // Non-paused streams were visible all along.
    expect(container.textContent).toContain('LifeLenz Attendance');
    expect(container.textContent).toContain('Forecast Week Cache');
  });
});
