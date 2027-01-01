// @vitest-environment happy-dom
// @ts-nocheck
// Supervisor Summary (2027-01-01): labor is dollars / sales, food comes from the newest count with its sales filled in, and the
// header says how current the numbers are. Drives the real panel. December 2026 read 21.32% averaged against a true 21.20%.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({ loadEbosMonthlyByStore: async () => ({}) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMSupervisorPanel, dataThroughLine, formatSupervisorHtml } = await import('../views/eom-supervisor.js');

const LOC = '3708', d = day => new Date(2026, 11, day);
// 30 slow days at 30% labor on $1,000 and one busy day at 10% on $30,000: dollars / sales = 12,000 / 60,000 = 20.00%; averaging reads 29.35%.
const ctrlRows = [], opsSalesRows = [];
for (let n = 1; n <= 31; n++) {
  const big = n === 31;
  ctrlRows.push({ loc: LOC, date: d(n), laborPct: big ? 0.1 : 0.3, laborDollar: big ? 3000 : 300, cashOSAmt: -1, otHrs: 0 });
  opsSalesRows.push({ loc: LOC, date: d(n), productSales: big ? 30000 : 1000, sales: big ? 30000 : 1000 });
}
// A food count file with dollars and no sales: what every one has looked like since 2026-11-29.
const noSales = { loc: '000' + LOC, date: '2026-12-31', prodSalesAmt: null, compWasteAmt: 600, rawWasteAmt: 300, condimentsAmt: 600, empMgrMealsAmt: 300, statVarianceAmt: 600, unexplainedAmt: 0, totalBaseFood: 12000 };
const ds = { allMonthlyTargets: { '2026-12': { [LOC]: { tProdSales: 60000 } } }, fobRows: [], qsrFobRows: [noSales], ctrlRows, opsSalesRows };

let box, root;
beforeEach(() => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const render = async (x = ds) => { await act(async () => { root.render(React.createElement(EOMSupervisorPanel, { ds: x, settings: {}, supabase: null, period: '2026-12', scopedLocs: [LOC] })); await Promise.resolve(); await Promise.resolve(); }); return box; };
const actual = el => [...el.querySelector('.eom-block table').querySelectorAll('tbody tr')[1].children].slice(1).map(c => c.textContent);

describe('EOM Supervisor Summary', () => {
  it('shows labor as dollars over sales, not the average of daily percents', async () => {
    expect(actual(await render())[3]).toBe('20.00%');
  });
  it('fills in the missing sales so food has a percent and sales are the whole month', async () => {
    const row = actual(await render());
    expect(row[0]).toBe('$60,000.00');
    expect(row[2]).toBe('4.00%');   // 2,400 / 60,000
  });
  it('uses the latest food sheet of the month when that is all there is', async () => {
    const sheet = (day, pct) => ({ loc: LOC, date: d(day), sales: 60000, fobPct: pct, pLFoodPct: 0.27 });
    const row = actual(await render({ ...ds, qsrFobRows: [], fobRows: [sheet(10, 0.03), sheet(31, 0.05)] }));
    expect(row[2]).toBe('5.00%');
  });
  it('says how current the numbers are on screen and in print', async () => {
    expect((await render()).textContent).toContain('Food, labor and cash through Dec 31');
    expect(formatSupervisorHtml(null, [], { groupLabel: 'A', monthLabel: 'December 2026', through: 'Food through Dec 31' })).toContain('Food through Dec 31');
  });
});

describe('dataThroughLine', () => {
  const s = (name, food, labor, cash) => ({ name, through: { food, labor, cash } });
  it('names the stores that stop earlier', () => {
    const r = dataThroughLine([s('A', '2026-12-31', '2026-12-31', '2026-12-31'), s('B', '2026-12-28', '2026-12-31', null)], 2026, 12);
    expect(r.text).toBe('Food, labor and cash through Dec 31. Behind: B food (Dec 28), B cash (none yet)');
    expect(r.complete).toBe(false);
  });
  it('splits the line when the numbers stop on different days, and is not complete before month end', () => {
    const r = dataThroughLine([s('A', '2026-12-31', '2026-12-30', '2026-12-30')], 2026, 12);
    expect(r.text).toBe('Food through Dec 31. Labor and cash through Dec 30');
    expect(r.complete).toBe(false);
  });
  it('is complete at month end, and blank with nothing loaded', () => {
    expect(dataThroughLine([s('A', '2026-12-31', '2026-12-31', '2026-12-31')], 2026, 12).complete).toBe(true);
    expect(dataThroughLine([s('A', null, null, null)], 2026, 12)).toBe(null);
  });
});
