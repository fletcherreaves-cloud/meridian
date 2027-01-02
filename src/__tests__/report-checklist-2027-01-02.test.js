// @vitest-environment happy-dom
// "Reports In": which month-end reports have arrived, which to download again and why, and that only the owner's own view has the tab.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let answer;
vi.mock('../lib/supabase.js', async orig => {
  const real = await orig();
  const out = {};
  for (const [k, v] of Object.entries(real)) out[k] = typeof v === 'function' ? async () => [] : v;
  out.supabase = null;
  out.loadMonthEndReportFiles = async () => { if (answer instanceof Error) throw answer; return answer; };
  return out;
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.useFakeTimers({ now: new Date('2027-01-02T16:00:00Z'), toFake: ['Date'] });

const { buildReportChecklist, checklistText, dayRuns, monthInfo, readFileName, STORE_REPORTS } = await import('../engine/report-checklist.js');
const { EOMReportChecklist } = await import('../views/eom-report-checklist.js');

const NAMES = { onhand: l => `${l}_On Hand Inventory_2027-01-01.xlsx`, variance: l => `${l}_Variance Stat_2026-12-01_to_2026-12-31 (2).xlsx`, 'fob-contributors': l => `${l}_Contributors_Month-End_2026-12-01_to_2026-12-31.xlsx`,
  inventory: l => `${l}_Inventory Summary and Usage_2026-12-01_to_2026-12-31.xlsx`, 'waste-entries-manual': l => `${l}_Waste_2026-12-01_to_2026-12-31.xlsx`, 'transfers-manual': l => `${l}_Transfers_Transfer Report_2026-12-01_to_2026-12-31.xlsx`,
  'purchase-ledger': l => `${l}_Ledger_December 2026_2026-12-01_to_2026-12-31.xlsx` };
const OPS = { report_type: 'ops_report', filename: 'Operations Report 2026-12-01 to 2026-12-31.xlsx', uploaded_at: '2027-01-01T17:06:00Z' };
const AFTER = '2027-01-01T14:30:00Z';   // 8:30 AM Central on January 1
const full = (loc, at = AFTER) => Object.entries(NAMES).map(([report_type, n]) => ({ report_type, filename: n(loc), uploaded_at: at }));
const run = (files, more = {}) => buildReportChecklist({ files: [OPS, ...files], locs: ['33222'], period: '2026-12', now: '2027-01-02T16:00:00Z', ...more });
const cell = (c, t) => c.stores[0].cells[t].state;

describe('the month', () => {
  it('closes at 4 AM Central on the 1st, in winter and in summer', () => {
    expect(new Date(monthInfo('2026-12').closeMs).toISOString()).toBe('2027-01-01T10:00:00.000Z');
    expect(new Date(monthInfo('2026-06').closeMs).toISOString()).toBe('2026-07-01T09:00:00.000Z');
    expect(monthInfo('2027-02')).toMatchObject({ start: '2027-02-01', end: '2027-02-28', days: 28 });
  });
  it('reads the store and dates from the file name, with or without a leading zero', () => {
    expect(readFileName('03708_On Hand Inventory_2026-12-31 (5).xlsx')).toEqual({ loc: '3708', from: '2026-12-31', to: '2026-12-31' });
    expect(readFileName('33222_Variance Stat_2026-12-01_to_2026-12-31.xlsx')).toEqual({ loc: '33222', from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('what to download', () => {
  it('everything arrived after the close: nothing to do', () => {
    const c = run(full('33222'));
    expect(c.todo).toEqual([]);
    expect(c.opsMissing).toEqual([]);
    expect(checklistText(c, 'December 2026')).toContain('Everything is in');
  });
  it('a report that never came is missing', () => {
    const c = run(full('33222').filter(f => f.report_type !== 'variance'));
    expect(cell(c, 'variance')).toBe('missing');
    expect(c.todo.map(t => t.label)).toEqual(['Variance Stat']);
  });
  it('downloaded the evening before the month closed: get it again', () => {
    const files = full('33222').map(f => (f.report_type === 'purchase-ledger' ? { ...f, uploaded_at: '2027-01-01T02:37:00Z' } : f));
    expect(cell(run(files), 'purchase-ledger')).toBe('early');
  });
  it('covers only part of the month: get it again, whenever it was downloaded', () => {
    const files = full('33222').map(f => (f.report_type === 'variance' ? { ...f, filename: '33222_Variance Stat_2026-12-01_to_2026-12-30.xlsx' } : f));
    expect(cell(run(files), 'variance')).toBe('early');
  });
  it('the newest copy is the one that counts, and last month or another store never fills in', () => {
    expect(cell(run([...full('33222', '2026-12-31T20:00:00Z'), ...full('33222')]), 'variance')).toBe('in');
    expect(cell(run([...full('3708'), { report_type: 'variance', filename: '33222_Variance Stat_2026-11-01_to_2026-11-30.xlsx', uploaded_at: AFTER }]), 'variance')).toBe('missing');
  });
  it('a recount makes only the reports built from counts out of date', () => {
    const recount = { report_type: 'onhand', filename: '33222_On Hand Inventory_2027-01-01 (1).xlsx', uploaded_at: '2027-01-01T18:00:00Z' };
    const c = run([...full('33222'), recount], { counted: [{ loc: '0033222', first_seen: '2027-01-01T18:20:00Z' }] });
    expect(STORE_REPORTS.filter(r => c.stores[0].cells[r.type].state === 'recount').map(r => r.type)).toEqual(['variance', 'fob-contributors', 'inventory']);
    expect(c.files).toBe(3);
    // A second On Hand with no new counts changes nothing.
    expect(run([...full('33222'), recount]).todo).toEqual([]);
  });
  it('On Hand downloaded a few minutes after Variance Stat in the same sitting is not a recount', () => {
    const c = run([...full('33222'), { report_type: 'onhand', filename: '33222_On Hand Inventory_2027-01-01 (1).xlsx', uploaded_at: '2027-01-01T14:45:00Z' }], { counted: [{ loc: '0033222', first_seen: '2027-01-01T15:00:00Z' }] });
    expect(c.todo).toEqual([]);
  });
  it('before the month closes nothing is asked for', () => {
    const c = run(full('33222', '2026-12-30T15:00:00Z'), { now: '2026-12-30T16:00:00Z' });
    expect(c.closed).toBe(false);
    expect(c.todo).toEqual([]);
    expect(cell(c, 'variance')).toBe('sofar');
    expect(cell(buildReportChecklist({ locs: ['33222'], period: '2027-01', now: '2027-01-02T16:00:00Z' }), 'variance')).toBe('none');
  });
  it('the Operations Report: each closed day needs a file that arrived after that day ended', () => {
    const day = (d, at) => ({ report_type: 'ops_report', filename: `Operations Report 2027-01-0${d}.xlsx`, uploaded_at: at });
    const c = buildReportChecklist({ files: [day(1, '2027-01-02T14:36:00Z'), day(2, '2027-01-02T23:00:00Z'), day(4, '2027-01-05T14:00:00Z')], locs: [], period: '2027-01', now: '2027-01-05T16:00:00Z' });
    expect(c.opsMissing).toEqual(['2027-01-02', '2027-01-03']);
    expect(dayRuns(['2026-12-03', '2026-12-04', '2026-12-09'])).toBe('Dec 3 to Dec 4, Dec 9');
  });
});

describe('on screen', () => {
  let box;
  const mount = async el => { box = document.createElement('div'); document.body.appendChild(box); const root = createRoot(box); await act(async () => { root.render(el); await new Promise(r => setTimeout(r, 40)); }); };
  afterEach(() => { box?.remove(); });

  it('names the report and the store to download, and says why', async () => {
    answer = { files: [OPS, ...full('33222').map(f => (f.report_type === 'purchase-ledger' ? { ...f, uploaded_at: '2027-01-01T02:37:00Z' } : f))], counted: [] };
    await mount(React.createElement(EOMReportChecklist, { locs: ['33222'], period: '2026-12' }));
    expect(box.textContent).toContain('Still to download for December 2026');
    expect(box.textContent).toContain('Purchase Ledger: Elgin');
    expect(box.textContent).toMatch(/Too early, Dec 31, 8:37\sPM/);
  });
  it('a failed read says so, and never calls every report missing', async () => {
    answer = new Error('timeout');
    await mount(React.createElement(EOMReportChecklist, { locs: ['33222'], period: '2026-12' }));
    expect(box.textContent).toContain('did not load');
    expect(box.textContent).not.toContain('Missing');
  });
  it('no stores is never "every report is in"', async () => {
    answer = { files: [], counted: [] };
    await mount(React.createElement(EOMReportChecklist, { locs: [], period: '2026-12' }));
    expect(box.textContent).toContain('No open stores');
  });
  it('only the owner view has the tab', async () => {
    answer = { files: [], counted: [] };
    const { EOMDashboardPanel } = await import('../views/eom-dashboard.js');
    const tab = () => [...box.querySelectorAll('button')].find(b => b.textContent === 'Reports In');
    const props = { stores: [{ loc: '33222' }], ds: {}, settings: {}, onClose: () => {}, initialMode: 'swing', userRole: 'owner' };
    await mount(React.createElement(EOMDashboardPanel, props));
    expect(box.textContent).toContain('Count Swings');
    expect(tab()).toBeUndefined();
    box.remove();
    await mount(React.createElement(EOMDashboardPanel, { ...props, ownerPreview: true }));
    await act(async () => { tab().click(); await new Promise(r => setTimeout(r, 40)); });
    expect(box.textContent).toContain('Operations Report, all stores');
    box.remove();
    // Before any store data has loaded it still lists every open store: an empty list must not read as "every report is in".
    await mount(React.createElement(EOMDashboardPanel, { ...props, stores: [], ownerPreview: true }));
    await act(async () => { tab().click(); await new Promise(r => setTimeout(r, 40)); });
    expect(box.querySelectorAll('tbody tr').length).toBe(27);
    expect(box.textContent).not.toContain('report is in');
  });
});
