// @vitest-environment happy-dom
// @ts-nocheck
// Owner request (2026-11-30): "Show explicit 'no FOB data yet' message in EOM Diagnose when
// sales is null." Found live: a store CAN have real variance/waste/transfer data (hasDiagData
// true, which alone enables the "🔬 Diagnose" button per its own `disabled:
// !hasDiagData.has(r.loc) && !(r.components && r.components.sales)` check) while still having
// zero FOB rows for the period (components.sales stays null, since buildDiagResult's own
// `fob: c.sales ? {...} : null` never builds a fob object without it). Before this fix,
// FobStrip's `if (f.fob == null && f.fobPct == null) return null;` meant the Diagnose modal
// simply rendered nothing where the FOB strip belongs — a reader had no way to tell "no FOB
// data to judge" from "FOB is clean," for the one section this modal exists to report on.
//
// Renders the REAL EOMDashboardPanel -> real "🔬 Diagnose" button click path (not FobStrip in
// isolation, which isn't exported) — same precedent as
// dispatch-eom-fob-components-targets-2026-09-20.test.js's own header comment on why.
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { periodKey } from '../engine/eom-inventory.js';

// Same pinning as the sibling fob-components test, and for the same reason: defaultModeFor()
// switches this panel to Scoreboard (no "🔬 Diagnose" button at all) once the real wall-clock
// date enters the last 3 days of the month.
vi.setSystemTime(new Date(2026, 8, 25, 12)); // Sep 25 2026 -- NOT the EOM close window
afterAll(() => vi.useRealTimers());

const PERIOD = periodKey(new Date());

// hasDiagData comes from varByLoc/wasteByLoc/xferByLoc (eom-dashboard.js's own useMemo) --
// one real variance row is enough to put this store in that set, independent of FOB entirely.
const VARIANCE = [
  { loc: '3708', date: `${PERIOD}-15`, wrin: '1001', cls: 'F', descr: 'Test Item', varianceAmt: 50 },
];

vi.mock('../lib/supabase.js', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }), upsert: async () => ({ data: null, error: null }) }) },
  loadQsrOnHand: async () => [],
  loadQsrFob: async () => [], // the point of this test: zero FOB rows for the period
  loadEomPeriods: async () => [],
  loadEomCountStatus: async () => [],
  saveEomCountStatus: async () => ({}),
  loadQsrVarianceStat: async () => VARIANCE,
  loadQsrVarianceHistory: async () => [],
  loadQsrVarianceHistoryAll: async () => [],
  loadQsrWaste: async () => [],
  loadQsrWastePeriods: async () => [], loadQsrWasteEntries: async () => [], loadVarianceFiles: async () => [],
  loadQsrTransfers: async () => [],
  loadQsrRawItemDetail: async () => [],
  loadQsrRawItemInfo: async () => [],
  loadEomDiagConfig: async () => null,
  saveEomDiagConfig: async () => ({}),
  triggerSync: async () => ({ ok: true }),
  saveEomItemDisposition: async () => ({}),
  loadEomItemDisposition: async () => [],
  loadSelfServeTowerLocs: async () => new Set(),
  saveEomSnapshots: async () => ({}),
  loadEomSnapshots: async () => [],
  saveEomSecondaryReview: async () => ({}),
  loadEomSecondaryReview: async () => [],
  saveEomCountException: async () => ({}),
  deleteEomCountException: async () => ({}),
  loadEomCountExceptions: async () => ({}),
  createEomShareLink: async () => ({}),
  loadEbosMonthlyByStore: async () => ({}),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMDashboardPanel } = await import('../views/eom-dashboard.js');

const STORES = [{ loc: '3708' }];

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

async function renderPanel(root) {
  await act(async () => {
    root.render(React.createElement(EOMDashboardPanel, { stores: STORES, ds: {}, settings: {}, onClose: () => {} }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

describe('EOM Diagnose modal -- explicit "no FOB data yet" message when sales is null', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('shows the explicit message instead of silently omitting the FOB strip', async () => {
    ({ container, root } = mountRoot());
    await renderPanel(root);

    // hasDiagData.has('3708') is true from the mocked variance row alone -- the button must be
    // enabled even though this store's components.sales is null (zero FOB rows).
    const diagBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '🔬 Diagnose');
    expect(diagBtn, '"🔬 Diagnose" button not found — check the EOM Count row rendered').toBeTruthy();
    expect(diagBtn.disabled, 'Diagnose button unexpectedly disabled').toBe(false);
    await act(async () => { diagBtn.click(); await Promise.resolve(); });

    expect(container.textContent).toMatch(/No FOB data yet/);
  });
});
