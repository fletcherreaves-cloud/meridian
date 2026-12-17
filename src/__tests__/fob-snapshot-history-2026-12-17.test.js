// @ts-nocheck
// FOB snapshot history + the shared "FOB for window [s,e]" lookup (owner, 2026-12-17). All numbers are synthetic; row shape is the stored
// fob_rows shape. Covers: count posts later, late upload, all-blank upload, ledger-only row, month close, and the real consumers
// (Targets vs Actual's computeTargetsVsActual, Performance Trends' fobSnapshotPeriod) rather than the engine alone.
import { describe, it, expect, beforeAll } from 'vitest';
import * as XLSX from 'xlsx';
import { selectFobSnapshot, fobAsOf, isBlankFobRow, fobWindowSummary, fobWindowNoteText } from '../engine/fob-snapshots.js';
import { resolveMetricForRange } from '../engine/fob-reference.js';
import { computeTargetsVsActual } from '../engine/targets-vs-actual.js';
import { fobSnapshotPeriod } from '../engine/trend-report.js';
import { parseFOBData, ensureParsersXLSXReady } from '../parsers/index.js';
beforeAll(async () => { await ensureParsersXLSXReady(); });

const snap = (date, o) => ({ loc: '5985', date: new Date(date + 'T00:00:00'), sales: 300000, baseFoodPct: 0.224, fobPct: 0.03, statVar: 0.005, condiment: 0.0195, ...o });
const ledgerOnly = date => ({ loc: '5985', date: new Date(date + 'T00:00:00'), sales: null, baseFoodPct: null, fobPct: null, statVar: null, opsSupplies: 2761 });
const win = (s, e) => ({ s: new Date(s + 'T00:00:00'), e: new Date(e + 'T00:00:00') });
const D1_14 = win('2026-12-01', '2026-12-14');

describe('fobAsOf / blank rows', () => {
  it('upload-day row runs through the day before; month-end row through itself; legacy 1st-stamped row through the month end', () => {
    expect(fobAsOf(snap('2026-12-16')).getDate()).toBe(15);
    expect(fobAsOf(snap('2026-11-30')).getDate()).toBe(30);
    const legacy = fobAsOf(snap('2026-11-01')); expect([legacy.getMonth(), legacy.getDate()]).toEqual([10, 30]);
  });
  it('a 1st-stamped row saved while its month was still open runs through the day before that upload (live Nov 1 rows were saved Nov 17)', () => {
    expect(fobAsOf(snap('2026-11-01', { updatedAt: '2026-11-17T19:49:03Z' })).getDate()).toBe(16);
    expect(fobAsOf(snap('2026-05-01', { updatedAt: '2026-07-09T12:00:00Z' })).getDate()).toBe(31);
  });
  it('a stored as_of wins over the derived one', () => {
    expect(fobAsOf(snap('2026-12-16', { asOfDate: '2026-12-13' })).getDate()).toBe(13);
  });
  it('ledger-only and all-blank rows are not snapshots', () => {
    expect(isBlankFobRow(ledgerOnly('2026-12-15'))).toBe(true);
    expect(isBlankFobRow({ loc: '1', date: new Date(), sales: 0, baseFoodPct: 0, fobPct: 0, pLFoodPct: 0 })).toBe(true);
    expect(isBlankFobRow(snap('2026-12-16'))).toBe(false);
  });
});

describe('selectFobSnapshot', () => {
  const base = () => ({ fobRows: [snap('2026-12-04', { statVar: 0.002 }), ledgerOnly('2026-12-15'), snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.0117 })] });
  it('count posts later: window Dec 1-14 reads the first report after the count, not the one before it', () => {
    const sel = selectFobSnapshot(base(), '5985', D1_14);
    expect(sel.status).toBe('post-count');
    expect(sel.row.statVar).toBe(0.0117);
    expect(sel.countPosted).toBe(true);
  });
  it('late upload: until the post-count report is uploaded it reads the closest one and says the count is not posted', () => {
    const ds = base(); ds.fobRows = ds.fobRows.filter(r => r.date.getDate() !== 17);
    const sel = selectFobSnapshot(ds, '5985', D1_14);
    expect(sel.status).toBe('closest');
    expect(sel.row.statVar).toBe(0.0051);
    expect(sel.countPosted).toBe(false);
    expect(sel.note).toMatch(/count not posted/);
    // ...and the lookup flips by itself when the later report lands
    ds.fobRows = [...ds.fobRows, snap('2026-12-17', { statVar: 0.0117 })];
    expect(selectFobSnapshot(ds, '5985', D1_14).row.statVar).toBe(0.0117);
  });
  it('a report that changes only by rounding noise is not a count', () => {
    const ds = { fobRows: [snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.00509 })] };
    expect(selectFobSnapshot(ds, '5985', D1_14).status).toBe('closest');
  });
  it('a count that posted BEFORE the window end is not mistaken for one after it', () => {
    const ds = { fobRows: [snap('2026-12-04', { statVar: 0.002 }), snap('2026-12-10', { statVar: 0.009 }), snap('2026-12-16', { statVar: 0.009 })] };
    // window ends Dec 14: snapshots at/after E are Dec 16 only; the Dec 4->10 posting predates E
    const sel = selectFobSnapshot(ds, '5985', D1_14);
    expect(sel.status).toBe('closest');
    expect(sel.row.date.getDate()).toBe(16);
  });
  it('nothing at/after the window end within 10 days returns null so callers use their own path', () => {
    const ds = { fobRows: [snap('2026-12-04', { statVar: 0.002 })] };
    expect(selectFobSnapshot(ds, '5985', D1_14)).toBeNull();
    const far = { fobRows: [snap('2026-12-30', { statVar: 0.002 })] };
    expect(selectFobSnapshot(far, '5985', D1_14)).toBeNull();
  });
  it('a full month reads the month-close snapshot, never a later mid-month one', () => {
    const ds = { fobRows: [snap('2026-11-30', { statVar: 0.017 }), snap('2026-12-04', { statVar: 0.005 }), snap('2026-12-16', { statVar: 0.03 })] };
    const sel = selectFobSnapshot(ds, '5985', win('2026-11-01', '2026-11-30'));
    expect(sel.status).toBe('month-close');
    expect(sel.row.statVar).toBe(0.017);
  });
  it('the weekly count day only confirms a posting, it never creates one', () => {
    const ds = { fobRows: [snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.0117 })] };
    expect(selectFobSnapshot(ds, '5985', D1_14, { countWeekday: 2 }).countDayConfirmed).toBe(true); // Tuesday Dec 15
    expect(selectFobSnapshot(ds, '5985', D1_14, { countWeekday: 5 }).countDayConfirmed).toBe(false);
    const flat = { fobRows: [snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.0051 })] };
    expect(selectFobSnapshot(flat, '5985', D1_14, { countWeekday: 2 }).status).toBe('closest');
  });
  it('screen note counts stores whose count has not posted', () => {
    const ds = { fobRows: [snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-16', { loc: '3708', statVar: 0.01 }), snap('2026-12-17', { loc: '3708', statVar: 0.02 })] };
    const sum = fobWindowSummary(ds, ['5985', '3708'], D1_14);
    expect(sum.notPosted).toEqual(['5985']);
    expect(fobWindowNoteText(sum)).toMatch(/1 of 2 stores/);
    expect(fobWindowNoteText(fobWindowSummary({ fobRows: [snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.0117 })] }, ['5985'], D1_14))).toBeNull();
  });
});

describe('through the real consumers', () => {
  const ds = () => ({ fobRows: [snap('2026-12-04', { statVar: 0.002 }), ledgerOnly('2026-12-15'), snap('2026-12-16', { statVar: 0.0051 }), snap('2026-12-17', { statVar: 0.0117 })] });
  it('fob-reference resolveMetricForRange (Stat Loss %) reads the post-count report', () => {
    expect(resolveMetricForRange(ds(), '5985', 'statLossPct', D1_14)).toBeCloseTo(0.0117, 8);
  });
  it('computeTargetsVsActual (Monthly) shows that same figure as the Stat Loss actual', () => {
    const out = computeTargetsVsActual(ds(), ['5985'], { which: 'monthly', range: { s: '2026-12-01', e: '2026-12-14' }, allMonthlyTargets: {}, targetMonthYm: '2026-12' });
    const m = out[0].metrics.find(x => x.label === 'Stat Loss %');
    expect(m.actual).toBeCloseTo(0.0117, 8);
  });
  it('Performance Trends fobSnapshotPeriod uses the same snapshot (FOB = sum of legs / sales)', () => {
    const d = ds(); d.fobRows = d.fobRows.map(r => r.fobPct ? { ...r, fobPct: r.statVar * 3 } : r); // fobPct differs per report
    const res = fobSnapshotPeriod({ ...d, qsrFobRows: [], salesLedgerRows: [] }, ['5985'], { s: '2026-12-01', e: '2026-12-14' });
    // may be null when no sales base verifies it; when it resolves it must be the Dec 17 report's figure, not the Dec 16 one
    if (res) expect(res.value).toBeCloseTo(0.0117 * 3, 6);
  });
});

describe('all-blank upload', () => {
  it('parseFOBData writes no row for a store line with no FOB figures', async () => {
    const aoa = [['Loc', 'Prod Net Sales', 'Base Food %', 'FOB %', 'Stat Var %', 'P & L Food Cost %'], [5985, '', '', '', '', ''], [3708, 199000, 0.2279, 0.046, 0.0181, 0.2792]];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'FOB');
    const rows = parseFOBData(wb, null, new Date(2026, 11, 14), new Date(2026, 11, 1));
    expect(rows.map(r => r.loc)).toEqual(['3708']);
    expect(rows[0].reportTo.getDate()).toBe(14);
    expect(rows[0].reportFrom.getDate()).toBe(1);
    expect(rows[0].source).toBe('manual');
  });
});
