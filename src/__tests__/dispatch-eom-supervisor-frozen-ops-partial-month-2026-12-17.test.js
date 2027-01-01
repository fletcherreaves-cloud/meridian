// @vitest-environment happy-dom
// @ts-nocheck
// Re-wire 2/3 (2026-12-17). EOM Supervisor read OT hours/$, Punched Labor % and Cash +/- straight off
// ds.opsLaborRows / ds.opsCashRows (qsr_labor_summary / qsr_cash_sheet), which froze at 2026-11-17:
//   * November: any row at all won, so a store showed Nov 1-17 as "the month" -- OT hours/$ and Cash +/- were
//     17/30ths of the truth, and Punched Labor % = (17 days of crew $) / (30 days of FOB sales) read ~13% for a
//     23% store.
//   * December: no row, so OT fell through to the manual labor upload (dead) and read blank, although ctrl_rows
//     (Operations Report email) has OT for every day.
// The fix sums the per-day auto-first chain (opsLaborRows -> ctrlRows -> laborRows) for OT, and only trusts the
// frozen-table month totals when they cover the whole closed month. Drives the REAL panel.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({ loadEbosMonthlyByStore: async () => ({}) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMSupervisorPanel } = await import('../views/eom-supervisor.js');

const LOC = '3708';
const chain = {}; Object.assign(chain, { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ data: null, error: null }) });
const fakeSupabase = { from: () => chain };
const d = (m, day) => new Date(2026, m - 1, day);

// Nov 2026: QSRSoft-pull rows Nov 1-17 only (1 OT hr/day, $10, crew $2,000/day, cash -5/day); ctrl_rows Nov 1-30
// (2 OT hr/day, $20, laborPct 23%, cash -3/day). FOB snapshot: $300,000 of product sales.
const NOV_OPS_LABOR = [];
const NOV_OPS_CASH = [];
const NOV_CTRL = [];
for (let day = 1; day <= 30; day++) {
  if (day <= 17) {
    NOV_OPS_LABOR.push({ loc: LOC, date: d(11, day), otHrs: 1, otDollar: 10, over_time_total_hours: 1, over_time_total_dollars: 10, laborDollar: 2000, crew_labor_dollars: 2000 });
    NOV_OPS_CASH.push({ loc: LOC, date: d(11, day), cashOSAmt: -5, cash_over_or_short: -5 });
  }
  NOV_CTRL.push({ loc: LOC, date: d(11, day), otHrs: 2, otDollar: 20, laborPct: 0.23, cashOSAmt: -3, cashOSPct: 0 });
}
const baseDs = {
  allMonthlyTargets: { '2026-11': { [LOC]: { tProdSales: 300000 } }, '2026-12': { [LOC]: { tProdSales: 300000 } } },
  fobRows: [],
  qsrFobRows: [{ loc: '000' + LOC, date: '2026-11-30', prodSalesAmt: 300000, compWasteAmt: 100, rawWasteAmt: 50, condimentsAmt: 20, empMgrMealsAmt: 10, statVarianceAmt: 5, unexplainedAmt: 2 },
                { loc: '000' + LOC, date: '2026-12-10', prodSalesAmt: 300000, compWasteAmt: 100, rawWasteAmt: 50, condimentsAmt: 20, empMgrMealsAmt: 10, statVarianceAmt: 5, unexplainedAmt: 2 }],
};

let container, root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => { root.unmount(); }); container.remove(); });
async function render(ds, period) {
  await act(async () => {
    root.render(React.createElement(EOMSupervisorPanel, { ds: { ...baseDs, ...ds }, settings: {}, supabase: fakeSupabase, period, scopedLocs: [LOC] }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  return container.textContent;
}

describe('EOM Supervisor over the frozen Operations Report pull', () => {
  it('November OT hours sum the whole month from the Operations Report, not the retired pull', async () => {
    const txt = await render({ opsLaborRows: NOV_OPS_LABOR, opsCashRows: NOV_OPS_CASH, ctrlRows: NOV_CTRL }, '2026-11');
    expect(txt).toContain('60.00');      // 30 x 2h. Report first since 2027-01-01: the pull's last day (Nov 17) was a partial stub
    expect(txt).not.toContain('17.00');
  });

  it('November Cash +/- sums the month through the per-day chain, not 17 days of qsr_cash_sheet', async () => {
    const txt = await render({ opsLaborRows: NOV_OPS_LABOR, opsCashRows: NOV_OPS_CASH, ctrlRows: NOV_CTRL }, '2026-11');
    expect(txt).toContain('90.00');      // 30 x -$3 (the Operations Report cash O/S leads the chain)
    expect(txt).not.toContain('85.00');  // 17 x -$5 = the frozen pull's partial month
  });

  it('November Punched Labor % is not (17 days of crew $) / (30 days of sales)', async () => {
    const txt = await render({ opsLaborRows: NOV_OPS_LABOR, opsCashRows: NOV_OPS_CASH, ctrlRows: NOV_CTRL }, '2026-11');
    // 17 x $2,000 / $300,000 = 11.33% would be the partial-month number; the per-day chain says 23.00%.
    expect(txt).not.toContain('11.33%');
    expect(txt).toContain('23.00%');
  });

  it('December (frozen pull has nothing) still shows OT from the Operations Report email rows', async () => {
    const ctrl = []; for (let day = 1; day <= 10; day++) ctrl.push({ loc: LOC, date: d(12, day), otHrs: 3, otDollar: 30, laborPct: 0.2 });
    const txt = await render({ ctrlRows: ctrl }, '2026-12');
    expect(txt).toContain('30.00');      // 10 days x 3h (was a blank "—": the manual labor upload is dead)
  });

  it('a fully covered closed month still uses the QSRSoft pull totals (no behaviour change when coverage is complete)', async () => {
    const full = []; for (let day = 1; day <= 30; day++) full.push({ loc: LOC, date: d(11, day), otHrs: 1, otDollar: 10, over_time_total_hours: 1, over_time_total_dollars: 10, laborDollar: 2000, crew_labor_dollars: 2000 });
    const txt = await render({ opsLaborRows: full, ctrlRows: [] }, '2026-11');
    expect(txt).toContain('30.00');      // 30 x 1h
    expect(txt).toContain('20.00%');     // 30 x $2,000 / $300,000
  });
});
