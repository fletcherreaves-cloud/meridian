// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-30: make sure the Food-Cost Diagnosis popup reads the watched-folder files. Its waste checks read the frozen
// QSRSoft table only, and nothing on screen said the item list came from an older file than the FOB strip. Renders the real panel
// and clicks the real Diagnose button. Synthetic data only.
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { diagnosisSources } from '../engine/manual-inventory-detail.js';
import { periodKey } from '../engine/eom-inventory.js';

vi.setSystemTime(new Date(2026, 8, 25, 12)); // Sep 25 2026 -- NOT the EOM close window
afterAll(() => vi.useRealTimers());

const PERIOD = periodKey(new Date());

const VARIANCE = [{ loc: '3708', period: PERIOD, wrin: '1001', cls: 'Food', descr: 'Test Item', dolDiff: -90, variance: -9, updatedAt: `${PERIOD}-18T18:00:00Z` }];
const day = n => `${PERIOD}-${String(n).padStart(2, '0')}`;
const ENTRIES = Array.from({ length: 8 }, (_, i) => ({ loc: '3708', enteredAt: `${day(i + 1)}T21:00:00`, dt: day(i + 1), type: 'raw',
  submittedBy: i % 2 ? 'Closer A - e1' : 'Closer B - e2', source: 'x', amount: 12.34, periodStart: day(1), periodEnd: day(16) }));
const mem = vi.hoisted(() => ({ files: [] }));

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
  loadQsrWastePeriods: async () => [], loadQsrWasteEntries: async () => ENTRIES, loadVarianceFiles: async () => mem.files,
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
const { EOMDashboardPanel, DiagSourceNote } = await import('../views/eom-dashboard.js');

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

async function openDiagnose() {
  const m = mountRoot(); await renderPanel(m.root);
  const btn = [...m.container.querySelectorAll('button')].find(b => b.textContent === '🔬 Diagnose');
  await act(async () => { btn.click(); for (let i = 0; i < 5; i++) await Promise.resolve(); });
  return m;
}

describe('Food-Cost Diagnosis reads the watched-folder files', () => {
  let m;
  afterEach(() => { act(() => { m.root.unmount(); }); m.container.remove(); });
  it('runs the waste checks on the uploaded waste file, not the frozen table', async () => {
    mem.files = [];
    m = await openDiagnose();
    expect(m.container.textContent + document.body.textContent).toMatch(/Repeated static waste value: \$12\.34/);
  });
  it('says which files are behind the numbers', async () => {
    mem.files = [{ filename: `03708_Variance Stat_${day(1)}_to_${day(17)}.xlsx`, uploadedAt: `${day(17)}T18:00:00Z` }];
    m = await openDiagnose();
    expect(document.body.textContent).toMatch(/Item list: Variance Stat file through Sep 17 · Waste: file through Sep 16/);
  });
});

describe('DiagSourceNote', () => {
  it('states an older item list and the next step, and stays quiet when current', () => {
    const { container, root } = mountRoot();
    act(() => root.render(React.createElement(DiagSourceNote, { itemsThrough: '2026-12-20', wasteThrough: '2026-12-18', daysBehind: 9 })));
    expect(container.textContent).toBe("Item list: Variance Stat file through Dec 20 · Waste: file through Dec 18The item list is from 9 days before the FOB numbers above. Load this store's new Variance Stat once its count is done.");
    act(() => root.render(React.createElement(DiagSourceNote, { itemsThrough: '2026-12-30', wasteThrough: '2026-12-30', daysBehind: 0 })));
    expect(container.textContent).toBe('Item list: Variance Stat file through Dec 30 · Waste: file through Dec 30');
    act(() => root.unmount()); container.remove();
  });
});

describe('diagnosisSources', () => {
  const f = (to, at) => ({ filename: `34222_Variance Stat_2026-12-01_to_${to}.xlsx`, uploadedAt: at });
  const v = [{ updatedAt: '2026-12-24T18:02:07+00:00' }];
  it('names the file the rows came from and how far it trails the FOB strip', () => {
    const s = diagnosisSources({ period: '2026-12', files: [f('2026-12-20', '2026-12-20T18:15:43+00:00')], variance: v, fobAsOf: '2026-12-29' });
    expect(s).toMatchObject({ itemsThrough: '2026-12-20', daysBehind: 9, waiting: null });
  });
  it('a file dropped after the rows were written is waiting, not in use', () => {
    const s = diagnosisSources({ period: '2026-12', files: [f('2026-12-30', '2026-12-31T00:19:18+00:00'), f('2026-12-20', '2026-12-20T18:15:43+00:00')], variance: v, fobAsOf: '2026-12-29' });
    expect(s).toMatchObject({ itemsThrough: '2026-12-20', waiting: '2026-12-30' });
  });
  it("ignores another month's file and never reports a negative gap", () => {
    expect(diagnosisSources({ period: '2026-12', files: [{ filename: '34222_Variance Stat_2026-11-01_to_2026-11-30.xlsx', uploadedAt: '2026-12-02T00:00:00Z' }], variance: v }).itemsThrough).toBe(null);
    expect(diagnosisSources({ period: '2026-12', files: [f('2026-12-30', '2026-12-24T18:00:00Z')], variance: v, fobAsOf: '2026-12-29' }).daysBehind).toBe(0);
  });
});
