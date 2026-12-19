// @ts-nocheck
// QSRSoft re-wire follow-up (2026-12-17, owner decision). The Operations Report Controls sheet has "T-Red Before Amt",
// "T-Red After Amt" and "Punched Labor $"; parseCtrlData never read them, so T-Red dollars and crew labor dollars had no
// replacement for the frozen qsr_cash_sheet / qsr_labor_summary. This pins parse -> map -> loader -> metric chain with a
// SYNTHETIC workbook in the real two-row-header shape (no real workbook values anywhere in the repo).
import { describe, it, expect, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { parseCtrlData, ensureParsersXLSXReady } from '../parsers/index.js';
import { metricDaily, metricSeries } from '../engine/metric-source.js';

// The test imports scripts/qsrsoft-email-parse.mjs, which builds a supabase-js client at load.
// Node 20 (CI) has no native WebSocket, so the realtime client throws; stub the client.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}), storage: { from: () => ({}) } }) }));

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake-service-key');
const { mapCtrlRows } = await import('../../scripts/qsrsoft-email-parse.mjs');
await ensureParsersXLSXReady();
const wbFrom = (aoa) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Controls 2026-12-01'); return wb; };

const GROUP = ['Loc', 'Date', 'T-Red Before', '', '', 'T-Red After', '', '', 'Punched Labor $', 'Punched Labor %'];
const SUB   = ['', '', 'T-Red Before Cnt', 'T-Red Before Amt', 'T-Red Before Pct', 'T-Red After Cnt', 'T-Red After Amt', 'T-Red After Pct', '', ''];
//            loc     serial  bCnt bAmt   bPct   aCnt aAmt   aPct   crew$   crew%
const ROW   = ['9001', 46357, 10, 100.5, 0.04, 2, 20.25, 0.01, 2000.75, 0.2];
const OLD_GROUP = ['Loc', 'Date', 'T-Red Before', '', '', 'Punched Labor %'];
const OLD_SUB   = ['', '', 'T-Red Before Cnt', 'T-Red Before Amt', 'T-Red Before Pct', ''];

describe('parseCtrlData: T-Red dollars and crew labor dollars', () => {
  it('reads T-Red Before/After Amt and Punched Labor $ from the two-row header', () => {
    const [r] = parseCtrlData(wbFrom([GROUP, SUB, ROW]));
    expect(r.tRedBAmt).toBe(100.5);
    expect(r.tRedAAmt).toBe(20.25);
    expect(r.crewLaborDollar).toBe(2000.75);
    expect(r.laborPct).toBeCloseTo(0.2, 6);      // the existing % still reads the PERCENT column, not the new $ one
  });
  it('a sheet without those columns yields null (never a fake 0 that could overwrite stored data)', () => {
    const [r] = parseCtrlData(wbFrom([OLD_GROUP, OLD_SUB, ['9001', 46357, 10, 100.5, 0.04, 0.2]]));
    expect(r.tRedAAmt).toBeNull();
    expect(r.crewLaborDollar).toBeNull();
    expect(r.tRedBAmt).toBe(100.5);              // that older sheet DID have Before Amt
  });
});

describe('ops_report handler map (mapCtrlRows) writes the new ctrl_rows columns', () => {
  it('maps to t_red_a_amt / t_red_b_amt / crew_labor_dollars', () => {
    const row = mapCtrlRows(parseCtrlData(wbFrom([GROUP, SUB, ROW]))[0]);
    expect(row.t_red_a_amt).toBe(20.25);
    expect(row.t_red_b_amt).toBe(100.5);
    expect(row.crew_labor_dollars).toBe(2000.75);
  });
  it('omits the keys entirely for a sheet without the columns (an upsert then leaves stored values alone)', () => {
    const row = mapCtrlRows(parseCtrlData(wbFrom([OLD_GROUP, OLD_SUB, ['9001', 46357, 10, 100.5, 0.04, 0.2]]))[0]);
    expect('t_red_a_amt' in row).toBe(false);
    expect('crew_labor_dollars' in row).toBe(false);
  });
});

describe('metric chains read the new ctrlRows fields after the frozen pull', () => {
  const day = new Date(2026, 11, 5);
  const ds = { ctrlRows: [{ loc: '9001', date: day, tRedAAmt: 20.25, tRedBAmt: 100.5, crewLaborDollar: 2000.75 }] };
  it('tRedAAmt / tRedBAmt resolve from ctrlRows (were opsCashRows-only, i.e. null after Nov 17)', () => {
    expect(metricDaily(ds, '9001', day, 'tRedAAmt')).toBe(20.25);
    expect(metricDaily(ds, '9001', day, 'tRedBAmt')).toBe(100.5);
  });
  it('a real zero T-Red $ day is kept (mode any)', () => {
    expect(metricDaily({ ctrlRows: [{ loc: '9001', date: day, tRedAAmt: 0 }] }, '9001', day, 'tRedAAmt')).toBe(0);
  });
  it('laborDollarRaw resolves the exact crew labor $ from ctrlRows; opsLaborRows still wins a day it covers', () => {
    expect(metricSeries(ds, '9001', { s: '2026-12-01', e: '2026-12-31' }, 'laborDollarRaw')['2026-12-05']).toBe(2000.75);
    const both = { ...ds, opsLaborRows: [{ loc: '9001', date: day, laborDollar: 1999 }] };
    expect(metricDaily(both, '9001', day, 'laborDollarRaw')).toBe(1999);
  });
});
