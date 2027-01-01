// @vitest-environment happy-dom
// The no-login store Share link: when opened it rebuilds the report from live rows. Those came from pulls that stopped in November 2026,
// so a December link showed no waste, no transfers and a blank FOB percent. Rendered through the real page, not only the builder.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'node:fs';
import { periodRange, wasteEntryRows, transferRows, reportFobRows, reportSalesRows } from '../../supabase/functions/eom-share/live-rows.js';
import { dropEmployeeIds } from '../engine/manual-inventory-detail.js';

const LOC = '3708', PAD = '0003708', P = '2026-12';
const days = Array.from({ length: 29 }, (_, i) => `${P}-${String(i + 1).padStart(2, '0')}`);

const wasteDb = days.slice(0, 18).map((d, i) => ({
  loc: PAD, entered_at: `${d}T21:00:00`, busn_dt: d, wtype: 'raw', submitted_by: i % 6 ? 'Pat Q - ab123456' : 'Sam R - c1234567', source: 'eBOS',
  amount: d === '2026-12-10' ? 400 : 12, period_start: '2026-12-01', period_end: '2026-12-18' }));
const xfer = (loc, counterparty, dir, over = {}) => ({ loc, period: P, entered_at: '2026-12-09T10:00:00', approved_at: '2026-12-09T11:00:00', busn_dt: '2026-12-09',
  dir, counterparty, wrin: '00005-086', line_amt: 150, units: 1, manager: 'Pat Q - ab123456', cls: 'Food', descr: 'Beef', ...over });
const live = (over = {}) => {
  const t = transferRows(LOC, [xfer(PAD, '5183', 'Out'), xfer('0005183', '6178', 'In')]);
  return {
    fob: [{ loc: PAD, date: '2026-12-14', prodSalesAmt: null, compWasteAmt: 100, rawWasteAmt: 500, condimentsAmt: 1500, empMgrMealsAmt: 300, statVarianceAmt: 900, unexplainedAmt: 0, totalBaseFood: 20000 }],
    onHand: [], variance: [], rawItems: [], waste: [], transfers: [], exception: null,
    wasteEntries: wasteEntryRows(wasteDb), transfersUploaded: t.lines, unmatchedTransfers: t.unmatched, rawItemsUploaded: [],
    reportFob: [], opsSales: reportSalesRows(days.map(date => ({ loc: LOC, date, product_sales: 10000 }))), selfServeTower: false, ...over };
};
let answer;
vi.mock('../lib/supabase.js', () => ({
  fetchSharedEom: async () => ({ loc: LOC, storeName: 'Test Store', title: 'EOM FOB 2026-12', period: P, fob: {}, recapMd: '# As sent', fullMd: '# As sent', expiresAt: null, acknowledgedAt: null }),
  refreshSharedEom: async () => answer,
  acknowledgeSharedEom: async () => ({}),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EomShareView } = await import('../views/eom-share-view.js');
await import('../engine/eom-share-live.js');   // warm the on-demand chunk

async function open(over, monthlyOverride = { tFOBTarget: 0.0395 }) {
  answer = { loc: LOC, period: P, storeName: 'Test Store', live: live(over), syncedAsOf: '2026-12-29', monthlyOverride };
  const el = document.createElement('div'); document.body.appendChild(el);
  await act(async () => { createRoot(el).render(React.createElement(EomShareView, { token: 'x' })); });
  // The builder is loaded on demand; state set inside act() only paints when act() ends, so step it.
  for (let i = 0; i < 200 && !/Live ·/.test(el.textContent); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(el.textContent).toMatch(/Live ·/);
  return el;
}
const fullText = async (el) => {
  const b = [...el.querySelectorAll('button')].find(x => /Full report/.test(x.textContent));
  await act(async () => { b.click(); });
  return el.textContent;
};
afterEach(() => { document.body.innerHTML = ''; });

describe('store Share link reads the uploaded month-end files', () => {
  it('shows a FOB percent from the Operations Report sales when the FOB row carries none', async () => {
    const t = (await open()).textContent;
    expect(t).toContain('2.36%');            // 3,300 of legs / 140,000 of sales through Dec 14
    expect(t).toContain('$140,000');
    expect(t).toContain('vs 3.95% target');  // this month's target reaches the report text, not only the strip
  });
  it('uses the newer Operations Report snapshot when there is one', async () => {
    const row = { loc: LOC, date: '2026-12-30', as_of_date: '2026-12-29', sales: 290000, fob_pct: 0.03, comp_waste: 0.001, raw_waste: 0.004, condiment: 0.012, emp_meal: 0.003, stat_var: 0.01, unexplained: 0, fob_dollar: 8700 };
    expect((await open({ reportFob: reportFobRows([row]) })).textContent).toContain('3.00%');
  });
  it('brings the uploaded waste and transfers into the report, with no employee id', async () => {
    const t = await fullText(await open());
    expect(t).not.toContain('Pat Q');       // the report names items and days, never people
    expect(t).toMatch(/Waste concentration: one person/);
    expect(t).toMatch(/Transfers to check.*Transfer Out/);
    expect(t).toMatch(/UNMATCHED/);          // the sister store logged a transfer, but not this one
    expect(t).not.toMatch(/ab123456|c1234567/);
  });
  it('leaves a posted, matched transfer out of the text however large it is', async () => {
    const t = transferRows(LOC, [xfer(PAD, '5183', 'Out'), xfer('0005183', LOC, 'In')]);
    expect(await fullText(await open({ transfersUploaded: t.lines, unmatchedTransfers: t.unmatched }))).not.toContain('Transfers to check');
  });
  it('still works against the older server answer that has none of the new fields', async () => {
    const t = (await open({ wasteEntries: undefined, transfersUploaded: undefined, unmatchedTransfers: undefined, rawItemsUploaded: undefined, reportFob: undefined, opsSales: undefined })).textContent;
    expect(t).toContain('EOM FOB 2026-12');
  });
});

describe('eom-share server rows', () => {
  it('returns only this store\'s transfer lines', () => {
    const t = transferRows(LOC, [xfer(PAD, '5183', 'Out'), xfer('0005183', LOC, 'In')]);
    expect(t.lines.map(l => l.loc)).toEqual([LOC]);
    expect(t.unmatched).toEqual([]);
  });
  it('ends a period on a day that exists', () => {
    expect(periodRange('2026-11')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(periodRange('2028-02').end).toBe('2028-02-29');
  });
  it('drops an employee id but never an item number', () => {
    expect(dropEmployeeIds('Waste concentration: Pat Q - ab123456 ($40)')).toBe('Waste concentration: Pat Q ($40)');
    expect(dropEmployeeIds('Beef - 00005-086')).toBe('Beef - 00005-086');
  });
  it('the function sends every field the page reads', () => {
    const src = fs.readFileSync('supabase/functions/eom-share/index.ts', 'utf8');
    for (const k of ['wasteEntries', 'transfersUploaded:', 'unmatchedTransfers:', 'rawItemsUploaded:', 'reportFob', 'opsSales:', 'selfServeTower:', 'totalBaseFood:', 'updatedAt: r.updated_at']) expect(src).toContain(k);
    expect(src).not.toMatch(/\$\{period\}-31`/);
  });
});
