// @ts-nocheck
// Waste ENTRIES manual export (QSRSoft "Waste", Group By: By Time) -> qsr_waste_entries_manual. Synthetic fixtures only.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import * as XLSX from 'xlsx';
const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fake[table]; let r = null;
      const q = { select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; }, range(f, t) { r = [f, t]; return q; },
        then(res, rej) { const rows = (cfg && cfg.rows) || []; return Promise.resolve({ data: r ? rows.slice(r[0], r[1] + 1) : rows, error: null }).then(res, rej); } };
      return q;
    }, storage: { from: () => ({}) },
  }),
}));
import { ensureManualInventoryXLSXReady, parseWasteEntries, checkWasteEntries, detectWasteEntriesWorkbook, detectRawWasteWorkbook, detectCompletedWasteWorkbook, detectTransfersWorkbook, detectRawItemWorkbook } from '../parsers/manual-inventory-detail-parse.js';
import { mapWasteEntriesManual, writeWasteEntriesManual } from '../lib/manual-inventory-write.js';
import { summarizeWasteEntries } from '../engine/manual-inventory-detail.js';

const wbOf = aoa => ({ SheetNames: ['S'], Sheets: { S: XLSX.utils.aoa_to_sheet(aoa) } });
const FN = '09999_Waste_2026-12-01_to_2026-12-03.xlsx';
const wasteWb = () => wbOf([
  ['09999_Waste_2026-12-01_to_2026-12-03'], ['Group By: By Time'], [],
  ['Time', 'Submitted By', 'Type', 'Source', '$ Amount'],
  ['12/03/2026', 'Raw Waste: $5.5 | Completed Waste: $2'],
  ['12/03/2026 10:00', 'Pat Q - e1', 'Raw Waste', 'BOS', '$5.5'],
  ['12/03/2026 09:00', 'Lee R - e2', 'Completed Waste', 'MobileApp', '$2'],
  ['12/02/2026', 'Raw Waste: $1.25 | Raw Promo: $0.75 | Completed Waste: $3'],
  ['12/03/2026 01:30', 'Pat Q - e1', 'Completed Waste', 'BOS', '$3'],        // before 4am: belongs to Dec 2, filed under that header
  ['12/02/2026 15:00', 'Lee R - e2', 'Raw Waste', 'Web', '$1.25'],
  ['12/02/2026 14:00', 'Lee R - e2', 'Raw Promo', 'BOS', '$0.75'],
  ['Total', 'Raw Waste: $6.75 | Raw Promo: $0.75 | Completed Waste: $5'],
]);
beforeEach(async () => { await ensureManualInventoryXLSXReady(); });

describe('parse', () => {
  it('detects only its own layout', () => {
    expect(detectWasteEntriesWorkbook(wasteWb())).toBe(true);
    for (const f of [detectRawWasteWorkbook, detectCompletedWasteWorkbook, detectTransfersWorkbook, detectRawItemWorkbook]) expect(f(wasteWb())).toBe(false);
    expect(detectWasteEntriesWorkbook(wbOf([['x'], ['WRIN', 'Description', 'Unit Cost', 'Waste Units', 'Promo Units']]))).toBe(false);
  });
  it('one row per entry, string exported as-is, 4am business day = the day header, types and amounts', () => {
    const rows = parseWasteEntries(wasteWb(), FN);
    expect(rows).toHaveLength(5);
    const early = rows.find(r => r.enteredAt === '2026-12-03T01:30:00');
    expect(early).toMatchObject({ busnDt: '2026-12-02', wtype: 'completed', submittedBy: 'Pat Q - e1', source: 'BOS', amount: 3, loc: '9999', periodStart: '2026-12-01', periodEnd: '2026-12-03' });
    expect(rows.map(r => r.wtype).sort()).toEqual(['completed', 'completed', 'promo', 'raw', 'raw']);
    expect(rows.busnMismatches).toEqual([]);   // the header agrees with businessDate() on every entry
  });
  it('day-summary and Total rows are not entries, and double as a self-check', () => {
    const rows = parseWasteEntries(wasteWb(), FN);
    expect(checkWasteEntries(rows)).toEqual({ days: 2, breaks: [] });
    const aoa = XLSX.utils.sheet_to_json(wasteWb().Sheets.S, { header: 1, defval: '' }); aoa[5][4] = '$9';
    expect(checkWasteEntries(parseWasteEntries(wbOf(aoa), FN)).breaks.length).toBeGreaterThan(0);
  });
  it('numbers identical same-minute entries instead of dropping one', () => {
    const aoa = XLSX.utils.sheet_to_json(wasteWb().Sheets.S, { header: 1, defval: '' }); aoa.splice(6, 0, [...aoa[5]]);
    expect(parseWasteEntries(wbOf(aoa), FN).filter(r => r.enteredAt === '2026-12-03T10:00:00').map(r => r.lineSeq)).toEqual([1, 2]);
  });
});

function fakeClient() {
  const T = { qsr_waste_entries_manual: [] };
  return { T, from(t) {
    const f = []; let del = false, rg = null;
    const q = { select() { return q; }, eq(c, v) { f.push(r => String(r[c]) === String(v)); return q; }, gte(c, v) { f.push(r => String(r[c]) >= String(v)); return q; }, lte(c, v) { f.push(r => String(r[c]) <= String(v)); return q; },
      range(a, b) { rg = [a, b]; return q; }, delete() { del = true; return q; },
      upsert(rows, { onConflict }) { const ks = onConflict.split(','); for (const r of rows) { const i = T[t].findIndex(x => ks.every(k => String(x[k]) === String(r[k]))); if (i >= 0) T[t][i] = { ...T[t][i], ...r }; else T[t].push({ ...r }); } return Promise.resolve({ error: null }); },
      then(res, rej) { let rows = T[t].filter(r => f.every(fn => fn(r))); if (del) { T[t] = T[t].filter(r => !rows.includes(r)); return Promise.resolve({ error: null }).then(res, rej); } if (rg) rows = rows.slice(rg[0], rg[1] + 1); return Promise.resolve({ data: rows, error: null }).then(res, rej); } };
    return q; } };
}
const mapped = (wb = wasteWb(), fn = FN, end) => parseWasteEntries(wb, fn).map(r => mapWasteEntriesManual(end ? { ...r, periodEnd: end } : r, 'f'));

describe('write: replace window, newest report wins', () => {
  it('mapper writes only real DDL columns and pads loc', () => {
    const ddl = fs.readFileSync(new URL('../../supabase/schema-waste-entries-manual-2026-12-18.sql', import.meta.url), 'utf8');
    const body = ddl.split('create table if not exists public.qsr_waste_entries_manual (')[1].split('\n);')[0];
    const cols = new Set(body.split('\n').map(l => l.trim().match(/^([a-z_]+)\s+(text|int|numeric|date|timestamp|timestamptz|uuid)/)).filter(Boolean).map(m => m[1]));
    const m = mapped()[0]; for (const k of Object.keys(m)) expect(cols.has(k), k).toBe(true);
    expect(m.loc).toBe('0009999');
  });
  it('re-upload upserts; a fuller later file prunes a removed entry; an older narrower file never overwrites a newer one', async () => {
    const c = fakeClient();
    await writeWasteEntriesManual(c, mapped()); await writeWasteEntriesManual(c, mapped());
    expect(c.T.qsr_waste_entries_manual).toHaveLength(5);
    const aoa = XLSX.utils.sheet_to_json(wasteWb().Sheets.S, { header: 1, defval: '' }); aoa.splice(10, 1);
    const r = await writeWasteEntriesManual(c, mapped(wbOf(aoa)));
    expect(r.pruned).toBe(1); expect(c.T.qsr_waste_entries_manual).toHaveLength(4);
    const c2 = fakeClient();
    await writeWasteEntriesManual(c2, mapped(undefined, undefined, '2026-12-20'));
    const aoa2 = XLSX.utils.sheet_to_json(wasteWb().Sheets.S, { header: 1, defval: '' }); aoa2[5][4] = '$99';
    const r2 = await writeWasteEntriesManual(c2, mapped(wbOf(aoa2), FN, '2026-12-03'));
    expect(r2.skippedStale).toBe(5); expect(c2.T.qsr_waste_entries_manual.every(x => x.amount !== 99)).toBe(true);
  });
});

describe('surface: loader + summary', () => {
  it('loadQsrWasteEntries returns one shape and the summary splits raw/completed/promo by day, by person, by source', async () => {
    vi.resetModules(); vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    __fake.qsr_waste_entries_manual = { rows: mapped().map(r => ({ ...r, updated_at: 'x' })) };
    const L = await import('../lib/supabase.js');
    const rows = await L.loadQsrWasteEntries({ period: '2026-12' });
    expect(rows).toHaveLength(5); expect(rows[0].loc).toBe('9999');
    const s = summarizeWasteEntries(rows);
    expect(s.entries).toBe(5); expect(s.total).toBeCloseTo(12.5, 6);
    expect(s.byDay.map(d => d.dt)).toEqual(['2026-12-03', '2026-12-02']);
    expect(s.byDay[1]).toMatchObject({ raw: 1.25, completed: 3, promo: 0.75 });
    expect(s.byPerson[0]).toMatchObject({ who: 'Pat Q - e1', entries: 2, amount: 8.5 });
    expect(s.bySource.find(x => x.source === 'BOS').entries).toBe(3);
    vi.unstubAllEnvs();
  });
});

describe('routing: every known export filename lands on exactly one type', () => {
  const src = fs.readFileSync(new URL('../../supabase/functions/ingest-report/index.ts', import.meta.url), 'utf8');
  const detect = new Function(`${src.slice(src.indexOf('function detectReportType'), src.indexOf('function contentTypeFromFilename')).replace(/: string/g, '')}; return detectReportType;`)();
  const CASES = [
    ['03708_Waste_2026-11-16_to_2026-12-18.xlsx', 'waste-entries-manual'],
    ['3708_Waste_2026-12-01_to_2026-12-18 (1).xlsx', 'waste-entries-manual'],
    ['03708_Waste_Raw_Waste__Promo_Detail_Report_2026-11-16_to_2026-12-18.xlsx', 'waste-raw-manual'],
    ['03708_Waste_Completed_Waste_Detail_Report_2026-12-01_to_2026-12-17.xlsx', 'waste-completed-manual'],
    ['03708_Transfers_Transfer_Report_2026-12-01_to_2026-12-17.xlsx', 'transfers-manual'],
    ['03708_Raw_Item_2026-12-01_to_2026-12-17.xlsx', 'raw-item-manual'],
    ['Reported_Product_Outage_2026-12-01_to_2026-12-16.xlsx', 'product-outage-manual'],
    ['RFM_Price_Comparison_2026-12-16.xlsx', 'rfm-price-manual'],
    ['03708_Inventory_Summary_and_Usage_2026-12-01_to_2026-12-17.xlsx', 'inventory'],
    ['03708_Variance_Stat_2026-11-01_to_2026-11-28.xlsx', 'variance'],
    ['05183_On_Hand_Inventory_2026-11-28.xlsx', 'onhand'],
    ['03708_Contributors_Current_Month_2026-11-01_to_2026-11-29.xlsx', 'fob-contributors'],
    ['03708_Ledger_December_2026_2026-12-01_to_2026-12-16.xlsx', 'purchase-ledger'],
    ['Operations_Report_2026-12-01_to_2026-12-14.xlsx', 'ops_report'],
    ['Daily_Activity_Report_2026-12-12.xlsx', 'dar-manual'],
    ['sales_ledger_daily_2026-06-30.csv', 'sales-ledger'],
    ['daily_glimpse_2026-12-01.xlsx', 'daily-glimpse'],
    ['cash_sheet_extract_daily_2026-12-01.xlsx', 'cash-sheet'],
    ['Register_Audit_2026-12-01.xlsx', 'register-audit'],
    ['Product_Mix_2026-12-01.xlsx', 'pmix-manual'],
    ['Waste_Report_Summary.xlsx', 'unknown'],           // no store-number + date range shape: not claimed
    ['03708_Wastewater_2026-12-01_to_2026-12-02.xlsx', 'unknown'],
  ];
  it.each(CASES)('%s -> %s', (fn, t) => { expect(detect(fn)).toBe(t); });
  it('Data Manager detectType agrees on every waste / export name', async () => {
    const { detectType } = await import('../parsers/index.js');
    for (const [fn, t] of CASES) {
      if (!/\.xlsx$/.test(fn) || !/^(waste-|transfers-|raw-item|product-outage|rfm-)/.test(t)) continue;
      expect(detectType(fn, null).type, fn).toBe(t);
    }
    expect(detectType('03708_Waste_2026-11-16_to_2026-12-18.xlsx', null).type).toBe('waste-entries-manual');
    expect(detectType('03708_Waste_Raw_Waste__Promo_Detail_Report_2026-11-16_to_2026-12-18.xlsx', null).type).toBe('waste-raw-manual');
  });
  it('HANDLERS carries it with a writer', async () => {
    vi.resetModules(); vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    const m = await import('../../scripts/qsrsoft-email-parse.mjs');
    await (await import('../parsers/manual-inventory-detail-parse.js')).ensureManualInventoryXLSXReady();
    const h = m.HANDLERS['waste-entries-manual']; const c = fakeClient();
    const out = await h.write(c, h.parse(wasteWb(), FN).map(h.map), { filename: FN });
    expect(out.saved).toBe(5); expect(c.T.qsr_waste_entries_manual[0].loc).toBe('0009999');
    vi.unstubAllEnvs();
  });
});
