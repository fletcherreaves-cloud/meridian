// @ts-nocheck
// The manual "Inventory Summary and Usage.xlsx" export had no writer once the QSRSoft login pull was
// retired: saveQsrInventorySummary had zero callers, qsr_inventory_summary froze at 2026-11-16, and
// the 'inventory' pending_reports rows (2026-07-04, 2026-11-28) sat unprocessed. These tests run the
// REAL parser -> shared mapper -> email-parse HANDLER / in-app saver on a SYNTHETIC workbook shaped
// like the real export (title row "<loc>_Inventory Summary and Usage_<start>_to_<end>", "Display as
// Cases" metadata row, Cost as a "$x.xx" string) -- no owner values.
import { describe, it, expect, vi } from 'vitest';
// The email-parse script builds a Supabase client at import. On Node 20 (CI's verify (20)) supabase-js's realtime
// client throws without a native WebSocket, so stub the client the same way the sibling email-parse tests do
// (dispatch-eom-dense-cron-gate / dispatch-dar-pmix-manual-upload). These tests never touch the network.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}), storage: { from: () => ({}) } }) }));
import * as XLSX from 'xlsx';
import { parseInventoryData, parseInvUOM, ensureInventoryXLSXReady } from '../parsers/inventory-parse.js';
import { inventorySummaryDbRow, inventorySummaryDbRows, filterNotNewerWindow, inventorySummaryAsOf } from '../lib/inventory-summary-map.js';

await ensureInventoryXLSXReady();

const HDR = ['WRIN', 'Description', 'Class', 'UOM / Case', 'Cost', 'Starting Inventory', 'Purchases', 'Transfers In/Out', 'All Waste And Promo', 'Ending Inventory', 'Actual Usage', 'Usage /Day', 'Usage /$1000', 'Days Of Supply'];
function wb(aoa, sheet = '05183_Inventory Summary and Usa') {
  const w = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(aoa), sheet);
  return w;
}
const CASES = [
  ['05183_Inventory Summary and Usage_2026-11-01_to_2026-11-28'],
  ['Class: All | Display as Cases: Yes'],
  [],
  HDR,
  ['00001-705', 'BUN TEST', 'Food', 'Each / 60', '$12.00', 10, 4, 0, 0, 6, 8, 0.5, 3, 12],
  ['00002-111', 'BLANK DAYS', 'Paper', 'Box / 10', '$1,200.50', 2, 0, 0, 0, 2, 0, '', '', ''],
];

describe('parser: real export shape', () => {
  const rows = parseInventoryData(wb(CASES), '05183_Inventory Summary and Usage_2026-11-01_to_2026-11-28.xlsx');
  it('reads loc from the underscore filename and the window + Display as Cases from the sheet', () => {
    expect(rows).toHaveLength(2);
    expect(rows[0].loc).toBe('5183');
    expect(rows[0].winStart).toBe('2026-11-01');
    expect(rows[0].winEnd).toBe('2026-11-28');
    expect(rows[0].displayAsCases).toBe(true);
  });
  it('reads loc and window from the title cell when the file was renamed', () => {
    const r = parseInventoryData(wb(CASES), 'renamed.xlsx');
    expect(r[0].loc).toBe('5183');
    expect(r[0].winEnd).toBe('2026-11-28');
  });
  it('parses "$12.00" and "$1,200.50" cost strings (used to become 0) and parses Purchases', () => {
    expect(rows[0].cost).toBe(12);
    expect(rows[1].cost).toBe(1200.5);
    expect(rows[0].purchases).toBe(4);
  });
  it('keeps the legacy "3708 - ..." filename working', () => {
    const r = parseInventoryData(wb([HDR, ['00001-705', 'X', 'Food', 'Each / 60', 1, 1, 1, 0, 0, 1, 1, 1, 1, 1]]), '3708 - Inventory Summary and Usage.xlsx');
    expect(r[0].loc).toBe('3708');
  });
});

describe('case size parsing', () => {
  it('reads thousands commas and fractional case sizes (used to read 23 and 2)', () => {
    expect(parseInvUOM('Each / 23,400').caseSize).toBe(23400);
    expect(parseInvUOM('Gallon / 2.5').caseSize).toBe(2.5);
    expect(parseInvUOM('Each / 60')).toEqual({ caseSize: 60, unitType: 'Each' });
    expect(parseInvUOM('Each').caseSize).toBe(1);
  });
});

describe('mapper: matches the retired pull\'s natural-unit shape', () => {
  const parsed = parseInventoryData(wb(CASES), '05183_Inventory Summary and Usage_2026-11-01_to_2026-11-28.xlsx');
  const [a, b] = parsed.map(r => inventorySummaryDbRow(r));
  it('pads loc to 7, takes period + rng from the workbook window, tags manual', () => {
    expect(a.loc).toBe('0005183');
    expect(a.period).toBe('2026-11');
    expect(a.rng).toBe('2026-11-01..2026-11-28');
    expect(a.source).toBe('manual');
    expect(a._periodSource).toBe('workbook');
  });
  it('scales cases to natural units (qty x case_sz, cost / case_sz), like the old pull wrote them', () => {
    expect(a.case_sz).toBe(60);
    expect(a.uom).toBe('Each');
    expect(a.start_inv).toBe(600);
    expect(a.purchases).toBe(240);
    expect(a.end_inv).toBe(360);
    expect(a.actual_usage).toBe(480);
    expect(a.usage_per_day).toBe(30);
    expect(a.cost).toBeCloseTo(0.2, 10);
    expect(a.days_supply).toBe(12);
  });
  it('saves blank usage/day and days-supply as NULL, not 0', () => {
    expect(b.usage_per_day).toBeNull();
    expect(b.days_supply).toBeNull();
    expect(b.actual_usage).toBe(0);
  });
  it('does not scale when the workbook says Display as Cases: false', () => {
    const aoa = CASES.map(r => r.slice()); aoa[1] = ['Class: All | Display as Cases: false'];
    const r = inventorySummaryDbRow(parseInventoryData(wb(aoa), 'x_Inventory Summary and Usage_2026-11-01_to_2026-11-28.xlsx')[0]);
    expect(r.start_inv).toBe(10);
    expect(r.cost).toBe(12);
  });
  it('skips (never saves) a row with no loc, and falls back to the upload date when no window exists', () => {
    const noLoc = parseInventoryData(wb([HDR, ['00001-705', 'X', 'Food', 'Each / 60', 1, 1, 1, 0, 0, 1, 1, 1, 1, 1]]), 'Inventory Summary and Usage.xlsx');
    expect(noLoc[0].loc).toBeNull();
    const res = inventorySummaryDbRows(noLoc, { fallbackDate: '2026-12-01T10:00:00Z' });
    expect(res.rows).toHaveLength(0);
    expect(res.skippedNoLoc).toBe(1);
    const withLoc = parseInventoryData(wb([HDR, ['00001-705', 'X', 'Food', 'Each / 60', 1, 1, 1, 0, 0, 1, 1, 1, 1, 1]]), '3708 - Inventory Summary and Usage.xlsx');
    const ok = inventorySummaryDbRows(withLoc, { fallbackDate: '2026-12-01T10:00:00Z' });
    expect(ok.rows[0].period).toBe('2026-12');
    expect(ok.periodSources).toEqual(['upload-date']);
  });
});

describe('newer-window guard', () => {
  const client = (existing) => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ range: async () => ({ data: existing, error: null }) }) }) }) }) });
  const row = (rng) => ({ loc: '0005183', period: '2026-11', wrin: '00001-705', rng });
  it('drops an older window, keeps a newer one over the retired pull\'s mid-month rows', async () => {
    const have = [{ wrin: '00001-705', rng: '2026-11-01..2026-11-15' }];
    expect(await filterNotNewerWindow(client(have), [row('2026-11-01..2026-11-10')])).toHaveLength(0);
    expect(await filterNotNewerWindow(client(have), [row('2026-11-01..2026-11-28')])).toHaveLength(1);
  });
});

describe('email-parse HANDLER wiring', () => {
  it('has an inventory handler whose map is the shared mapper, run end to end on the workbook', async () => {
    process.env.VITE_SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
    const { HANDLERS } = await import('../../scripts/qsrsoft-email-parse.mjs');
    const h = HANDLERS.inventory;
    expect(h.table).toBe('qsr_inventory_summary');
    expect(h.onConflict).toBe('loc,period,wrin');
    const pr = { filename: '05183_Inventory Summary and Usage_2026-11-01_to_2026-11-28.xlsx', uploaded_at: '2026-11-28T19:36:20Z' };
    const rows = h.parse(wb(CASES), pr.filename, pr).map(h.map);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ loc: '0005183', period: '2026-11', wrin: '00001-705', start_inv: 600, source: 'manual' });
  });
});

describe('as-of label', () => {
  it('reports the newest period and write date from either row shape', () => {
    expect(inventorySummaryAsOf([{ period: '2026-10', updatedAt: '2026-11-01T00:00:00Z' }, { period: '2026-11', updated_at: '2026-11-16T05:00:00Z' }]))
      .toEqual({ period: '2026-11', updated: '2026-11-16' });
    expect(inventorySummaryAsOf([])).toEqual({ period: null, updated: null });
  });
});
