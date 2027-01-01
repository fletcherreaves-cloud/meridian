// @vitest-environment happy-dom
// The four depths through the REAL month-end screen: the diagnosis popup, the store message, and the GM's My Store tab. A revert of the
// wiring in eom-dashboard.js fails this even though eom-levels.js itself would still pass its own tests.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let newest = '';
vi.mock('../lib/supabase.js', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }), upsert: async () => ({ data: null, error: null }) }) },
  loadQsrOnHand: async () => ([
    { loc: '3708', wrin: '00006-465', descr: '4:1 100% Beef Patty', cls: 'Food', onHandAmt: 10, active: true, lastCounted: new Date().toISOString().slice(0, 10) },
  ]),
  loadQsrFob: async () => [],
  loadEomPeriods: async () => [],
  loadEomCountStatus: async () => [],
  saveEomCountStatus: async () => ({}),
  // Four months: fries run short in all of them, quarter patties only in the newest.
  loadQsrVarianceStat: async ({ period } = {}) => {
    newest = period > newest ? period : newest;
    await new Promise(r => setTimeout(r, 5));   // let every month's request arrive before deciding which is newest
    const r = (wrin, descr, dolDiff) => ({ loc: '3708', period, wrin, descr, cls: 'Food', dolDiff, variance: dolDiff / 2, rawWaste: 1, compWaste: 0 });
    return [r('00004-849', 'FRIES/440 NATURAL F16/6', -600), r('00006-465', '4:1 100% Beef Patty', period === newest ? -1000 : -60)];
  },
  loadQsrVarianceHistory: async () => [],
  loadQsrVarianceHistoryAll: async () => [],
  loadQsrWaste: async () => [],
  loadQsrWastePeriods: async () => [], loadQsrWasteEntries: async () => [],
  loadQsrTransfers: async () => [],
  loadQsrRawItemDetail: async () => [],
  loadQsrRawItemInfo: async () => [],
  loadEomDiagConfig: async () => null,
  saveEomDiagConfig: async () => ({}),
  triggerSync: async () => ({ ok: true }),
  loadEomDigestConfig: async () => ({ levels: ['district', 'patch'], sendHourUtc: 23 }),
  saveEomDigestConfig: async () => ({ saved: true }),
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

const STORES = [{ loc: '3708' }, { loc: '3709' }];

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

async function renderPanel(root, props = {}) {
  await act(async () => {
    root.render(React.createElement(EOMDashboardPanel, {
      stores: STORES, ds: {}, settings: {}, onClose: () => {}, initialMode: 'eom', ...props,
    }));
    await new Promise(r => setTimeout(r, 30));
  });
}


// Waits for the button itself (up to 5 s), not a fixed time: a busy machine can take longer than any fixed wait to draw the page.
const click = async (c, t) => {
  const find = () => [...c.querySelectorAll('button')].filter(x => x.textContent === t).pop();
  for (let i = 0; i < 500 && !find(); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  const b = find(); expect(b, `"${t}" not found`).toBeTruthy(); await act(async () => { b.click(); });
};

describe('month-end screen uses one set of pages', () => {
  let container, root;
  beforeEach(() => { ({ container, root } = mountRoot()); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('popup: a GM opens at Glance, a supervisor at Patterns, the owner at Everything', async () => {
    for (const [role, want, not] of [['gm', /Every food|still to count|to check/, /Short every month|FOB Variance Analysis/], ['area_supervisor', /Short every month/, /FOB Variance Analysis/], ['admin', /FOB Variance Analysis/, /Short every month/]]) {
      await renderPanel(root, { userRole: role });
      await click(container, '🔬 Diagnose');
      const pop = document.body.textContent;
      expect(pop, role).toMatch(want); expect(pop, role).not.toMatch(not);
      act(() => root.unmount()); container.remove(); ({ container, root } = mountRoot());
    }
  });
  it('popup: Copy picks up each page as it is opened', async () => {
    let got = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { got = t; } } });
    await renderPanel(root, { userRole: 'admin' });
    await click(container, '🔬 Diagnose');
    expect(document.body.textContent).toMatch(/Copy and Print include: Everything/);
    await click(document.body, 'Start here');
    await click(document.body, 'Copy');
    expect(got).toMatch(/Quarter patties/); expect(got).not.toMatch(/FOB Variance Analysis|Short every month/);
    await click(document.body, 'Patterns'); await click(document.body, 'Everything');
    expect(document.body.textContent).toMatch(/Copy and Print include: Start here, Patterns, Everything/);
    await click(document.body, 'Copy');
    expect(got).toMatch(/Quarter patties[\s\S]*Short every month[\s\S]*FOB Variance Analysis/);
  });
  it('store message opens on Start here and lists only the new item', async () => {
    await renderPanel(root, { userRole: 'admin' });
    await click(container, '✉️ Draft');
    const t = document.body.textContent;
    expect(t).toMatch(/1\. Quarter patties: less than expected \(\$1,000\)/);
    expect(t).toMatch(/Fries run short every month/);
    expect(t).not.toMatch(/Fries: |Recount Candidates|Waste flags/);
    await click(container, 'Patterns');
    expect(document.body.textContent).toMatch(/Short every month/);
  });
  it('My Store shows the same item, one at a time', async () => {
    await renderPanel(root, { userRole: 'gm', stores: [{ loc: '3708' }], accessibleLocs: ['3708'], initialMode: undefined });
    await click(container, 'Start here');
    expect(document.body.textContent).toMatch(/1 of 1Quarter patties: less than expected \(\$1,000\)/);
  });
});
