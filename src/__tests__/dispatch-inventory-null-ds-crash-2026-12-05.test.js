// @vitest-environment happy-dom
// @ts-nocheck
// Real bug found by Sable's visual-regression harness (2026-12-05): a cold direct deep link to
// ?panel=inventory threw once on mount -- `Cannot read properties of null (reading
// 'qsrActSummaryRows')` -- because InventoryIntelligence read `ds.qsrActSummaryRows`/
// `ds.inventoryRows` directly, with no guard for the brief window before App.js's data
// hydration finishes and `ds` is still null. React's error boundary caught and recovered a
// moment later, so it wasn't fatal, but it was a real crash-then-recover on first load, not
// cosmetic. Fixed by guarding every direct `ds.` read in the component with `ds?.`, matching
// the existing `if (!ds) ...`/`ds?.` convention store-cockpit.js, signals.js, and
// store-analytics.js already use for the same race. This test mounts the REAL exported
// InventoryIntelligence (not a mock) with ds:null, per the standing "would this verification
// still pass if the change were reverted?" rule -- reverting the `ds?.` guards makes this throw.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { InventoryIntelligence } from '../views/inventory.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('InventoryIntelligence cold mount with ds:null (dispatch 2026-12-05)', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  function render(props) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(React.createElement(InventoryIntelligence, {
        stores: [], ds: null, settings: {}, onClose: () => {}, ...props,
      }));
    });
  }

  it('shows a loading state, not a crash, when ds is not yet loaded', () => {
    expect(() => render({ ds: null })).not.toThrow();
    expect(container.textContent).toContain('Loading');
  });

  it('still works once ds is a real (but empty-of-inventory) object', () => {
    expect(() => render({ ds: { qsrActSummaryRows: [], inventoryRows: [] } })).not.toThrow();
  });
});
