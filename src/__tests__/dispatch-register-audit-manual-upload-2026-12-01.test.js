// @ts-nocheck
// Monitored-folder expansion (2026-12-01, memory/plan-manual-pull-schedule-2026-11-16.md):
// `audit_rows` (fed by qsrsoft-register-audit-pull.mjs, cron paused for QSRSoft compliance) was
// measured stale at 2026-11-16 (15 days behind, live query against production) at the time this
// was scoped. Register Audit is the cleanest of the three candidates checked that day (DAR-manual
// and Product Mix both need a different shape -- see the sibling memory file for why) because
// `parseRegisterAudit` (src/parsers/index.js, pre-existing, built for the client-side manual-
// upload UI) already produces a field-for-field match against `audit_rows`' own live schema --
// verified directly via `information_schema.columns`, not assumed.
//
// Unlike the FOB Contributors test (which used a REAL owner-supplied export), this fixture is
// SYNTHETIC -- built from parseRegisterAudit's own documented grouped-row shape (an employee
// summary row with no date, followed by that employee's per-day detail rows, carried forward
// until the next employee row) and its own column-header aliases, not a real file. If a real
// export's header wording differs from what's tested here, that's the first thing to re-check
// against an actual sample before trusting this path.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import { parseRegisterAudit, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromAOA(aoa, sheetName = 'Register Audit') {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return wb;
}

const HEADER = [
  'Emp Name', 'Loc', 'Business Date', 'Drawer Sales', 'Average Check', 'Drawer Opens', 'Drawer GC',
  'Emp Meal Disc $', 'Emp Meal Disc Ch', 'Manual Refund/Overring $', 'Refund Cnt', 'Refund Cash $',
  'Refund Cashless $', 'Mgr Meal $', 'Mgr Meal #', 'Over/Short $', 'Over/Short %',
  'POS Overrings $', 'POS Overrings', 'Promo Amt', 'Promo #', 'Promo Pct',
  'T-Red Before Cnt', 'T-Red Before Pct', 'T-Red Before Avg', 'T-Red Before $',
  'T-Red After Cnt', 'T-Red After Pct', 'T-Red After Avg', 'T-Red After $',
];

const AUDIT_AOA = [
  HEADER,
  // Grand-total row -- skipped by name, not by position.
  ['Total', '', '', 50000, 8.5, 400, 5800, 50, 2, 10, 3, 15, 5, 20, 1, -12.5, '-0.02%', 8, 2, 100, 4, '0.8%', 2, '0.4%', 3.1, 6.2, 1, '0.2%', 2.4, 2.4],
  // Employee summary row: name + loc, no date.
  ['Aaden W', '29760', '', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  // Detail rows for Aaden W -- carry the employee name forward.
  ['', '29760', '2026-11-05', 820.15, 7.9, 12, 104, 1.5, 1, 0, 0, 0, 0, 1, 1, 0.5, '0.06%', 0, 0, 2.25, 1, '0.27%', 1, '0.96%', 1.1, 1.1, 0, '0%', 0, 0],
  ['', '29760', '2026-11-06', 915.4, 8.1, 13, 113, 0, 0, 0, 1, 2.5, 0, 0, 0, -0.75, '-0.08%', 0, 0, 0, 0, '0%', 0, '0%', 0, 0, 1, '0.88%', 2.4, 2.4],
];
const FILENAME = '29760_Register Audit_2026-11-01_to_2026-11-30.xlsx';

describe('parseRegisterAudit — manual Register Audit export', () => {
  it('carries the employee name forward from the summary row onto each detail row', () => {
    const rows = parseRegisterAudit(wbFromAOA(AUDIT_AOA));
    expect(rows).toHaveLength(2);
    expect(rows.every(r => r.emp === 'Aaden W')).toBe(true);
  });

  it('skips the grand-total row without mis-attributing its numbers to a real employee', () => {
    const rows = parseRegisterAudit(wbFromAOA(AUDIT_AOA));
    expect(rows.some(r => r.drawerSales === 50000)).toBe(false);
  });

  it('maps loc, date, and the core cash/T-Red fields onto the parser\'s own camelCase names', () => {
    const r = parseRegisterAudit(wbFromAOA(AUDIT_AOA))[0];
    expect(r.loc).toBe('29760');
    expect(r.date.getFullYear()).toBe(2026);
    expect(r.date.getMonth()).toBe(10); // November (0-indexed)
    expect(r.date.getDate()).toBe(5);
    expect(r.drawerSales).toBe(820.15);
    expect(r.cashOSDollar).toBe(0.5);
    expect(r.tRedBCnt).toBe(1);
    expect(r.tRedADollar).toBe(0);
  });
});

// WRITE SIDE — qsrsoft-email-parse.mjs's mapper/HANDLERS registration, same precedent as
// dispatch-fob-contributors-manual-upload-2026-11-30.test.js.
let sbFromImpl = () => ({});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args) => sbFromImpl(...args) }),
}));

const REAL_AUDIT_ROWS_COLUMNS = new Set([
  'loc', 'date', 'emp', 'drawer_sales', 'avg_check', 'drawer_opens', 'drawer_gc',
  'emp_meal_disc', 'emp_meal_ch', 'manual_ref_amt', 'refund_cnt', 'refund_cash', 'refund_cashless',
  'mgr_meal_amt', 'mgr_meal_cnt', 'cash_os_dollar', 'cash_os_pct', 'pos_over_amt', 'pos_over_cnt',
  'promo_amt', 'promo_cnt', 'promo_pct', 't_red_b_cnt', 't_red_b_pct', 't_red_b_avg', 't_red_b_dollar',
  't_red_a_cnt', 't_red_a_pct', 't_red_a_avg', 't_red_a_dollar', 'updated_at',
  'tenant_id', 'emp_token', 'manual_ref_cnt', 'emp_id', 'register_type',
]);

describe('WRITE SIDE — qsrsoft-email-parse.mjs Register Audit mapper/HANDLERS', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    sbFromImpl = () => ({});
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const parsedRow = {
    emp: 'Aaden W', loc: '29760', date: new Date('2026-11-05T12:00:00'),
    drawerSales: 820.15, avgCheck: 7.9, drawerOpens: 12, drawerGC: 104,
    empMealDisc: 1.5, empMealCh: 1, manualRefAmt: 0,
    refundCnt: 0, refundCash: 0, refundCashless: 0,
    mgrMealAmt: 1, mgrMealCnt: 1, cashOSDollar: 0.5, cashOSPct: -0.0006,
    posOverAmt: 0, posOverCnt: 0, promoAmt: 2.25, promoCnt: 1, promoPct: 0.0027,
    tRedBCnt: 1, tRedBPct: 0.0096, tRedBAvg: 1.1, tRedBDollar: 1.1,
    tRedACnt: 0, tRedAPct: 0, tRedAAvg: 0, tRedADollar: 0,
  };

  it('mapRegisterAuditManual() builds a payload keyed only by real audit_rows columns', () => {
    const payload = m.mapRegisterAuditManual(parsedRow);
    for (const key of Object.keys(payload)) {
      expect(REAL_AUDIT_ROWS_COLUMNS.has(key)).toBe(true);
    }
  });

  it('mapRegisterAuditManual() re-pads loc to 7 chars and converts the date to YYYY-MM-DD', () => {
    const payload = m.mapRegisterAuditManual(parsedRow);
    expect(payload.loc).toBe('0029760');
    expect(payload.date).toBe('2026-11-05');
  });

  it('mapRegisterAuditManual() defaults register_type to \'cashier\' (the manual export has no type column) and leaves emp_id/emp_token/manual_ref_cnt null rather than fabricated', () => {
    const payload = m.mapRegisterAuditManual(parsedRow);
    expect(payload.register_type).toBe('cashier');
    expect(payload.emp_id).toBeNull();
    expect(payload.emp_token).toBeNull();
    expect(payload.manual_ref_cnt).toBeNull();
  });

  it('mapRegisterAuditManual() carries the T-Red and cash-variance fields through unchanged', () => {
    const payload = m.mapRegisterAuditManual(parsedRow);
    expect(payload.cash_os_dollar).toBe(0.5);
    expect(payload.t_red_b_cnt).toBe(1);
    expect(payload.t_red_b_dollar).toBe(1.1);
  });

  it('HANDLERS registers register-audit against audit_rows with its real 4-column onConflict', () => {
    expect(m.HANDLERS['register-audit']).toMatchObject({
      table: 'audit_rows',
      onConflict: 'loc,date,emp,register_type',
      requireKeys: ['date', 'emp'],
    });
  });
});

// ingest-report/index.ts is Deno, outside this repo's Vitest/Node coverage — lightweight
// source-text check, same precedent as the FOB Contributors test's own scan.
describe('ingest-report detectReportType — recognizes Register Audit filenames (source-text check)', () => {
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../supabase/functions/ingest-report/index.ts'),
    'utf8'
  );
  it("maps a filename containing 'register audit' to report_type 'register-audit'", () => {
    expect(src).toMatch(/fn\.includes\('register audit'\)\)\s*return\s*'register-audit';/);
  });
});
