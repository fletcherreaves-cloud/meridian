// @vitest-environment happy-dom
// @ts-nocheck
// The review of 2027-01-01: typed numbers that never saved, the month's store list, overtime source, missing deposits, labels and blanks.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
vi.mock('../lib/supabase.js', () => ({ loadEbosMonthlyByStore: async () => ({}) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMSupervisorPanel, locsForMonth, readTyped, noDepositLine, dataThroughLine, formatSupervisorHtml } = await import('../views/eom-supervisor.js');
const { activeStoreLocs, setLiveStoreOpenDates, supervisorGroups } = await import('../constants.js');

const LOC = '3708', d = (m, day) => new Date(2026, m - 1, day);
// Behaves like the real client: a query is awaitable but has NO .catch, which is what broke every save.
function fakeDb(saved = {}, fail = false) {
  const db = { saved, writes: 0, fail, from: () => {
    let key; const q = { select: () => q, eq: (_, k) => { key = k; return q; }, maybeSingle: () => q,
      upsert: (row) => ({ then: (ok) => { if (db.fail) return ok({ error: { message: 'no', code: db.fail } }); db.saved[row.key] = row.data; db.writes++; return ok({ error: null }); } }),
      then: (ok) => ok({ data: db.saved[key] ? { data: db.saved[key] } : null, error: null }) };
    return q; } };
  return db;
}
const ctrl = (over = {}) => Array.from({ length: 30 }, (_, i) => ({ loc: LOC, date: d(11, i + 1), otHrs: 2, otDollar: 20, laborPct: 0.5, crewLaborDollar: 2000, cashOSAmt: -1, depositAmt: 900, ...(over[i + 1] || {}) }));
const sales = Array.from({ length: 30 }, (_, i) => ({ loc: LOC, date: d(11, i + 1), productSales: 10000, allNetSales: 10100, stwGc: 900 }));
const targets = { '2026-11': { [LOC]: { tProdSales: 300000, tLabor: 0.21, _year: 2026, _month: 11 } } };
let el, root;
beforeEach(() => { localStorage.clear(); el = document.createElement('div'); document.body.append(el); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); });
const tick = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
async function show({ ds = {}, db = fakeDb(), settings = {}, period = '2026-11', locs = [LOC] } = {}) {
  await act(async () => { root.render(React.createElement(EOMSupervisorPanel, { ds: { allMonthlyTargets: targets, fobRows: [], ...ds }, settings, supabase: db, period, scopedLocs: locs })); });
  await tick(); return db;
}
const openStore = () => act(async () => { [...el.querySelectorAll('.eom-block')].find(b => b.textContent.includes('Rest. #')).firstChild.click(); });
const input = (title) => [...el.querySelectorAll('input')].find(i => i.placeholder === title);
const setVal = (i, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); };
async function type(i, text) { await act(async () => i.focus()); if (text != null) await act(async () => setVal(i, text)); await act(async () => i.blur()); await tick(); }

describe('typed numbers', () => {
  it('reaches the cloud, keeps a negative in parentheses negative, and keeps other stores already saved', async () => {
    const db = await show({ db: fakeDb({ eom_manual_2026_11: { 5183: { actCash: 7 } } }), ds: { ctrlRows: ctrl() } });
    await openStore(); await type(input('$ cash'), '(250)');
    expect(db.saved.eom_manual_2026_11).toEqual({ 5183: { actCash: 7 }, [LOC]: { actCash: -250 } });
    expect(input('$ cash').value).toBe('-250.00');
    expect(el.textContent).toContain('1 number typed in by hand');
  });
  it('clicking into a cell and out again saves nothing', async () => {
    const db = await show({ ds: { ctrlRows: ctrl() } }); await openStore();
    for (const c of ['hrs', '$ cash', 'OT $', '$ actual']) await type(input(c));
    expect(db.writes).toBe(0); expect(localStorage.getItem('meridian_eom_manual_2026_11')).toBeNull();
  });
  it('clearing a typed cell goes back to the report number, and words are ignored', async () => {
    const db = await show({ db: fakeDb({ eom_manual_2026_11: { [LOC]: { otHours: 5 } } }), ds: { ctrlRows: ctrl() } }); await openStore();
    expect(input('hrs').value).toBe('5.00');
    await type(input('hrs'), 'n/a'); expect(input('hrs').value).toBe('5.00'); expect(db.writes).toBe(0);
    await type(input('hrs'), ''); expect(input('hrs').value).toBe('60.00'); expect(db.writes).toBe(1);
  });
  it('says so when the cloud save fails', async () => {
    await show({ db: fakeDb({}, 'offline'), ds: { ctrlRows: ctrl() } }); await openStore(); await type(input('hrs'), '9');
    expect(el.textContent).toContain('saved on this device only');
  });
  it('keeps the warning until every number that failed is saved', async () => {
    const db = await show({ db: fakeDb({}, 'offline'), ds: { ctrlRows: ctrl() } }); await openStore(); await type(input('hrs'), '9');
    db.fail = false; await type(input('$ cash'), '5'); expect(el.textContent).toContain('saved on this device only');
    await type(input('hrs'), '8'); expect(el.textContent).not.toContain('saved on this device only');
  });
  it('a person who may not save is told that, not to check their connection', async () => {
    await show({ db: fakeDb({}, '42501'), ds: { ctrlRows: ctrl() } }); await openStore(); await type(input('hrs'), '9');
    expect(el.textContent).toContain('Your sign-in cannot save numbers here'); expect(el.textContent).not.toContain('connection');
  });
  it('reads money the way people type it', () => {
    expect(['250', '$1,250.50', '-250', '(250)', '($1,250.50)', '-$40', ''].map(readTyped)).toEqual([250, 1250.5, -250, -250, -1250.5, -40, null]);
    expect(readTyped('abc')).toBeUndefined();
  });
});

describe('numbers', () => {
  it('labor is the report dollars over product sales; overtime is the report over the retired pull stub', async () => {
    await show({ ds: { ctrlRows: ctrl(), opsSalesRows: sales, opsLaborRows: [{ loc: LOC, date: d(11, 17), otHrs: 0.01, otDollar: 0.1 }] } });
    expect(el.textContent).toContain('20.00%'); await openStore();
    expect(input('hrs').value).toBe('60.00'); expect(input('OT $').value).toBe('600.00');
  });
  it('counts labor on days with no sales, and sales on days with no labor', async () => {
    const closing = sales.map((r, i) => (i >= 20 ? { ...r, productSales: 0 } : r)); // 30 days of labor, 20 of sales: 60,000 / 200,000
    await show({ ds: { ctrlRows: ctrl(), opsSalesRows: closing } }); expect(el.textContent).toContain('30.00%');
    const opening = ctrl({ 1: { crewLaborDollar: 0, laborPct: 0 }, 2: { crewLaborDollar: 0, laborPct: 0 } }); // 56,000 / 300,000
    await show({ ds: { ctrlRows: opening, opsSalesRows: sales } }); expect(el.textContent).toContain('18.67%');
  });
  it('a missing number is a dash, never $0.00', async () => {
    await show(); const roll = el.querySelector('.eom-block').textContent;
    expect(roll).not.toContain('$0.00'); expect(roll).toContain('Total of Shaded Boxes:—');
  });
  it('names a day with no deposit and keeps it in the total', async () => {
    await show({ ds: { ctrlRows: ctrl({ 30: { cashOSAmt: -900, depositAmt: 0 } }) } });
    const roll = el.querySelector('.eom-block').textContent;
    expect(roll).toContain('($929.00)'); expect(roll).toContain('Cash includes ($900.00) from Nov 30, where no bank deposit is entered.');
    expect(noDepositLine([])).toBeNull();
  });
  it('does not flag a report that has no deposit column', async () => {
    await show({ ds: { ctrlRows: ctrl().map(r => ({ ...r, depositAmt: 0, cashOSAmt: -50 })) } });
    expect(el.textContent).not.toContain('no bank deposit');
  });
  it('prints the same deposit note', () => {
    const s = { name: 'A', locStr: '1', noDeposit: [{ day: '2026-11-30', amt: -900 }] };
    expect(formatSupervisorHtml(s, [s], { groupLabel: 'g', monthLabel: 'm' }).match(/no bank deposit is entered/g)).toHaveLength(2);
  });
});

describe('stores and names', () => {
  const open = activeStoreLocs().map(String), patches = [{ name: 'K', locs: ['5183', '18213', '29760', '33222', '44689'] }];
  it('a closed store is in for the month it closed and out after; a new store is out before it opened', () => {
    setLiveStoreOpenDates({ 44689: '2026-11-16' });
    expect(locsForMonth(open, patches, 2026, 11)).toContain('18213');
    expect(locsForMonth(open, patches, 2026, 12)).not.toContain('18213');
    expect(locsForMonth(open, patches, 2026, 11)).toContain('44689');
    expect(locsForMonth(open, patches, 2026, 10)).not.toContain('44689');
  });
  it('comes along with its own patch only', () => {
    expect(locsForMonth(['5183', '29760', '33222', '44689'], patches, 2026, 11)).toContain('18213');
    expect(locsForMonth(['5183'], patches, 2026, 11)).toEqual(['5183']);
    expect(locsForMonth(['3708', '24471'], patches, 2026, 11)).toEqual(['3708', '24471']);
  });
  it('a store that closed is not called behind', () => {
    const t = { food: '2026-11-30', labor: '2026-11-30', cash: '2026-11-30' }, c = { food: '2026-11-10', labor: '2026-11-10', cash: '2026-11-10' };
    expect(dataThroughLine([{ name: 'A', through: t }, { name: 'B', through: c, closedOn: '2026-11-10' }], 2026, 11)).toEqual({ text: 'Food, labor and cash through Nov 30', complete: true });
  });
  it('two spellings of one supervisor are one choice, and the targets label names the month on screen', async () => {
    const name = Object.keys(supervisorGroups()).find(n => n.includes('\u00fc')), other = name.replace('\u00fc', 'u');
    await show({ ds: { ctrlRows: ctrl(), monthlyTargetsMeta: { year: 2027, month: 1 } }, settings: { supervisorGroups: { [name]: [LOC], [other]: [LOC] } } });
    expect([...el.querySelectorAll('option')].map(o => o.textContent)).toEqual(['\u2014 All \u2014', name]);
    expect(el.textContent).toContain('Targets: November 2026'); expect(el.textContent).not.toContain('Jan 2027');
  });
});
