// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch 2026-12-15 (production data check, owner report): "District View's own Data Status
// still says 'Live'" while real auto streams feeding it were stale or had been deliberately
// paused for weeks (the QSRSoft Operator Security Notice compliance pause). The tile used to be
// a blanket `ds.loaded ? 'Live' : 'Mock'` -- true the instant ANY data loaded this session, with
// no regard to whether any individual stream has gone stale. Fixed by wiring it to the SAME
// per-stream worstStream() check At-A-Glance's own checklist/freshness badges already use, so
// this tile can never disagree with those. Uses the same proven DistrictGrid render harness as
// dispatch-viewas-scope-batch-2026-11-11.test.js.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DistrictGrid } from '../views/store-dash.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mkStore(loc, name, opsScore = 78) {
  return {
    loc, name,
    p: { laborPct: 0.28, oepe: 175, tpph: 92, _cov: {} },
    t: { tOepe: 180, tTpph: 90, tCrewLabor: 0.30 },
    opsScore, ctrlScore: 82, vel: null,
    pSales: 52000, pLY: 49500,
    findings: [], gm: null, hasRecords: false,
  };
}
const GOOD = mkStore('3708', 'Ardmore-Broadway');

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); container = root = undefined; });

function mount(ds) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(React.createElement(DistrictGrid, {
      stores: [GOOD], ds, settings: {}, dateRange: { s: new Date(), e: new Date() },
      userEvents: [], onSelectStore: () => {},
    }));
  });
}

describe('District View Data Status — reflects per-source staleness, not a blanket "Live" (dispatch 2026-12-15)', () => {
  it('reads "Mock" when no data has loaded this session (unchanged behavior)', () => {
    mount({ loaded: false });
    expect(container.textContent).toContain('Mock');
    expect(container.textContent).not.toContain('Live');
  });

  it('reads "Live" when loaded and every loaded stream is current', () => {
    const today = new Date();
    mount({ loaded: true, salesLedgerRows: [{ loc: '3708', date: today }] });
    expect(container.textContent).toContain('Live');
  });

  it('reads "Stale (<label>)", not "Live", when the worst loaded stream is crit-stale', () => {
    const longAgo = new Date(); longAgo.setDate(longAgo.getDate() - 40);
    mount({ loaded: true, salesLedgerRows: [{ loc: '3708', date: longAgo }] });
    expect(container.textContent).toMatch(/Stale/);
    expect(container.textContent).toContain('Sales Ledger');
    // never claims "Live" while a real stream is critically stale
    const dataStatusCard = [...container.querySelectorAll('.kpi-card')].find(el => el.textContent.includes('Data Status'));
    expect(dataStatusCard.textContent).not.toContain('Live');
  });

  it('reads "Delayed (<label>)" for a merely warn-stale stream (not yet crit)', () => {
    const fewDaysAgo = new Date(); fewDaysAgo.setDate(fewDaysAgo.getDate() - 3);
    mount({ loaded: true, salesLedgerRows: [{ loc: '3708', date: fewDaysAgo }] });
    const dataStatusCard = [...container.querySelectorAll('.kpi-card')].find(el => el.textContent.includes('Data Status'));
    expect(dataStatusCard.textContent).toMatch(/Delayed/);
  });

  it('a deliberately PAUSED stream (QSRSoft compliance pause) never counts as the worst, and still reads "Live" when nothing else is stale', () => {
    const today = new Date();
    const frozenNov17 = new Date('2026-11-17');
    mount({
      loaded: true,
      salesLedgerRows: [{ loc: '3708', date: today }],       // fresh, unpaused stream
      qsrFobRows: [{ loc: '3708', date: frozenNov17 }],       // paused stream, frozen for weeks
    });
    const dataStatusCard = [...container.querySelectorAll('.kpi-card')].find(el => el.textContent.includes('Data Status'));
    expect(dataStatusCard.textContent).toContain('Live');
    expect(dataStatusCard.textContent).not.toMatch(/Stale|Delayed/);
  });

  it('the tile\'s own title/tooltip names the worst stream and its age (admin can see which source is behind)', () => {
    const longAgo = new Date(); longAgo.setDate(longAgo.getDate() - 40);
    mount({ loaded: true, salesLedgerRows: [{ loc: '3708', date: longAgo }] });
    const dataStatusCard = [...container.querySelectorAll('.kpi-card')].find(el => el.textContent.includes('Data Status'));
    expect(dataStatusCard.title).toMatch(/Sales Ledger/);
    expect(dataStatusCard.title).toMatch(/days? old/);
  });
});
