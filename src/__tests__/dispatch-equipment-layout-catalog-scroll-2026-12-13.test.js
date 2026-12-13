// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Layout Planner owner note: "catalog items
// below the fold currently can't be dragged once the page scrolls past them — give the item
// catalog its own independently-scrollable pane so drag targets stay reachable." The catalog
// column (7 groups / 39 types, taller than the floor plan + inspector columns) used to have no
// overflow/height bound of its own, so reaching an item below the fold scrolled the whole panel
// body, taking the floor plan (the drag TARGET) out of view with it. Fixed by giving the
// palette column its own bounded, independently-scrollable (sticky + overflowY:auto + capped
// maxHeight) pane.
import { describe, it, expect, afterEach, vi } from 'vitest';

vi.mock('../lib/supabase.js', () => ({
  loadEquipmentCatalogDirect: async () => [],
  loadEquipmentEntriesDirect: async () => [],
  saveEquipmentEntryDirect: async () => ({ entry: null, error: 'no-op' }),
  addEquipmentCatalogItemDirect: async () => ({ item: null, error: 'no-op' }),
  equipmentCatalogPhotoUrl: () => '',
}));

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { EquipmentLayoutPanel } from '../views/equipment-layout.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

async function mount(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(EquipmentLayoutPanel, props)); await Promise.resolve(); });
}

describe('EquipmentLayoutPanel -- catalog palette gets its own scrollable pane', () => {
  it('the "Equipment Catalog" column has overflowY:auto and a bounded maxHeight, independent of the panel body', async () => {
    await mount({ stores: [{ loc: '3708' }], onClose: () => {} });
    // Pick a store so the catalog/floor/inspector columns actually render.
    const select = [...container.querySelectorAll('select')][0];
    await act(async () => {
      select.value = select.options[1]?.value ?? select.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    const label = [...container.querySelectorAll('div')].find(d => d.textContent === 'Equipment Catalog');
    expect(label, 'Equipment Catalog column not found').toBeTruthy();
    const pane = label.parentElement;
    expect(pane.style.overflowY).toBe('auto');
    expect(pane.style.maxHeight).toMatch(/calc\(100vh/);
    expect(pane.style.position).toBe('sticky');
  });
});
