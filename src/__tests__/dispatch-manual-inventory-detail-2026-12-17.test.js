// @ts-nocheck
// Card req-1797520000001: the retired login pulls' month-end inventory detail (transfers, waste, raw item) as the
// owner's manual exports. ALL fixtures here are synthetic -- built in this file, no owner workbook values.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import * as XLSX from 'xlsx';

const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fake[table];
      let r = null;
      const q = { select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; }, range(f, t) { r = [f, t]; return q; },
        then(res, rej) { const rows = (cfg && cfg.rows) || []; return Promise.resolve({ data: r ? rows.slice(r[0], r[1] + 1) : rows, error: (cfg && cfg.error) || null }).then(res, rej); } };
      return q;
    },
    storage: { from: () => ({}) },
  }),
}));

import { detectOnHandWorkbook } from '../parsers/inventory-parse.js';
import { ensureManualInventoryXLSXReady, parseTransfers, parseWasteDetail, parseRawItemDetail, checkRawItemChain,
  detectTransfersWorkbook, detectRawWasteWorkbook, detectCompletedWasteWorkbook, detectRawItemWorkbook } from '../parsers/manual-inventory-detail-parse.js';
import { mapTransfersManual, mapWastePeriodManual, writeTransfersManual, writeWastePeriodManual, writeRawItemManual } from '../lib/manual-inventory-write.js';
import { manualTransfersToLines, mergeRawItemRows, selectWastePeriods, summarizeWastePeriods, WASTE_PERIOD_CHECK } from '../engine/manual-inventory-detail.js';
import { summarizeTransfers, flagUnmatchedTransfers } from '../engine/eom-parsers.js';
import { analyzeCountCadence } from '../engine/weekly-cadence.js';
import { runDiagnosis, DEFAULT_CHECKS } from '../engine/eom-diagnosis.js';

const wbOf = (aoa, name = 'S') => { const ws = XLSX.utils.aoa_to_sheet(aoa); return { SheetNames: [name], Sheets: { [name]: ws } }; };
beforeEach(async () => { await ensureManualInventoryXLSXReady(); });

// ── synthetic fixtures ─────────────────────────────────────────────────────────────────────
const XFER_FN = '09999_Transfers_Transfer Report_2026-12-01_to_2026-12-17.xlsx';
const xferWb = () => wbOf([
  ['09999_Transfers_Transfer Report_2026-12-01_to_2026-12-17'], ['Class: All | Store Number: All'], [],
  ['Date Entered', 'Date Approved', 'Other Store Number', 'Manager', 'Transfer Type', 'Approval Type', 'Class', 'WRIN', 'Description', 'Case', 'Inner', 'Loose', 'Total', 'Cost'],
  ['12/05/2026 01:30:00', '12/05/2026 09:00:00', '20001', 'Pat Q - e1', 'Out', 'Auto', 'F', '11111-111', 'ITEM ONE', 1, 0, 0, 60, 70.5],
  ['12/05/2026 01:30:00', '12/05/2026 09:00:00', '20001', 'Pat Q - e1', 'Out', 'Auto', 'P', '22222-222', 'ITEM TWO', 0, 2, 0, 200, 10],
  ['12/06/2026 10:00:00', '', '20002', 'Lee R - e2', 'In', 'Manual', 'F', '11111-111', 'ITEM ONE', 0, 0, 5, 5, 4],
  ['Total', '', '', '', '', '', '', '', '', '', '', '', 265, 84.5],
]);
const rawWasteWb = () => wbOf([
  ['09999_Waste_Raw Waste & Promo Detail Report_2026-12-01_to_2026-12-17'], ['Type: Raw Waste & Promo Detail Report'], ['Grand Totals: ...'], [],
  ['WRIN', 'Description', 'Unit Cost', 'Waste Units', 'Waste Cost', 'Promo Units', 'Promo Cost'],
  ['11111-111', 'ITEM ONE', 1.5, 2, 3, 0, 0],
  ['11111-111', 'ITEM ONE', 1.6, 1, 1.6, 0, 0],
  ['22222-222', 'ITEM TWO', 0.25, 4, 1, 1, 0.25],
  ['Grand Totals', '', '', 7, 5.6, 1, 0.25],
]);
const compWasteWb = () => wbOf([
  ['09999_Waste_Completed Waste Detail Report_2026-12-01_to_2026-12-17'], ['Type: Completed Waste Detail Report'], ['Grand Totals: ...'], [],
  ['Menu Item Number', 'Menu Item Name', 'Unit Cost', 'Waste Units', 'Waste Cost'],
  [3, 'Item Three', 0.7, 6, 4.2],
  ['Grand Totals', '', '', 6, 4.2],
]);
// Newest-first, day headers interleaved, empty cells dropped to '' (column-position mapping), counts with blank variance.
const RAW_FN = '09999_Raw Item_2026-12-01_to_2026-12-17.xlsx';
const rawItemWb = () => wbOf([
  ['09999_Raw Item_2026-12-01_to_2026-12-17'], ['Item: 99999-001 Test Widget | Show All: No'], [],
  ['Event Created', 'Event Type', 'Event Count', 'On Hand', 'Variance', '$ Difference', 'Created By'],
  ['Thursday, December 3, 2026'],
  ['12/03/2026 | 04:07:00', 'POS Open', '--', '1,000.00 Each', '', '', 'Automatic  - ABC'],
  ['Wednesday, December 2, 2026'],
  ['12/03/2026 | 04:00:10', 'POS Close - Sales', '-100.0000', '1,000.00 Each', '', '', 'Automatic  - ABC'],
  ['12/02/2026 | 23:30:00', 'Completed Waste - BOS', -10, '1,100.00 Each', '', '', 'Pat Q - e1'],
  ['12/02/2026 | 12:00:00', 'SUBMITTED INVENTORY - MobileApp', '--', '1,110.00 Each', -40, '-$3.60', 'Pat Q - e1'],
  ['12/02/2026 | 12:00:00', 'POS Sales', -50, '1,150.00 Each', '', '', 'System'],
  ['12/02/2026 | 09:00:00', 'Purchase Inv #777', '500.0000', '1,200.00 Each', '', '', 'Lee R - e2'],
  ['12/02/2026 | 04:07:00', 'POS Open', '--', '700.00 Each', '', '', 'Automatic  - ABC'],
]);

describe('detect + parse: Transfer Report', () => {
  it('detects only the transfer layout', () => {
    expect(detectTransfersWorkbook(xferWb())).toBe(true);
    for (const f of [rawWasteWb, compWasteWb, rawItemWb]) expect(detectTransfersWorkbook(f())).toBe(false);
  });
  it('one row per line, loc from filename, report total reconciles, business day uses the 4am cutover', () => {
    const rows = parseTransfers(xferWb(), XFER_FN);
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.loc === '9999')).toBe(true);
    expect(rows.reduce((s, r) => s + r.units, 0)).toBe(rows.reportTotal.units);
    expect(+rows.reduce((s, r) => s + r.cost, 0).toFixed(2)).toBe(rows.reportTotal.cost);
    // 01:30am on Dec 5 belongs to business day Dec 4; calendar stamp is kept as-is.
    expect(rows[0].enteredAt).toBe('2026-12-05T01:30:00');
    expect(rows[0].busnDt).toBe('2026-12-04');
    expect(rows[2].approvedAt).toBeNull();
    expect(rows[0].periodStart).toBe('2026-12-01'); expect(rows[0].periodEnd).toBe('2026-12-17');
  });
  it('numbers a repeated identical line instead of dropping it', () => {
    const wb = xferWb(); const ws = wb.Sheets.S;
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    aoa.splice(5, 0, [...aoa[4]]);
    const rows = parseTransfers(wbOf(aoa), XFER_FN);
    expect(rows.filter(r => r.wrin === '11111-111' && r.dir === 'Out').map(r => r.lineSeq)).toEqual([1, 2]);
  });
});

describe('detect + parse: waste detail (period totals)', () => {
  it('detects raw vs completed and nothing else', () => {
    expect(detectRawWasteWorkbook(rawWasteWb())).toBe(true);
    expect(detectCompletedWasteWorkbook(rawWasteWb())).toBe(false);
    expect(detectCompletedWasteWorkbook(compWasteWb())).toBe(true);
    expect(detectRawWasteWorkbook(compWasteWb())).toBe(false);
    expect(detectRawWasteWorkbook(xferWb())).toBe(false);
  });
  it('keeps different unit costs as separate rows, carries the period (never a fake day) and reconciles to Grand Totals', () => {
    const rows = parseWasteDetail(rawWasteWb(), '09999_Waste_Raw Waste & Promo Detail Report_2026-12-01_to_2026-12-17.xlsx');
    expect(rows).toHaveLength(3);
    expect(rows.filter(r => r.itemKey === '11111-111').map(r => r.unitCost)).toEqual([1.5, 1.6]);
    expect(rows.every(r => r.periodStart === '2026-12-01' && r.periodEnd === '2026-12-17' && !('date' in r) && !('dt' in r))).toBe(true);
    expect(+rows.reduce((s, r) => s + r.wasteCost, 0).toFixed(4)).toBe(rows.reportTotals.wasteCost);
    expect(rows.reduce((s, r) => s + r.promoCost, 0)).toBe(rows.reportTotals.promoCost);
    const c = parseWasteDetail(compWasteWb(), '09999_Waste_Completed Waste Detail Report_2026-12-01_to_2026-12-17.xlsx');
    expect(c[0]).toMatchObject({ kind: 'completed', itemKey: '3', wasteCost: 4.2 });
  });
  it('sums only a literally repeated (item, unit cost) pair', () => {
    const aoa = XLSX.utils.sheet_to_json(rawWasteWb().Sheets.S, { header: 1, defval: '' });
    aoa.splice(6, 0, ['11111-111', 'ITEM ONE', 1.5, 1, 1.5, 0, 0]);
    const rows = parseWasteDetail(wbOf(aoa), '09999_Waste_Raw Waste & Promo Detail Report_2026-12-01_to_2026-12-17.xlsx');
    const hit = rows.find(r => r.itemKey === '11111-111' && r.unitCost === 1.5);
    expect(hit.wasteUnits).toBe(3); expect(hit.wasteCost).toBe(4.5);
  });
});

describe('detect + parse: Raw Item event history', () => {
  it('detects it and nothing else; not mistaken for an On-Hand sheet', () => {
    expect(detectRawItemWorkbook(rawItemWb())).toBe(true);
    expect(detectRawItemWorkbook(xferWb())).toBe(false);
    expect(detectOnHandWorkbook(rawItemWb())).toBe(false);
  });
  it('maps by column position, uses the day header as the business date, ascending, QSRSoft sign convention', () => {
    const rows = parseRawItemDetail(rawItemWb(), RAW_FN);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ loc: '9999', period: '2026-12', wrin: '99999-001', descr: 'Test Widget' });
    const h = rows[0].history;
    expect(h.map(e => e.createdAt)).toEqual([...h.map(e => e.createdAt)].sort());
    // the 04:00:10 Dec 3 POS Close sits under the Dec 2 header -> business day Dec 2
    const close = h.find(e => e.eventType === 'POS Close - Sales');
    expect(close.dt).toBe('2026-12-02'); expect(close.tm).toBe('04:00:10'); expect(close.qtyChange).toBe(-100);
    const cnt = h.find(e => e.isCount);
    expect(cnt).toMatchObject({ source: 'inventory', qtyChange: 1110, variance: -40, difference: -3.6, manager: 'Pat Q - e1', countSource: 'MobileApp' });
    expect(h.find(e => e.source === 'invoice')).toMatchObject({ invoice: '777', qtyChange: 500 });
    expect(h.find(e => e.source === 'pos_open').manager).toBeNull();
  });
  it('the On Hand chain is consistent on a good file and catches a planted break', () => {
    const rows = parseRawItemDetail(rawItemWb(), RAW_FN);
    const ok = checkRawItemChain(rows.events);
    expect(ok.breaks).toEqual([]); expect(ok.checked).toBeGreaterThan(4);
    const bad = rows.events.map(e => ({ ...e })); bad[3].onHand += 5;
    expect(checkRawItemChain(bad).breaks.length).toBeGreaterThan(0);
  });
  it('a count with blank variance is a zero, not a gap', () => {
    const aoa = XLSX.utils.sheet_to_json(rawItemWb().Sheets.S, { header: 1, defval: '' });
    const i = aoa.findIndex(r => r[1] === 'SUBMITTED INVENTORY - MobileApp'); aoa[i][4] = ''; aoa[i][5] = ''; aoa[i][3] = '1,150.00 Each';
    const c = parseRawItemDetail(wbOf(aoa), RAW_FN)[0].history.find(e => e.isCount);
    expect(c.variance).toBe(0); expect(c.difference).toBe(0);
  });
});

describe('server-side filename routing (ingest-report detectReportType)', () => {
  const src = fs.readFileSync(new URL('../../supabase/functions/ingest-report/index.ts', import.meta.url), 'utf8');
  // eval the real function text, not a copy
  const fnText = src.slice(src.indexOf('function detectReportType'), src.indexOf('function contentTypeFromFilename')).replace(/: string/g, '');
  const detect = new Function(`${fnText}; return detectReportType;`)();
  it.each([
    ['03708_Transfers_Transfer_Report_2026-12-01_to_2026-12-17.xlsx', 'transfers-manual'],
    ['03708_Waste_Raw_Waste__Promo_Detail_Report_2026-12-01_to_2026-12-17.xlsx', 'waste-raw-manual'],
    ['03708_Waste_Completed_Waste_Detail_Report_2026-12-01_to_2026-12-17.xlsx', 'waste-completed-manual'],
    ['03708_Raw_Item_2026-12-01_to_2026-12-17.xlsx', 'raw-item-manual'],
  ])('%s -> %s', (fn, t) => { expect(detect(fn)).toBe(t); });
  it('does not steal existing types', () => {
    expect(detect('03708_Variance_Stat_2026-11-01_to_2026-11-28.xlsx')).toBe('variance');
    expect(detect('03708_Ledger_December_2026_2026-12-01_to_2026-12-16.xlsx')).toBe('purchase-ledger');
    expect(detect('03708_Contributors_Current_Month_2026-11-01_to_2026-11-29.xlsx')).toBe('fob-contributors');
    expect(detect('05183_On_Hand_Inventory_2026-11-28.xlsx')).toBe('onhand');
  });
});

describe('mappers write only real DDL columns', () => {
  const ddl = fs.readFileSync(new URL('../../supabase/schema-manual-inventory-detail-2026-12-17.sql', import.meta.url), 'utf8');
  const cols = t => {
    const body = ddl.split(`create table if not exists public.${t} (`)[1].split('\n);')[0];
    return new Set(body.split('\n').map(l => l.trim().match(/^([a-z_]+)\s+(text|int|numeric|date|timestamp|timestamptz|uuid|jsonb)/)).filter(Boolean).map(m => m[1]));
  };
  it('transfers', () => { const c = cols('qsr_transfers_manual'); for (const k of Object.keys(mapTransfersManual(parseTransfers(xferWb(), XFER_FN)[0], 'f'))) expect(c.has(k), k).toBe(true); });
  it('waste', () => { const c = cols('qsr_waste_period_manual'); for (const k of Object.keys(mapWastePeriodManual(parseWasteDetail(rawWasteWb(), '09999_x_2026-12-01_to_2026-12-17.xlsx')[0], 'f'))) expect(c.has(k), k).toBe(true); });
  it('pads loc to 7 chars', () => { expect(mapTransfersManual(parseTransfers(xferWb(), XFER_FN)[0]).loc).toBe('0009999'); });
});

// ── tiny in-memory PostgREST fake for the writers ───────────────────────────────────────────
function fakeClient(seed = {}) {
  const T = { qsr_transfers_manual: [], qsr_waste_period_manual: [], qsr_raw_item_detail_manual: [], qsr_onhand: [], ...seed };
  const pk = { qsr_transfers_manual: ['loc', 'entered_at', 'dir', 'counterparty', 'wrin', 'line_seq'], qsr_waste_period_manual: ['loc', 'wtype', 'period_start', 'period_end', 'item_key', 'unit_cost'], qsr_raw_item_detail_manual: ['loc', 'period', 'wrin'] };
  return {
    T,
    from(t) {
      const f = []; let mode = 'select', lim = null, single = false, range = null;
      const q = {
        select() { return q; }, eq(c, v) { f.push(r => String(r[c]) === String(v)); return q; },
        gte(c, v) { f.push(r => String(r[c]) >= String(v)); return q; }, lte(c, v) { f.push(r => String(r[c]) <= String(v)); return q; },
        order() { return q; }, limit(n) { lim = n; return q; }, maybeSingle() { single = true; return q; },
        range(a, b) { range = [a, b]; return q; },
        upsert(rows, { onConflict }) { const keys = onConflict.split(','); for (const r of rows) { const i = T[t].findIndex(x => keys.every(k => String(x[k]) === String(r[k]))); if (i >= 0) T[t][i] = { ...T[t][i], ...r }; else T[t].push({ ...r }); } return Promise.resolve({ error: null }); },
        delete() { mode = 'delete'; return q; },
        then(res, rej) {
          let rows = T[t].filter(r => f.every(fn => fn(r)));
          if (mode === 'delete') { T[t] = T[t].filter(r => !rows.includes(r)); return Promise.resolve({ error: null }).then(res, rej); }
          if (range) rows = rows.slice(range[0], range[1] + 1);
          if (lim != null) rows = rows.slice(0, lim);
          return Promise.resolve({ data: single ? (rows[0] || null) : rows, error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
}
const xferMapped = (wb = xferWb(), fn = XFER_FN, end) => parseTransfers(wb, fn).map(r => mapTransfersManual(end ? { ...r, periodEnd: end } : r, 'f'));

describe('writers: replace-as-a-set, newest report wins', () => {
  it('re-uploading the same file upserts, never duplicates', async () => {
    const c = fakeClient();
    await writeTransfersManual(c, xferMapped()); const r2 = await writeTransfersManual(c, xferMapped());
    expect(c.T.qsr_transfers_manual).toHaveLength(3); expect(r2.errors).toEqual([]);
  });
  it('a fuller later file replaces the span: a line no longer in the file is pruned', async () => {
    const c = fakeClient();
    await writeTransfersManual(c, xferMapped());
    const aoa = XLSX.utils.sheet_to_json(xferWb().Sheets.S, { header: 1, defval: '' }); aoa.splice(6, 1);
    const r = await writeTransfersManual(c, xferMapped(wbOf(aoa)));
    expect(r.pruned).toBe(1); expect(c.T.qsr_transfers_manual).toHaveLength(2);
  });
  it('an OLDER report (earlier period_end) re-uploaded later never overwrites rows from a newer one', async () => {
    const c = fakeClient();
    await writeTransfersManual(c, xferMapped(undefined, undefined, '2026-12-20'));
    const aoa = XLSX.utils.sheet_to_json(xferWb().Sheets.S, { header: 1, defval: '' }); aoa[4][13] = 999;
    const r = await writeTransfersManual(c, xferMapped(wbOf(aoa), XFER_FN, '2026-12-17'));
    expect(r.skippedStale).toBe(3); expect(c.T.qsr_transfers_manual.every(x => x.line_amt !== 999)).toBe(true);
  });
  it('waste: same span replaces as a set; a wider later span supersedes; a narrower older one is skipped', async () => {
    const c = fakeClient();
    const m = (wb, fn) => parseWasteDetail(wb, fn).map(r => mapWastePeriodManual(r, 'f'));
    const F = d => `09999_Waste_Raw Waste & Promo Detail Report_2026-12-01_to_${d}.xlsx`;
    await writeWastePeriodManual(c, m(rawWasteWb(), F('2026-12-10')));
    expect(c.T.qsr_waste_period_manual).toHaveLength(3);
    const w = await writeWastePeriodManual(c, m(rawWasteWb(), F('2026-12-17')));
    expect(w.pruned).toBe(3); expect(c.T.qsr_waste_period_manual).toHaveLength(3);
    expect(c.T.qsr_waste_period_manual.every(r => r.period_end === '2026-12-17')).toBe(true);
    const s = await writeWastePeriodManual(c, m(rawWasteWb(), F('2026-12-10')));
    expect(s.skippedStale).toBe(3); expect(c.T.qsr_waste_period_manual.every(r => r.period_end === '2026-12-17')).toBe(true);
  });
  it('raw item: a later one-item file merges into the stored history, borrows the class from On-Hand, no duplicate events', async () => {
    const c = fakeClient({ qsr_onhand: [{ loc: '0009999', wrin: '99999-001', period: '2026-12', cls: 'F' }] });
    const rows = parseRawItemDetail(rawItemWb(), RAW_FN);
    await writeRawItemManual(c, rows, 'f');
    const n = c.T.qsr_raw_item_detail_manual[0].history.length;
    await writeRawItemManual(c, rows, 'f');
    expect(c.T.qsr_raw_item_detail_manual).toHaveLength(1);
    expect(c.T.qsr_raw_item_detail_manual[0].history).toHaveLength(n);
    expect(c.T.qsr_raw_item_detail_manual[0].item_class).toBe('F');
    // a narrower later export adds one new event and keeps the rest
    const extra = JSON.parse(JSON.stringify(rows)); extra[0].history = [{ ...rows[0].history[0], dt: '2026-12-09', tm: '10:00:00', createdAt: '2026-12-09T10:00:00', source: 'pos_sales', eventType: 'POS Sales' }];
    await writeRawItemManual(c, extra, 'f');
    expect(c.T.qsr_raw_item_detail_manual[0].history).toHaveLength(n + 1);
  });
});

// ── fallback path through the REAL loaders and the REAL consumers ──────────────────────────────
describe('loader fallback -> actual consumers (frozen auto rows + manual rows, one shape)', () => {
  let L;
  beforeEach(async () => {
    vi.resetModules();
    for (const k of Object.keys(__fake)) delete __fake[k];
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    L = await import('../lib/supabase.js');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('transfers: summarizeTransfers + flagUnmatchedTransfers see Dec rows next to the frozen Nov rows', async () => {
    __fake.qsr_transfers = { rows: [{ loc: '0009999', period: '2026-11', transfer_id: 5, wrin: 'A', dir: 'Out', counterparty: '20001', busn_dt: '2026-11-10', status: 'approved', line_amt: 50, transfer_amt: 50, manager: 'm', descr: 'd', cls: 'F', units: 1 }] };
    __fake.qsr_transfers_manual = { rows: parseTransfers(xferWb(), XFER_FN).map(r => ({ ...mapTransfersManual(r, 'f'), updated_at: 'x' })) };
    const all = await L.loadQsrTransfers({});
    expect(all).toHaveLength(4);
    const dec = all.filter(t => t.period === '2026-12');
    const s = summarizeTransfers(dec);
    expect(s.outTotal).toBeCloseTo(80.5, 6); expect(s.inTotal).toBeCloseTo(4, 6);
    // two transfers in Dec (the two Out lines share one transfer); the unapproved In is flagged "not posted"
    expect(s.transfers).toHaveLength(2);
    expect(s.transfers.find(t => t.dir === 'Out').total).toBeCloseTo(80.5, 6);
    expect(s.flagged.some(t => t.dir === 'In' && t.status !== 'approved')).toBe(true);
    // counterparties are not in the loaded store set, so no false "phantom transfer" is raised
    expect(flagUnmatchedTransfers(all, [...new Set(all.map(t => t.loc))]).size).toBe(0);
    // through runDiagnosis' own 'transfers' check
    const d = runDiagnosis({ store: '9999', storeName: 'T', period: '2026-12', data: { transfers: dec, unmatchedTransfers: new Set() } });
    expect(d.findings.some(f => f.checkId === 'transfers' || /Transfer/.test(f.title))).toBe(true);
  });

  it('raw item: manual events extend the frozen history and drive the real count-cadence engine', async () => {
    const man = parseRawItemDetail(rawItemWb(), RAW_FN)[0];
    __fake.qsr_raw_item_detail = { rows: [{ loc: '0009999', period: '2026-12', wrin: '99999-001', descr: 'Test Widget', item_class: 'F', updated_at: 'a',
      history: [{ dt: '2026-12-01', tm: '09:00:00', source: 'inventory', isCount: true, qtyChange: 800, variance: -5, difference: -1, manager: 'x', sourceId: null }] }] };
    __fake.qsr_raw_item_detail_manual = { rows: [{ loc: '0009999', period: '2026-12', wrin: '99999-001', descr: man.descr, item_class: 'F', history: man.history, updated_at: 'b' }] };
    const rows = await L.loadQsrRawItemDetail({ period: '2026-12' });
    expect(rows).toHaveLength(1);
    expect(rows[0].loc).toBe('9999');
    const counts = rows[0].history.filter(h => h.isCount);
    expect(counts.map(c => c.dt)).toEqual(['2026-12-01', '2026-12-02']);
    const cad = analyzeCountCadence(rows.map(r => ({ ...r, cls: r.itemClass })), { classes: ['food'], fullFrac: 0.5, asOf: new Date('2026-12-04T00:00:00') });
    expect(cad.sessions.map(s => s.day)).toEqual(['2026-12-01', '2026-12-02']);
    expect(cad.sessions.every(s => s.counts.food === 1)).toBe(true);
  });

  it('waste: period totals come back separately (never as events) and feed the diagnosis check with real dollars', async () => {
    __fake.qsr_waste = { rows: [] };
    __fake.qsr_waste_period_manual = { rows: [
      ...parseWasteDetail(rawWasteWb(), '09999_Waste_Raw Waste & Promo Detail Report_2026-12-01_to_2026-12-17.xlsx').map(r => ({ ...mapWastePeriodManual(r, 'f'), updated_at: 'x' })),
      ...parseWasteDetail(compWasteWb(), '09999_Waste_Completed Waste Detail Report_2026-12-01_to_2026-12-17.xlsx').map(r => ({ ...mapWastePeriodManual(r, 'f'), updated_at: 'x' })),
    ] };
    expect(await L.loadQsrWaste({ period: '2026-12' })).toEqual([]);           // event table: still event-level only
    const wp = await L.loadQsrWastePeriods({ period: '2026-12' });
    expect(wp).toHaveLength(4);
    const sum = summarizeWastePeriods(wp)[0];
    expect(sum.raw.cost).toBeCloseTo(5.6, 6); expect(sum.completed.cost).toBeCloseTo(4.2, 6); expect(sum.totalCost).toBeCloseTo(9.8, 6);
    const d = runDiagnosis({ store: '9999', storeName: 'T', period: '2026-12', data: { wastePeriods: wp }, checks: [...DEFAULT_CHECKS, WASTE_PERIOD_CHECK] });
    const f = d.findings.find(x => x.checkId === 'waste-period-totals');
    expect(f).toBeTruthy(); expect(f.dollars).toBe(0); expect(f.title).toMatch(/\$10/);
    // event rules stay quiet: nothing pretends a period total was a day
    expect(d.findings.some(x => /spike|session|concentration|static/i.test(x.title))).toBe(false);
  });

  it('selectWastePeriods never double counts overlapping reports', () => {
    const r = (s, e, c) => ({ loc: '9', wtype: 'raw', periodStart: s, periodEnd: e, itemKey: 'a', wasteCost: c });
    const sel = selectWastePeriods([r('2026-12-01', '2026-12-10', 5), r('2026-12-01', '2026-12-17', 9)]);
    expect(sel.map(x => x.wasteCost)).toEqual([9]);
    const two = selectWastePeriods([r('2026-12-01', '2026-12-10', 5), r('2026-12-11', '2026-12-17', 4)]);
    expect(two.reduce((s, x) => s + x.wasteCost, 0)).toBe(9);
  });
});

describe('wiring', () => {
  it('HANDLERS carry the four types with a custom writer', async () => {
    vi.resetModules(); vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    const m = await import('../../scripts/qsrsoft-email-parse.mjs');
    await (await import('../parsers/manual-inventory-detail-parse.js')).ensureManualInventoryXLSXReady();
    for (const k of ['transfers-manual', 'waste-raw-manual', 'waste-completed-manual', 'raw-item-manual']) { expect(typeof m.HANDLERS[k].write).toBe('function'); }
    // end to end through the HANDLER entry itself: parse -> write into the fake
    const c = fakeClient();
    const h = m.HANDLERS['transfers-manual'];
    const out = await h.write(c, h.parse(xferWb(), XFER_FN).map(h.map), { filename: XFER_FN });
    expect(out.saved).toBe(3); expect(c.T.qsr_transfers_manual[0].loc).toBe('0009999');
    vi.unstubAllEnvs();
  });
  it('Data Manager detectType routes the four exports to their handler keys', async () => {
    const { detectType } = await import('../parsers/index.js');
    if (typeof detectType !== 'function') return;
    for (const [fn, t] of [['03708_Transfers_Transfer_Report_2026-12-01_to_2026-12-17.xlsx', 'transfers-manual'],
      ['03708_Waste_Raw_Waste__Promo_Detail_Report_2026-12-01_to_2026-12-17.xlsx', 'waste-raw-manual'],
      ['03708_Waste_Completed_Waste_Detail_Report_2026-12-01_to_2026-12-17.xlsx', 'waste-completed-manual'],
      ['03708_Raw_Item_2026-12-01_to_2026-12-17.xlsx', 'raw-item-manual']]) expect(detectType(fn, null).type).toBe(t);
  });
});
