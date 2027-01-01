// @vitest-environment happy-dom
// The owner's screened food cost report through the REAL month-end screen, and proof that nobody else sees any of it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let newest = '', asked = 0;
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
  // Fries run short the same way every month at this store, quarter patties only in the newest.
  loadQsrVarianceHistoryAll: async ({ periods, usage }) => { if (usage) asked++; return periods.flatMap(period => [['00004-849', 'FRIES/440 NATURAL F16/6', -600], ['00006-465', '4:1 100% Beef Patty', period === periods[periods.length - 1] ? -1000 : -60]]
    .flatMap(([wrin, descr, d]) => Array.from({ length: wrin[4] === '4' ? 19 : 1 }, (_, n) => ({ loc: String(3708 + n), period, wrin, descr, cls: 'Food', dolDiff: d, variance: d, expUsage: 900 })))); },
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


const click = async (c, t) => { const b = [...c.querySelectorAll('button')].filter(x => x.textContent === t).pop(); expect(b, `"${t}" not found`).toBeTruthy(); await act(async () => { b.click(); }); };

const open = async (container, root, props) => { await renderPanel(root, props); await click(container, '🔬 Diagnose'); await act(async () => { await new Promise(r => setTimeout(r, 30)); }); return document.body.textContent; };

describe("the owner's screened report", () => {
  let container, root;
  beforeEach(() => { asked = 0; ({ container, root } = mountRoot()); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('nobody else gets the switch, the list, or the extra data load', async () => {
    for (const userRole of ['admin', 'owner', 'vp', 'do', 'area_supervisor', 'gm']) {
      const t = await open(container, root, { userRole });
      expect(t, userRole).not.toMatch(/What's different|Only you see|Worth a question|Short almost everywhere/); expect(asked, userRole).toBe(0);
      act(() => root.unmount()); container.remove(); ({ container, root } = mountRoot());
    }
  });
  it('he opens on what is different, can switch to the full list, and Copy follows the page he is on', async () => {
    let got = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { got = t; } } });
    const t = await open(container, root, { userRole: 'admin', ownerPreview: true });
    expect(t).toMatch(/Worth a question: 1 of 2 items/); expect(t).toMatch(/Short almost everywhere \(1\)/); expect(t).not.toMatch(/Focus now|CRITICAL/); expect(t).toMatch(/1 worth a question, 0 not sure yet, 1 set aside/);
    await click(document.body, 'Copy'); expect(got).toMatch(/Worth a question/);
    await click(document.body, 'Full list');
    expect(document.body.textContent).toMatch(/Focus now/); expect(document.body.textContent).not.toMatch(/Worth a question/);
    await click(document.body, 'Copy'); expect(got).toMatch(/Focus now/); expect(got).not.toMatch(/Worth a question/);
  });
  it('the list opens from the Scans menu for him only', async () => {
    await renderPanel(root, { userRole: 'admin', ownerPreview: true });
    const menu = async () => { const b = [...container.querySelectorAll('button')].find(x => /^Scans/.test(x.textContent.trim())); expect(b).toBeTruthy(); await act(async () => { b.click(); }); };
    await menu();
    const item = [...document.querySelectorAll('button')].find(x => /Short almost everywhere \(only you\)/.test(x.textContent));
    await act(async () => { item.click(); await new Promise(r => setTimeout(r, 30)); });
    expect(document.body.textContent).toMatch(/not proven loss/); expect(document.body.textContent).toMatch(/Fries/); expect(document.body.textContent).toMatch(/recipe, yield/);
    act(() => root.unmount()); container.remove(); ({ container, root } = mountRoot());
    await renderPanel(root, { userRole: 'admin' }); await menu();
    expect(document.body.textContent).toMatch(/Chronic offenders/); expect(document.body.textContent).not.toMatch(/Short almost everywhere/);
  });
  it('the store message he sends is the same one as before', async () => {
    await renderPanel(root, { userRole: 'admin', ownerPreview: true });
    await click(container, '✉️ Draft');
    expect(document.body.textContent).toMatch(/1\. Quarter patties: less than expected \(\$1,000\)/); expect(document.body.textContent).not.toMatch(/Worth a question|district list/);
  });
});
