// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-17: "make sure 2027 targets are updated in app to reflect new target fields as well".
// Every 2027 yearly field must be shown, editable and (where an actual exists) graded for a 2027 date, with 2026 untouched.
// Synthetic numbers only (the repo is public). Renders the REAL consumers: the Yearly Targets grid and the Targets vs Actual panel.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const saveYearlyTargets = vi.fn(() => Promise.resolve({ saved: 1, errors: [] }));
vi.mock('../lib/supabase.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadDailySales: () => Promise.resolve([]),
  saveYearlyTargets: (...a) => saveYearlyTargets(...a),
  loadCustomMetricTargets: () => Promise.resolve({}),
  saveCustomMetricTarget: () => Promise.resolve({ saved: true }),
  loadQsrActSummary: vi.fn(async () => []),
  loadGlimpse: vi.fn(async () => []),
  loadOpsLaborSummary: vi.fn(async () => []),
  loadOpsServiceStats: vi.fn(async () => []),
}));
vi.mock('../utils/print-html.js', () => ({ printHtml: vi.fn() }));

const { YearlyProjectionsPanel } = await import('../views/yearly-projections.js');
const { TargetsVsActualReportPanel } = await import('../views/targets-vs-actual-report.js');
import { computeTargetsVsActual, YEARLY_TARGET_METRICS } from '../engine/targets-vs-actual.js';
import { mergeTargetsForDate } from '../engine/targets-by-date.js';
import { smartOfficial } from '../engine/smart-target-inputs.js';
import { YEARLY_2027_COLS } from '../lib/supabase.js';
import { YEARLY_FIELD_LABELS } from '../parsers/yearly-targets-2027.js';
import { indexTargetOverrides } from '../engine/target-overrides.js';

const LOC = '3708';
// Made-up 2027 row: every 2027 column carries a distinct, recognisable number.
const ROW27 = {
  tOepe: 150, tPark: 0.15, tKvst: 55, tKvsu: 0.7, tR2p: 100,                       // 3-peak
  tOepePk1: 121, tOepePk2: 142, tOepePk3: 163,
  tR2pPk1: 91, tR2pPk2: 92, tR2pPk3: 93, tKvstPk1: 41, tKvstPk2: 42, tKvstPk3: 43,
  tKvsuPk1: 0.61, tKvsuPk2: 0.62, tKvsuPk3: 0.63, tParkPk1: 0.11, tParkPk2: 0.12, tParkPk3: 0.13,
  tOepeDay: 137, tParkDay: 0.17, tKvstDay: 47, tKvsuDay: 0.74, tR2pDay: 96,        // total day
  tBonusLabor: 0.199, tBonusFOB: 0.031, tBonusOepe: 133,
  tCrewTrainers: 7, tYearSales: 9_000_000, tYearGuests: 1_200_000,
  tTpph: 5.9, tFOBTarget: 0.036, tLabor: 0.21,
};
const ROW26 = { tOepe: 145, tPark: 0.14, tKvst: 50, tR2p: 90, tTpph: 5.5 };

describe('field inventory: every 2027 column has a label and a save column', () => {
  it('YEARLY_2027_COLS and the reader labels cover the same fields', () => {
    for (const [f] of YEARLY_2027_COLS) expect(YEARLY_FIELD_LABELS[f], f).toBeTruthy();
  });
});

describe('Yearly Targets grid shows and edits every 2027 field', () => {
  let container, root;
  beforeEach(() => { saveYearlyTargets.mockClear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-01-12T12:00:00')); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

  const open = async () => {
    const ds = { allYearlyTargets: { 2027: { [LOC]: ROW27 } }, targets: {} };
    await act(async () => { root.render(React.createElement(YearlyProjectionsPanel, { ds, stores: [], settings: {}, onClose: () => {}, embedded: true, canEditTargets: true })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => /Target Categories/.test(b.textContent)).click(); });
  };
  const tab = async (re) => { await act(async () => { [...container.querySelectorAll('button')].find(b => re.test(b.textContent)).click(); }); };

  it('per-peak, total-day, bonus, year-goal tabs and the crew-trainer column all render the 2027 values', async () => {
    await open();
    await tab(/Per-peak speed/);
    for (const v of ['121s', '142s', '163s', '91s', '41s', '61.00%', '63.00%', '11.00%']) expect(container.textContent, v).toContain(v);
    await tab(/Total-day speed/);
    for (const v of ['137s', '96s', '47s', '74.00%', '17.00%']) expect(container.textContent, v).toContain(v);
    await tab(/Bonus/);
    for (const v of ['19.90%', '3.10%', '133s']) expect(container.textContent, v).toContain(v);
    await tab(/Year goals/);
    expect(container.textContent).toContain('9,000,000');
    expect(container.textContent).toContain('1,200,000');
    expect(container.textContent).not.toContain('$1,200,000'); // guests are a count, not dollars
    await tab(/People/);
    expect(container.textContent).toContain('Crew Trainers');
  });

  it('editing a total-day cell saves only that column', async () => {
    await open();
    await tab(/Total-day speed/);
    const cell = [...container.querySelectorAll('td')].find(td => td.textContent === '137s');
    await act(async () => { cell.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = container.querySelector('input[type="number"]');
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { set.call(input, '138'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(saveYearlyTargets).toHaveBeenCalledWith({ [LOC]: { tOepeDay: 138 } }, 2027, 'override');
  });
});

describe('flat merged targets (every legacy screen) follow the total-day column from 2027', () => {
  const ds = { allYearlyTargets: { 2027: { [LOC]: ROW27 }, 2026: { [LOC]: ROW26 } }, allMonthlyTargets: {} };
  it('2027: KVS time, Parked %, R2P, KVS usage and OEPE read total-day; the 3-peak value is kept alongside', () => {
    const m = mergeTargetsForDate(ds, LOC, '2027-01-12', {});
    expect([m.tOepe, m.tKvst, m.tPark, m.tR2p, m.tKvsu]).toEqual([137, 47, 0.17, 96, 0.74]);
    expect([m.tOepe3Peaks, m.tKvst3Peaks, m.tPark3Peaks, m.tR2p3Peaks, m.tKvsu3Peaks]).toEqual([150, 55, 0.15, 100, 0.7]);
  });
  it('2026: unchanged', () => {
    const m = mergeTargetsForDate(ds, LOC, '2026-12-10', {});
    expect([m.tOepe, m.tKvst, m.tPark, m.tR2p]).toEqual([145, 50, 0.14, 90]);
    expect(m.tKvst3Peaks).toBeUndefined();
  });
  it('2027: a blank total-day cell is null, never the 3-peak value or a built-in', () => {
    const d2 = { allYearlyTargets: { 2027: { [LOC]: { ...ROW27, tKvstDay: undefined } } } };
    expect(mergeTargetsForDate(d2, LOC, '2027-01-12', { tKvst: 99 }).tKvst).toBeNull();
  });
  it('2027: an accepted Smart Targets override reaches the flat object; another month does not', () => {
    const ov = indexTargetOverrides([{ field: 'tAvgCheck', scope_type: 'store', scope_id: LOC, year: 2027, month: 1, value: 12.34 }]);
    const withOv = { ...ds, targetOverrides: ov };
    expect(mergeTargetsForDate(withOv, LOC, '2027-01-12', { tAvgCheck: 9.99 }).tAvgCheck).toBe(12.34);
    expect(mergeTargetsForDate(withOv, LOC, '2027-02-12', { tAvgCheck: 9.99 }).tAvgCheck).toBe(9.99);
    expect(mergeTargetsForDate(withOv, LOC, '2026-12-12', { tAvgCheck: 9.99 }).tAvgCheck).toBe(9.99);
  });
});

describe('Smart Targets Official column for the seven gap fields', () => {
  const planned = { first: '2027-01-01', ty: 2027, tm: 1 };
  it('blank until accepted, then the accepted value for that month only', () => {
    const none = { allYearlyTargets: { 2027: { [LOC]: ROW27 } } };
    expect(smartOfficial(none, 'avgcheck', LOC, planned).value).toBeNull();
    const ov = indexTargetOverrides([{ field: 'tPromoPct', scope_type: 'store', scope_id: LOC, year: 2027, month: 1, value: 0.03 }]);
    expect(smartOfficial({ ...none, targetOverrides: ov }, 'promopct', LOC, planned).value).toBe(0.03);
    expect(smartOfficial({ ...none, targetOverrides: ov }, 'promopct', LOC, { first: '2027-02-01' }).value).toBeNull();
  });
});

describe('Targets vs Actual engine: Daily, Yearly and Monthly for 2027 versus 2026', () => {
  const actRows = (year) => {
    const rows = [];
    for (let d = 1; d <= 12; d++) rows.push({ loc: LOC, date: new Date(year, 0, d), sales: 5000, allNetSales: 5000, gc: 400, oepe: 140, r2p: 100, kvst: 50, kvsHealthy: 0.7 });
    return rows;
  };
  const dsFor = (year, extra = {}) => ({ qsrActSummaryRows: actRows(year), storeIds: [LOC], allMonthlyTargets: {}, ...extra });
  const rng = (year) => ({ s: new Date(year, 0, 5), e: new Date(year, 0, 12) });
  const by = (rows) => Object.fromEntries(rows[0].metrics.map(m => [m.key, m]));

  it('Daily 2027: OEPE, KVS time, Parked, R2P and KVS usage graded against the total-day targets; R2P and KVS usage rows exist', () => {
    const ds = dsFor(2027);
    const r = by(computeTargetsVsActual(ds, [LOC], { which: 'daily', range: rng(2027), allYearlyTargets: { 2027: { [LOC]: ROW27 } } }));
    expect(r.oepe.target).toBe(137); expect(r.kvst.target).toBe(47); expect(r.park.target).toBe(0.17);
    expect(r.r2p.target).toBe(96); expect(r.kvsHealthy.target).toBe(0.74);
    expect(r.r2p.actual).toBe(100); expect(r.r2p.status).toBe('watch'); // 100 vs 96: over by a little
    expect(r.kvsHealthy.actual).toBeCloseTo(0.7, 6); expect(r.kvsHealthy.status).toBe('watch');
  });
  it('Daily 2026: no R2P or KVS usage rows, targets are the built-in ones as before', () => {
    const r = by(computeTargetsVsActual(dsFor(2026), [LOC], { which: 'daily', range: rng(2026), allYearlyTargets: { 2027: { [LOC]: ROW27 } } }));
    expect(r.r2p).toBeUndefined(); expect(r.kvsHealthy).toBeUndefined();
    expect(r.oepe.target).not.toBe(137);
  });
  it('Daily 2027: accepted gap override is graded, a different month keeps the built-in', () => {
    const ov = indexTargetOverrides([{ field: 'tDrawer', scope_type: 'store', scope_id: LOC, year: 2027, month: 1, value: 61 }]);
    const r = by(computeTargetsVsActual({ ...dsFor(2027), targetOverrides: ov }, [LOC], { which: 'daily', range: rng(2027), allYearlyTargets: { 2027: { [LOC]: ROW27 } } }));
    expect(r.drawerOpens.target).toBe(61);
  });

  it('Yearly 2027: sales goal, guest goal, total-day speeds and the bonus lines appear; blank cells stay blank', () => {
    const ds = dsFor(2027);
    const all = { 2027: { [LOC]: ROW27, '5183': { tOepe: 150 } } };
    const r = by(computeTargetsVsActual(ds, [LOC, '5183'].slice(0, 1), { which: 'yearly', range: rng(2027), allYearlyTargets: all, allMonthlyTargets: {}, targetYear: 2027 }));
    expect(r.yProdSales.target).toBe(9_000_000); expect(r.yProdSales.targetSource).toBe('yearly-goal');
    expect(r.yGuests.target).toBe(1_200_000); expect(r.yGuests.actual).toBe(4800); expect(r.yGuests.unit).toBe('whole');
    expect(r.yGuests.status).toBe('miss'); // far below an annual goal even with the month pace
    expect(r.yOepe.target).toBe(137); expect(r.yKvst.target).toBe(47); expect(r.yPark.target).toBe(0.17); expect(r.yR2p.target).toBe(96);
    expect(r.yBonusLabor.target).toBe(0.199); expect(r.yBonusFob.target).toBe(0.031);
    const blank = by(computeTargetsVsActual(ds, ['5183'], { which: 'yearly', range: rng(2027), allYearlyTargets: all, allMonthlyTargets: {}, targetYear: 2027 }));
    expect(blank.yOepe.target).toBeNull(); expect(blank.yOepe.status).toBe('none');
  });
  it('Yearly 2026: none of the 2027-only rows, speed targets are the 3-peak yearly ones as before', () => {
    const r = by(computeTargetsVsActual(dsFor(2026), [LOC], { which: 'yearly', range: rng(2026), allYearlyTargets: { 2026: { [LOC]: ROW26 } }, allMonthlyTargets: {}, targetYear: 2026 }));
    expect(r.yGuests).toBeUndefined(); expect(r.yBonusLabor).toBeUndefined(); expect(r.yBonusFob).toBeUndefined();
    expect(r.yOepe.target).toBe(145); expect(r.yKvst.target).toBe(50);
    expect(YEARLY_TARGET_METRICS.length - 3).toBe(Object.keys(r).length);
  });

  it('Monthly 2027: TPPH and FOB read the yearly value (marked temporary) until the month has its own; 2026 keeps the old fill', () => {
    const ds = dsFor(2027);
    const all = { 2027: { [LOC]: ROW27 } };
    const m27 = by(computeTargetsVsActual(ds, [LOC], { which: 'monthly', range: rng(2027), allMonthlyTargets: {}, targetMonthYm: '2027-1', allYearlyTargets: all }));
    expect(m27.tpph.target).toBe(5.9); expect(m27.tpph.targetSource).toBe('yearly-fallback');
    expect(m27.fobTargetPct.target).toBe(0.036);
    const withMonth = by(computeTargetsVsActual(ds, [LOC], { which: 'monthly', range: rng(2027), allMonthlyTargets: { '2027-1': { [LOC]: { tTpph: 6.4 } } }, targetMonthYm: '2027-1', allYearlyTargets: all }));
    expect(withMonth.tpph.target).toBe(6.4); expect(withMonth.tpph.targetSource).toBeNull();
    const m26 = by(computeTargetsVsActual(dsFor(2026), [LOC], { which: 'monthly', range: rng(2026), allMonthlyTargets: {}, targetMonthYm: '2026-1', allYearlyTargets: { 2026: { [LOC]: { tTpph: 5.8 } } } }));
    expect(m26.tpph.target).not.toBe(5.8); expect(m26.tpph.targetSource).toBeNull();
  });
});

describe('Targets vs Actual panel (rendered) for a 2027 range', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); });
  const rows = [];
  for (let d = 1; d <= 12; d++) rows.push({ loc: LOC, date: new Date(2027, 0, d), sales: 5000, allNetSales: 5000, gc: 400, oepe: 140, r2p: 100, kvst: 50, kvsHealthy: 0.7 });

  async function run(start, end, ds) {
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(TargetsVsActualReportPanel, { ds, stores: [{ loc: LOC }], onClose: () => {} })); });
    const select = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'mtd'));
    const setSel = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    await act(async () => { setSel.call(select, 'custom'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    const [si, ei] = [...container.querySelectorAll('input[type="date"]')];
    const setIn = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setIn.call(si, start); si.dispatchEvent(new Event('input', { bubbles: true })); setIn.call(ei, end); ei.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent === 'Apply').click(); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent === 'Run Report').click(); await Promise.resolve(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  }
  const rowText = (label) => [...container.querySelectorAll('tr')].find(tr => tr.textContent.startsWith(label))?.textContent || '';

  it('Daily tab shows the total-day targets and the new R2P and KVS usage rows', async () => {
    await run('2027-01-05', '2027-01-12', { qsrActSummaryRows: rows, storeIds: [LOC], allMonthlyTargets: {}, allYearlyTargets: { 2027: { [LOC]: ROW27 } } });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent.includes('Daily Targets')).click(); });
    expect(rowText('OEPE (sec)')).toContain('137s');
    expect(rowText('R2P (sec)')).toContain('96s');
    expect(rowText('KVS Healthy Usage %')).toContain('74.00%');
  });
  it('Yearly tab shows the sales goal, the guest goal and the bonus lines', async () => {
    await run('2027-01-05', '2027-01-12', { qsrActSummaryRows: rows, storeIds: [LOC], allMonthlyTargets: {}, allYearlyTargets: { 2027: { [LOC]: ROW27 } } });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent.includes('Yearly Targets')).click(); });
    expect(rowText('Sales $')).toContain('$9,000,000');
    expect(rowText('Guest Count')).toContain('1,200,000');
    expect(rowText('Bonus Crew Labor %')).toContain('19.90%');
    expect(rowText('Bonus FOB %')).toContain('3.10%');
    expect(rowText('OEPE (sec)')).toContain('137s');
  });
});
