// @ts-nocheck
// Owner follow-on (2026-11-30, same session/thread as the 2026-11-28 on-hand/variance manual-
// upload fallback): "how can i supply the most current FOB numbers so the reports are
// accurate" during the QSRSoft Operator Security Notice compliance pause (CLAUDE.md), which
// took the automated qsr_fob pull offline with no manual-upload fallback. The owner supplied a
// real "Contributors Current Month" export (store 03708, 2026-11-01_to_2026-11-29) believing it
// might be the right report — it is: fobSnapshotByStore() (eom-inventory.js) already picks the
// single latest-dated qsr_fob row per store/period and uses its 6 dollar components as-is
// (never summing), which is exactly this report's own "Current Month" MTD-cumulative shape.
//
// This fixture mirrors the real file's exact values (not a guessed/simplified version) —
// verified independently before this test existed: the 6 controllable components' Actual $ sum
// to EXACTLY the file's own "Food Over Base" Actual $ row (661.55+483.6+6562.03+1237.71+
// 3161.54-142.87 = 11963.56), confirming the column mapping against fobSnapshotByStore()'s own
// 6-component sum.
//
// See memory/finding-fob-contributors-manual-upload-2026-11-30.md.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import {
  parseFobContributors, detectFobContributorsWorkbook, ensureInventoryXLSXReady,
} from '../parsers/inventory-parse.js';

await ensureInventoryXLSXReady();

function wbFromAOA(aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return wb;
}

// Real shape, real values — from the owner's own 03708 export (2026-11-01 to 2026-11-29).
const FOB_CONTRIB_AOA = [
  ['03708_Contributors_Current Month_2026-11-01_to_2026-11-29'],
  [],
  ['Category', 'Target', 'Actual (%)', 'Actual $', 'Difference (%)', 'Difference $', 'Insights'],
  ['Completed Waste', '0.35%', '0.20%', 661.55, '0.15%', 469.03, 'N/A'],
  ['Raw Waste', '0.20%', '0.15%', 483.6, '0.05%', 162.44, 'N/A'],
  ['Condiments', '2.05%', '2.03%', 6562.03, '0.02%', 59.91, 'N/A'],
  ['Emp/Mgr Meals', '0.40%', '0.38%', 1237.71, '0.02%', 54.38, 'N/A'],
  ['Variance Stat', '1.70%', '0.98%', 3161.54, '0.72%', 2329.83, 'N/A'],
  ['Unexplained', '-0.05%', '-0.04%', -142.87, '-0.01%', -18.64, 'N/A'],
  ['Food Over Base', '4.65%', '3.70%', 11963.56, '0.95%', 3056.94, 'N/A'],
  ['Base Food', '23.25%', '22.79%', 73623.27, '0.46%', 1479.22, 'N/A'],
  ['Discounts/Coupons', '0.45%', '0.44%', 1407.96, '0.01%', 45.63, 'N/A'],
  ['Total Food Cost', '28.35%', '26.93%', 86994.79, '1.42%', 4581.8, 'N/A'],
];
const FILENAME = '03708_Contributors_Current_Month_2026-11-01_to_2026-11-29.xlsx';

// A real On-Hand export's shape (same minimal fixture style as
// dispatch-onhand-variance-manual-upload-2026-11-28.test.js), used only as a negative control to
// confirm detectFobContributorsWorkbook doesn't false-positive on a differently-shaped report.
const ONHAND_AOA = [
  ['05183_On Hand Inventory_2026-11-28'],
  [],
  ['WRIN', 'Description', 'Class', 'Recipe', 'Case', 'Pack', 'Loose', 'Total Units', 'Unit Price', 'On Hand Amt', 'Last Counted', 'Last Submitted'],
  ['00001-705', 'BUN/REG BB 3.1', 'Food', 'Yes', 84, 0, 7, 5047, 0.1656, 835.53, '11/28/2026 12:32', '11/28/2026 12:32'],
];

describe('detectFobContributorsWorkbook', () => {
  it('recognizes its own real shape and not an On-Hand export', () => {
    expect(detectFobContributorsWorkbook(wbFromAOA(FOB_CONTRIB_AOA))).toBe(true);
    expect(detectFobContributorsWorkbook(wbFromAOA(ONHAND_AOA))).toBe(false);
  });
});

describe('parseFobContributors', () => {
  it('extracts loc (unpadded) and the AS-OF date (the range\'s END date, not its start)', () => {
    const rows = parseFobContributors(wbFromAOA(FOB_CONTRIB_AOA), FILENAME);
    expect(rows).toHaveLength(1);
    expect(rows[0].loc).toBe('3708');
    expect(rows[0].date).toBe('2026-11-29');
  });

  it('maps each category\'s Actual $ onto fobSnapshotByStore()\'s own camelCase field names', () => {
    const r = parseFobContributors(wbFromAOA(FOB_CONTRIB_AOA), FILENAME)[0];
    expect(r.compWasteAmt).toBe(661.55);
    expect(r.rawWasteAmt).toBe(483.6);
    expect(r.condimentsAmt).toBe(6562.03);
    expect(r.empMgrMealsAmt).toBe(1237.71);
    expect(r.statVarianceAmt).toBe(3161.54);
    expect(r.unexplainedAmt).toBe(-142.87);
    expect(r.discountCouponsAmt).toBe(1407.96);
    expect(r.totalBaseFood).toBe(73623.27);
  });

  it('the 6 controllable components sum to EXACTLY the file\'s own Food Over Base row (cross-check, not assumed)', () => {
    const r = parseFobContributors(wbFromAOA(FOB_CONTRIB_AOA), FILENAME)[0];
    const sum = r.compWasteAmt + r.rawWasteAmt + r.condimentsAmt + r.empMgrMealsAmt + r.statVarianceAmt + r.unexplainedAmt;
    expect(sum).toBeCloseTo(11963.56, 2);
  });

  it('skips the two derived/display-only rows (Food Over Base, Total Food Cost) rather than mis-mapping them', () => {
    const r = parseFobContributors(wbFromAOA(FOB_CONTRIB_AOA), FILENAME)[0];
    // Neither derived row's value (11963.56 / 86994.79) leaked onto any real field.
    expect(Object.values(r)).not.toContain(86994.79);
  });

  it('refuses (returns []) when a required controllable component is missing — never writes a silently understated total', () => {
    const aoaMissingCompWaste = FOB_CONTRIB_AOA.filter(row => row[0] !== 'Completed Waste');
    expect(parseFobContributors(wbFromAOA(aoaMissingCompWaste), FILENAME)).toEqual([]);
  });

  it('refuses (returns []) when the title row carries no loc/date at all', () => {
    const badAoa = [['not a real title row'], ...FOB_CONTRIB_AOA.slice(1)];
    expect(parseFobContributors(wbFromAOA(badAoa), 'unrelated.xlsx')).toEqual([]);
  });
});

// WRITE SIDE — qsrsoft-email-parse.mjs's mapper/enrich/HANDLERS registration, same precedent as
// dispatch-onhand-variance-local-watcher-ingest-2026-11-28.test.js (mock @supabase/supabase-js
// so createClient() never runs for real; stub env vars before the dynamic import so the
// script's own top-level process.exit(1)/VITE_SUPABASE_URL guard doesn't crash the import).
let sbFromImpl = () => ({});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args) => sbFromImpl(...args) }),
}));

const REAL_QSR_FOB_COLUMNS = new Set([
  'loc', 'date', 'prod_sales_amt',
  'comp_waste_amt', 'raw_waste_amt', 'condiments_amt', 'emp_mgr_meals_amt',
  'discount_coupons_amt', 'stat_variance_amt', 'unexplained_amt', 'total_base_food',
  'pnl_food_cost_begin', 'pnl_food_cost_purchases', 'pnl_food_cost_adjustments',
  'pnl_food_cost_transfers', 'pnl_food_cost_promotions', 'pnl_food_cost_end',
  'pnl_paper_cost_begin', 'pnl_paper_cost_purchases', 'pnl_paper_cost_adjustments',
  'pnl_paper_cost_transfers', 'pnl_paper_cost_promotions', 'pnl_paper_cost_end',
  'ly_prod_sales_amt', 'ly_comp_waste_amt', 'ly_raw_waste_amt', 'ly_condiments_amt',
  'ly_emp_mgr_meals_amt', 'ly_discount_coupons_amt', 'ly_stat_variance_amt', 'ly_unexplained_amt',
  'ly_total_base_food', 'ly_pnl_food_cost_begin', 'ly_pnl_food_cost_purchases',
  'ly_pnl_food_cost_adjustments', 'ly_pnl_food_cost_transfers', 'ly_pnl_food_cost_promotions',
  'ly_pnl_food_cost_end', 'ly_pnl_paper_cost_begin', 'ly_pnl_paper_cost_purchases',
  'ly_pnl_paper_cost_adjustments', 'ly_pnl_paper_cost_transfers', 'ly_pnl_paper_cost_promotions',
  'ly_pnl_paper_cost_end', 'updated_at',
]);

describe('WRITE SIDE — qsrsoft-email-parse.mjs FOB Contributors mapper/enrich/HANDLERS', () => {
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
    loc: '3708', date: '2026-11-29',
    compWasteAmt: 661.55, rawWasteAmt: 483.6, condimentsAmt: 6562.03,
    empMgrMealsAmt: 1237.71, statVarianceAmt: 3161.54, unexplainedAmt: -142.87,
    discountCouponsAmt: 1407.96, totalBaseFood: 73623.27,
  };

  it('mapFobContributorsManual() builds a payload keyed only by real qsr_fob columns', () => {
    const payload = m.mapFobContributorsManual(parsedRow);
    for (const key of Object.keys(payload)) {
      expect(REAL_QSR_FOB_COLUMNS.has(key)).toBe(true);
    }
  });

  it('mapFobContributorsManual() re-pads loc to 7 chars, same convention as on-hand/variance', () => {
    expect(m.mapFobContributorsManual(parsedRow).loc).toBe('0003708');
  });

  it('mapFobContributorsManual() passes the date through unchanged and never sets prod_sales_amt (enrich\'s job)', () => {
    const payload = m.mapFobContributorsManual(parsedRow);
    expect(payload.date).toBe('2026-11-29');
    expect(payload.prod_sales_amt).toBeUndefined();
  });

  it('HANDLERS registers fob-contributors against the real table and a real enrich hook', () => {
    expect(m.HANDLERS['fob-contributors']).toMatchObject({ table: 'qsr_fob' });
    expect(typeof m.HANDLERS['fob-contributors'].enrich).toBe('function');
  });

  describe('enrichFobContributorsWithSales', () => {
    it('sums sales_ledger_daily.all_net_sales over the padded row\'s [month-start, as-of date] window, using the SHORT (un-padded) loc', async () => {
      const calls = [];
      sbFromImpl = (table) => ({
        select: () => ({
          eq: (col, val) => {
            calls.push({ table, eqCol: col, loc: val });
            return {
              gte: (col2, val2) => {
                calls.push({ gteCol: col2, gte: val2 });
                return {
                  lte: (col3, val3) => {
                    calls.push({ lteCol: col3, lte: val3 });
                    return Promise.resolve({
                      data: [{ all_net_sales: 100 }, { all_net_sales: 200.5 }],
                      error: null,
                    });
                  },
                };
              },
            };
          },
        }),
      });
      const row = { loc: '0003708', date: '2026-11-29' };
      const out = await m.enrichFobContributorsWithSales([row]);
      expect(out).toHaveLength(1);
      expect(out[0].prod_sales_amt).toBeCloseTo(300.5, 5);
      expect(calls).toEqual(expect.arrayContaining([
        { table: 'sales_ledger_daily', eqCol: 'loc', loc: '3708' },
        { gteCol: 'date', gte: '2026-11-01' },
        { lteCol: 'date', lte: '2026-11-29' },
      ]));
    });

    it('writes an honest null (never a fabricated 0) when sales_ledger_daily has no matching rows', async () => {
      sbFromImpl = () => ({ select: () => ({ eq: () => ({ gte: () => ({ lte: () => Promise.resolve({ data: [], error: null }) }) }) }) });
      const out = await m.enrichFobContributorsWithSales([{ loc: '0003708', date: '2026-11-29' }]);
      expect(out[0].prod_sales_amt).toBeNull();
    });

    it('on a query error, logs it and passes the row through UNCHANGED rather than writing a bad value', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      sbFromImpl = () => ({ select: () => ({ eq: () => ({ gte: () => ({ lte: () => Promise.resolve({ data: null, error: { message: 'boom' } }) }) }) }) });
      const row = { loc: '0003708', date: '2026-11-29' };
      const out = await m.enrichFobContributorsWithSales([row]);
      expect(out[0]).toEqual(row);
      expect(out[0].prod_sales_amt).toBeUndefined();
      expect(errSpy).toHaveBeenCalled();
      errSpy.mockRestore();
    });
  });
});

// ingest-report/index.ts is Deno, outside this repo's Vitest/Node coverage — lightweight
// source-text check, same precedent as dispatch-eom-onhand-variance-sync-button-2026-11-29's own
// scan of trigger-dar-sync/index.ts.
describe('ingest-report detectReportType — recognizes FOB Contributors filenames (source-text check)', () => {
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../supabase/functions/ingest-report/index.ts'),
    'utf8'
  );
  it("maps a filename containing 'contributors' to report_type 'fob-contributors'", () => {
    expect(src).toMatch(/fn\.includes\('contributors'\)\)\s*return\s*'fob-contributors';/);
  });
});
