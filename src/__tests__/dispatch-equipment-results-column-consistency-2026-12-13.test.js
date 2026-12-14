// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Equipment Results owner note: "align column
// formatting consistently across every report section (currently inconsistent widths/alignment
// between sections showing the same kind of data)." EquipmentStoreDetailModal renders one table
// PER floor-plan zone group (Front Counter, Drive Thru, ...), each previously sizing its own
// columns off that one group's own content (`width:'max-content'`) -- so the same 4 columns
// shifted width between adjacent zone sections. Fixed with a shared <colgroup> per table shape.
// Also right-aligned the numeric columns (Items Logged / PQRG Reviewed / Views), matching every
// other count-shaped table in the app.
import { describe, it, expect, afterEach, vi } from 'vitest';

const entries = [
  { instance_id: 'i1', loc: '3708', catalog_item_id: null, manual_entry_text: 'Grill unit', placement_zone: 'front_counter', serial_number: 'SN-1', cert_date: null, action: 'added', submitted_by: 'A. Lopez', submitted_at: '2026-12-01T09:00:00Z', settings_reviewed: true, position_detail: null },
  { instance_id: 'i2', loc: '3708', catalog_item_id: null, manual_entry_text: 'Fryer unit', placement_zone: 'drive_thru', serial_number: 'SN-2', cert_date: null, action: 'added', submitted_by: 'A. Lopez', submitted_at: '2026-12-01T09:05:00Z', settings_reviewed: false, position_detail: null },
];

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadEquipmentCatalogDirect: async () => [],
  loadAllEquipmentEntriesDirect: async () => entries,
  loadEquipmentSurveyLinks: async () => [],
  createEquipmentSurveyLink: async () => ({ token: null, error: 'no-op' }),
  revokeEquipmentSurveyLink: async () => ({ error: 'no-op' }),
}));

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { EquipmentResultsPanel } from '../views/equipment-results.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(EquipmentResultsPanel, { stores: [{ loc: '3708' }], onClose: () => {} })); });
  // flush the two async loaders (catalog + entries)
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe('EquipmentResultsPanel -- consistent column widths/alignment across sections', () => {
  it('the main rollup table right-aligns its numeric columns (Items Logged / PQRG Reviewed)', async () => {
    await mount();
    const ths = [...container.querySelectorAll('th')];
    const itemsTh = ths.find(t => t.textContent === 'Items Logged');
    const pqrgTh = ths.find(t => t.textContent === 'PQRG Reviewed');
    const storeTh = ths.find(t => t.textContent === 'Store');
    expect(itemsTh.style.textAlign).toBe('right');
    expect(pqrgTh.style.textAlign).toBe('right');
    expect(storeTh.style.textAlign).toBe('left');
  });

  it('every zone-group table inside the Store Detail modal uses the SAME column widths (fixed layout + shared colgroup)', async () => {
    await mount();
    const storeCell = [...container.querySelectorAll('td')].find(td => td.textContent.includes('3708') || td.style.cursor === 'pointer');
    expect(storeCell, 'expected a clickable store-name cell').toBeTruthy();
    await act(async () => { storeCell.click(); });

    // The modal portals into document.body (ModalShell), same as ActionMenu elsewhere in the app.
    // Scope to the detail modal's own 4-column shape (Equipment/Serial #/Cert Date/Logged By) --
    // the main rollup table (5 columns) is still mounted underneath the modal overlay.
    const tables = [...document.querySelectorAll('table')].filter(t => t.querySelectorAll('col').length === 4);
    expect(tables.length, 'expected at least 2 zone-group tables (front_counter + drive_thru)').toBeGreaterThanOrEqual(2);
    const widthSets = tables.map(t => [...t.querySelectorAll('colgroup col')].map(c => c.style.width));
    const first = widthSets[0];
    expect(first.length).toBeGreaterThan(0);
    for (const ws of widthSets) expect(ws).toEqual(first);
    for (const t of tables) expect(t.style.tableLayout).toBe('fixed');
  });
});
