// @ts-nocheck
// Purchase Ledger manual-upload fallback (dispatch 2026-12-15) — feeds fob_rows.ops_supplies,
// the manual fallback _fobManualWindowAvg() (src/engine/fob-reference.js) reads for the FOB
// Reference Table's "Op Supply Target" row, during the same QSRSoft Operator Security Notice
// compliance pause that froze qsr_ebos_daily (the automated eBOS Purchases pull) at
// max(date)=2026-11-17 district-wide (confirmed live via service-role query, 2026-12-15).
//
// REAL fixture: src/__tests__/fixtures/purchase-ledger-03708-2026-11.xlsx is the owner's own
// real "Purchase Ledger" export (store 03708, 2026-11-01_to_2026-11-30), byte-identical to what
// was measured by hand (row 4 "Total Purchases", Ops Supplies column = "$1,882.6180"). This test
// reads that real file's actual content — not a synthetic/transcribed fixture — same precedent
// as dispatch-146-org-structure-import.test.js's "real committed file" block.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import {
  detectPurchaseLedgerWorkbook, parsePurchaseLedger, ensureInventoryXLSXReady,
  detectOnHandWorkbook, detectFobContributorsWorkbook,
} from '../parsers/inventory-parse.js';

await ensureInventoryXLSXReady();

const HERE = dirname(fileURLToPath(import.meta.url));
const REAL_FILE = join(HERE, 'fixtures', 'purchase-ledger-03708-2026-11.xlsx');
const REAL_FILENAME = '03708_Ledger_November_2026_2026-11-01_to_2026-11-30.xlsx';
const realWb = () => XLSX.read(readFileSync(REAL_FILE), { type: 'buffer' });

// Negative-control shape for detect()'s own needle check — a differently-shaped real export
// (On-Hand Inventory), same minimal fixture style as the on-hand/variance/FOB-Contributors tests.
const ONHAND_AOA = [
  ['05183_On Hand Inventory_2026-11-28'],
  [],
  ['WRIN', 'Description', 'Class', 'Recipe', 'Case', 'Pack', 'Loose', 'Total Units', 'Unit Price', 'On Hand Amt', 'Last Counted', 'Last Submitted'],
  ['00001-705', 'BUN/REG BB 3.1', 'Food', 'Yes', 84, 0, 7, 5047, 0.1656, 835.53, '11/28/2026 12:32', '11/28/2026 12:32'],
];
function wbFromAOA(aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return wb;
}

describe('detectPurchaseLedgerWorkbook', () => {
  it('recognizes the real Purchase Ledger export', () => {
    expect(detectPurchaseLedgerWorkbook(realWb())).toBe(true);
  });
  it('does not false-positive on an On-Hand Inventory export, and vice versa', () => {
    expect(detectPurchaseLedgerWorkbook(wbFromAOA(ONHAND_AOA))).toBe(false);
    expect(detectOnHandWorkbook(realWb())).toBe(false);
  });
  it('does not collide with the FOB Contributors detector (different header shape)', () => {
    expect(detectFobContributorsWorkbook(realWb())).toBe(false);
  });
});

describe('parsePurchaseLedger — real file, real measured value', () => {
  it('extracts loc (unpadded, matching fob_rows\' own live convention) and the period\'s LAST day', () => {
    const rows = parsePurchaseLedger(realWb(), REAL_FILENAME);
    expect(rows).toHaveLength(1);
    expect(rows[0].loc).toBe('3708');
    expect(rows[0].date).toBe('2026-11-30');
  });

  it('extracts the "Total Purchases" row\'s Ops Supplies figure exactly — $1,882.6180 measured by hand', () => {
    const r = parsePurchaseLedger(realWb(), REAL_FILENAME)[0];
    expect(r.opsSupplies).toBeCloseTo(1882.618, 4);
  });

  it('the real file\'s Total Transfers row is $0.0000, so netting it leaves the figure unchanged', () => {
    const r = parsePurchaseLedger(realWb(), REAL_FILENAME)[0];
    expect(r.opsSupplies).toBeCloseTo(1882.618, 4);
    expect(r.opsSupplies).not.toBe(0);
  });

  it('refuses (returns []) when the header shape does not match', () => {
    expect(parsePurchaseLedger(wbFromAOA(ONHAND_AOA), REAL_FILENAME)).toEqual([]);
  });

  it('refuses (returns []) when NEITHER the title row NOR the filename carries a loc/date (matches parseFobContributors\' own convention: either can supply it)', () => {
    const aoaNoTitle = [
      ['not a real title row'],
      [],
      ['Vendor / Invoice', 'Invoice', 'Posted', 'Type', 'WRIN', 'Description', 'Totals / WRIN Status', 'Food', 'Paper', 'Ops Supplies', 'Linens', 'Non-Product Kids Meal Premiums', 'Non-Product Other', 'Other Charges or Credits', 'Tax 1', 'Tax 2', 'Tax 3', 'State Tax'],
      ['Total Purchases', '', '', '', '', '', '$110,312.7365', '$90,011.4155', '$12,017.4720', '$1,882.6180', '$0.0000', '$6,692.6330', '$144.3980', '-$435.8000', 15.13, 64.94, 0, 77.99],
    ];
    expect(parsePurchaseLedger(wbFromAOA(aoaNoTitle), 'unrelated.xlsx')).toEqual([]);
  });

  describe('Total Transfers is netted into Ops Supplies with its sign (owner D9, 2026-12-17; synthetic numbers)', () => {
    const mk = (transferCell) => [
      ['03708_Ledger_November 2026_2026-11-01_to_2026-11-30'],
      [],
      ['Vendor / Invoice', 'Invoice', 'Posted', 'Type', 'WRIN', 'Description', 'Totals / WRIN Status', 'Food', 'Paper', 'Ops Supplies', 'Linens', 'Non-Product Kids Meal Premiums', 'Non-Product Other', 'Other Charges or Credits', 'Tax 1', 'Tax 2', 'Tax 3', 'State Tax'],
      ['Total Purchases', '', '', '', '', '', '$1,000.0000', '$500.0000', '$100.0000', '$1,000.0000', '$0.0000', '$0.0000', '$0.0000', '$0.0000', 0, 0, 0, 0],
      ['Total Transfers', '', '', '', '', '', '$0.0000', '$0.0000', '$0.0000', transferCell, '$0.0000', '$0.0000', '$0.0000', '$0.0000', 0, 0, 0, 0],
    ];
    it('a positive transfer adds', () => {
      expect(parsePurchaseLedger(wbFromAOA(mk('$6.2900')), REAL_FILENAME)[0].opsSupplies).toBeCloseTo(1006.29, 4);
    });
    it('a negative transfer subtracts', () => {
      expect(parsePurchaseLedger(wbFromAOA(mk('-$45.1000')), REAL_FILENAME)[0].opsSupplies).toBeCloseTo(954.9, 4);
    });
    it('a zero transfer changes nothing, and no warning is logged any more', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(parsePurchaseLedger(wbFromAOA(mk('$0.0000')), REAL_FILENAME)[0].opsSupplies).toBeCloseTo(1000, 4);
      parsePurchaseLedger(wbFromAOA(mk('$6.2900')), REAL_FILENAME);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
    it('a missing Total Transfers row leaves Total Purchases as is', () => {
      const aoa = mk('$0.0000').slice(0, 4);
      expect(parsePurchaseLedger(wbFromAOA(aoa), REAL_FILENAME)[0].opsSupplies).toBeCloseTo(1000, 4);
    });
  });
});

// WRITE SIDE — qsrsoft-email-parse.mjs's mapper/HANDLERS registration, same precedent as
// dispatch-fob-contributors-manual-upload-2026-11-30.test.js's own WRITE SIDE block (mock
// @supabase/supabase-js so createClient() never runs for real).
let sbFromImpl = () => ({});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args) => sbFromImpl(...args) }),
}));

describe('WRITE SIDE — qsrsoft-email-parse.mjs Purchase Ledger mapper/HANDLERS', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    sbFromImpl = () => ({});
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const parsedRow = { loc: '3708', date: '2026-11-30', opsSupplies: 1882.618 };

  it('mapPurchaseLedgerManual() carries ONLY loc/date/ops_supplies/updated_at — never the other ~24 fob_rows columns', () => {
    const payload = m.mapPurchaseLedgerManual(parsedRow);
    expect(Object.keys(payload).sort()).toEqual(['date', 'loc', 'ops_supplies', 'updated_at'].sort());
  });

  it('mapPurchaseLedgerManual() does NOT pad loc to 7 chars — fob_rows\' own convention is unpadded (measured live, unlike every other manual-upload table in this file)', () => {
    expect(m.mapPurchaseLedgerManual(parsedRow).loc).toBe('3708');
  });

  it('mapPurchaseLedgerManual() passes the date and the real Ops Supplies value through unchanged', () => {
    const payload = m.mapPurchaseLedgerManual(parsedRow);
    expect(payload.date).toBe('2026-11-30');
    expect(payload.ops_supplies).toBeCloseTo(1882.618, 4);
  });

  it('HANDLERS registers purchase-ledger against fob_rows with onConflict loc,date (field-level upsert, never a full-row overwrite)', () => {
    expect(m.HANDLERS['purchase-ledger']).toMatchObject({ table: 'fob_rows', onConflict: 'loc,date' });
  });
});

// ingest-report/index.ts is Deno, outside this repo's Vitest/Node coverage — lightweight
// source-text check, same precedent as dispatch-fob-contributors-manual-upload-2026-11-30's own
// scan of this same file.
describe('ingest-report detectReportType — recognizes Purchase Ledger filenames without shadowing sales-ledger', () => {
  const src = readFileSync(
    join(HERE, '../../supabase/functions/ingest-report/index.ts'),
    'utf8'
  );
  it("maps a bare 'ledger' filename to report_type 'purchase-ledger'", () => {
    expect(src).toMatch(/fn\.includes\('ledger'\)\)\s*return\s*'purchase-ledger';/);
  });
  it("the 'sales ledger' check still appears BEFORE the new 'ledger' check (so it keeps winning for sales-ledger filenames)", () => {
    const salesIdx = src.indexOf("fn.includes('sales ledger')");
    const purchaseIdx = src.indexOf("fn.includes('ledger'))");
    expect(salesIdx).toBeGreaterThan(-1);
    expect(purchaseIdx).toBeGreaterThan(salesIdx);
  });
});
