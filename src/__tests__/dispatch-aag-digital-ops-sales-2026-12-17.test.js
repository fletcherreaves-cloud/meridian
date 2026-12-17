// @vitest-environment happy-dom
// @ts-nocheck
// Re-wire 2/3 (2026-12-17). At A Glance's Digital Sales tile (channelRows) layered the emailed Sales Ledger
// over qsr_sales_mix (frozen 2026-11-17). ops_sales_daily -- the Operations Report Sales sheet, written daily by
// the ops_report handler / manual upload -- carries the identical channel $ and GC (Nov 1-16: 100% match on
// 433 store-days for dt/bf/mobile/kiosk/delivery/eat-in $ and GC, service role) and was not read here, so on any
// day the Ledger email had not landed (always the newest day) the tile said "No channel data". Drives the REAL panel.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const NOOP = () => {};
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = undefined; });
const LOC = '3708';
const date = d => new Date(2026, 11, d);
function mount(ds) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  act(() => root.render(h(AtAGlance, { stores: [{ loc: LOC }], closedLocs: [], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
    dateRange: { s: new Date(2026, 11, 1), e: new Date(2026, 11, 3, 23, 59, 59), label: 'Dec' },
    onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP, ds })));
  return container.textContent;
}
const sales = [1, 2, 3].map(d => ({ loc: LOC, date: date(d), sales: 10000, gc: 900, lySales: 9500 }));
// ops_sales_daily rows as the loader returns them (ops-sales-map.js opsSalesRowFromDb): camel, GC lower-case "Gc".
const opsSales = [1, 2, 3].map(d => ({ loc: LOC, date: date(d), productSales: 10000, allNetSales: 10000, sales: 10000, gc: 900,
  dtSales: 5000, dtGc: 400, bfSales: 1000, bfGc: 100, delivSales: 500, delivGc: 30, mopSales: 2000, mopGc: 150, kioskSales: 1000, kioskGc: 80, eatInSales: 500, eatInGc: 40 }));

describe('AtAGlance Digital Sales tile reads ops_sales_daily when the Ledger / frozen Sales Mix have nothing', () => {
  it('shows the channel mix instead of "No channel data" (MOP 20.00%, Kiosk 10.00%)', () => {
    const txt = mount({ loaded: true, qsrActSummaryRows: sales, opsSalesRows: opsSales });
    expect(txt).not.toContain('No channel data');
    expect(txt).toContain('20.00%');   // MOP 2000 / 10000
    expect(txt).toContain('10.00%');   // Kiosk 1000 / 10000
  });
  it('the emailed Sales Ledger still wins a day it covers (ops_sales_daily only fills the rest)', () => {
    const ledger = [{ loc: LOC, date: date(1), sales: 10000, allNetSales: 10000, mopSales: 4000, dtSales: 3000, bfSales: 500, delivSales: 500, kioskSales: 1000, eatInSales: 1000 }];
    const txt = mount({ loaded: true, qsrActSummaryRows: sales, salesLedgerRows: ledger, opsSalesRows: opsSales.map(r => ({ ...r, date: date(1) })) });
    expect(txt).toContain('40.00%');   // Ledger's MOP 4000/10000, not ops_sales_daily's 20.00%
  });
});
