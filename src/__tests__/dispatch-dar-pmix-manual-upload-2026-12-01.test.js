// @ts-nocheck
// Monitored-folder expansion (2026-12-01), same pass as the Register Audit sibling test. These
// two write into DEDICATED tables (qsr_dar_manual, qsr_pmix_manual) rather than the automated
// qsr_daily_activity/qsr_product_mix tables -- see supabase/schema.sql's own comments on each
// new table and memory/finding-manual-pull-folder-expansion-2026-12-01.md for why forcing
// either manual export into its richer automated-table cousin would risk writing wrong/
// incomplete data (DAR's table stores raw service-time legs the manual export never has;
// Product Mix's table keys on `price`, which the existing client parser never extracts).
//
// SYNTHETIC fixtures, same caveat as the Register Audit test — built from each parser's own
// documented column-header shape, not a real owner-supplied file.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import { parseDARData, parsePMixData, locFromFilename, lastDateFromFilename, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromSheets(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
  }
  return wb;
}

describe('locFromFilename / lastDateFromFilename (shared with qsrsoft-email-parse.mjs\'s locFrom/lastDateFrom)', () => {
  it('extracts the store number and the END date from a range filename', () => {
    expect(locFromFilename('3708_Product Mix_2026-11-01_to_2026-11-30.xlsx')).toBe('3708');
    expect(lastDateFromFilename('3708_Product Mix_2026-11-01_to_2026-11-30.xlsx')).toBe('2026-11-30');
  });
  it('returns null when the filename carries no number/date', () => {
    expect(locFromFilename('Product Mix.xlsx')).toBeNull();
    expect(lastDateFromFilename('Product Mix.xlsx')).toBeNull();
  });
});

describe('parseDARData — manual Daily Activity Report export', () => {
  const SERVICE_AOA = [
    ['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
    ['3708', '06:00', 215.4, 198.1, 42.3, 28.5],
    ['3708', '07:00', 230.8, 210.2, 45.1, 30.1],
  ];
  const SALES_AOA = [
    ['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'],
    ['3708', '06:00', 1240.55, 185, 6.71],
    ['3708', '07:00', 1890.20, 260, 7.27],
  ];
  const dateHint = new Date('2026-11-25T12:00:00Z');

  it('joins the Service and Sales sheets on loc+hour, applying the one dateHint to every row', () => {
    const wb = wbFromSheets([['Service', SERVICE_AOA], ['Sales', SALES_AOA]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(2);
    expect(rows.every(r => r.loc === '3708')).toBe(true);
    expect(rows.every(r => r.date.getTime() === dateHint.getTime())).toBe(true);
  });

  it('maps OEPE (with park), OEPE W/O Parked, R2P, CTP, sales, GC, and avg check onto their own fields', () => {
    const wb = wbFromSheets([['Service', SERVICE_AOA], ['Sales', SALES_AOA]]);
    const row06 = parseDARData(wb, dateHint).find(r => r.hour === '06:00');
    expect(row06.oepe).toBe(215.4);
    expect(row06.oepePk).toBe(198.1);
    expect(row06.r2p).toBe(42.3);
    expect(row06.ctp).toBe(28.5);
    expect(row06.sales).toBe(1240.55);
    expect(row06.gc).toBe(185);
    expect(row06.check).toBe(6.71);
  });

  // Dispatch 2026-12-02: a real owner-supplied "Daily Activity Report" export (all-stores-in-
  // one-table shape) carries BOTH "All Net Sales" and "Prod Net Sales" columns side by side —
  // this parser must prefer the Prod Net figure (the same All-Net-vs-Product-Net mix-up
  // measured ~1.4% wrong in the FOB Contributors handler applies here too), not silently keep
  // reading "All Net Sales" just because it comes first in the header row.
  it('prefers "Prod Net Sales"/"Prod Avg Check" over "All Net Sales"/"All Net Avg Check" when both are present', () => {
    const salesAoaBoth = [
      ['Loc', 'End Time', 'All Net Sales', 'All Net Avg Check', 'STW GC', 'Prod Net Sales', 'Prod Avg Check'],
      ['3708', '06:00', 1300.00, 7.00, 185, 1240.55, 6.71],
    ];
    const wb = wbFromSheets([['Service', SERVICE_AOA], ['Sales', salesAoaBoth]]);
    const row06 = parseDARData(wb, dateHint).find(r => r.hour === '06:00');
    expect(row06.sales).toBe(1240.55); // the Prod Net figure, not All Net Sales' 1300.00
    expect(row06.check).toBe(6.71);    // the Prod-basis avg check, not All Net's 7.00
    expect(row06.gc).toBe(185);        // GC is basis-agnostic, unaffected
  });

  it('a Sales-sheet row with no Service-sheet match still gets 0-defaulted sales fields, never dropped', () => {
    const serviceOnly = [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'], ['3708', '08:00', 200, 190, 40, 27]];
    const wb = wbFromSheets([['Service', serviceOnly], ['Sales', [['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check']]]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(1);
    expect(rows[0].sales).toBe(0);
    expect(rows[0].gc).toBe(0);
  });

  // 2026-12-15 (memory/finding-dar-rows-district-total-rows-2026-12-15.md): dar_rows was found
  // carrying 29 days of loc='0' rows (value = the full district sum) and 14 days of loc='Total'
  // rows (partial-day snapshots) alongside real per-store rows — any downstream sum-by-date
  // double-counts. These two guard against a regression of the exact row shapes measured live.
  it('rejects a district-total row with loc="Total"', () => {
    const service = [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
      ['3708', '06:00', 215.4, 198.1, 42.3, 28.5],
      ['Total', '06:00', 5800.0, 5200.0, 1100.0, 750.0]];
    const sales = [['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'],
      ['3708', '06:00', 1240.55, 185, 6.71],
      ['Total', '06:00', 33000.00, 5000, 6.6]];
    const wb = wbFromSheets([['Service', service], ['Sales', sales]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(1);
    expect(rows.every(r => r.loc !== 'Total')).toBe(true);
    expect(rows[0].loc).toBe('3708');
  });

  it('rejects a district-total row with loc="0" (the full district sum under a falsy loc)', () => {
    const service = [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
      ['3708', '06:00', 215.4, 198.1, 42.3, 28.5],
      ['0', '06:00', 5800.0, 5200.0, 1100.0, 750.0]];
    const sales = [['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'],
      ['3708', '06:00', 1240.55, 185, 6.71],
      ['0', '06:00', 33000.00, 5000, 6.6]];
    const wb = wbFromSheets([['Service', service], ['Sales', sales]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(1);
    expect(rows.every(r => r.loc !== '0')).toBe(true);
    expect(rows[0].loc).toBe('3708');
  });

  it('a zero-padded real store loc ("0003708") still resolves and normalizes to the unpadded convention', () => {
    const service = [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'], ['0003708', '06:00', 215.4, 198.1, 42.3, 28.5]];
    const sales = [['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'], ['0003708', '06:00', 1240.55, 185, 6.71]];
    const wb = wbFromSheets([['Service', service], ['Sales', sales]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(1);
    expect(rows[0].loc).toBe('3708'); // dar_rows' own convention is unpadded
    expect(rows[0].sales).toBe(1240.55); // still joins correctly across both sheets
  });

  it('an unrecognized non-numeric loc (e.g. a legend/header stray row) is rejected, not just "Total"/"0"', () => {
    const service = [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
      ['3708', '06:00', 215.4, 198.1, 42.3, 28.5],
      ['Above Store', '06:00', 1, 1, 1, 1]];
    const wb = wbFromSheets([['Service', service], ['Sales', SALES_AOA]]);
    const rows = parseDARData(wb, dateHint);
    expect(rows).toHaveLength(1);
    expect(rows[0].loc).toBe('3708');
  });
});

describe('parsePMixData — manual Product Mix export', () => {
  // autoHdrRow(raw,3) looks for a 'Loc' cell within 3 rows — Product Mix has none, so it always
  // resolves to row 0. The real file's header is therefore row 0, no leading title row.
  const PMIX_AOA = [
    ['Menu Item #', 'Description', 'Units Sold', 'Disc Qty', 'Offer Discount $', 'Family Group'],
    ['1001', 'Big Mac', 452, 12, 38.4, 'Sandwiches'],
    ['1001', '', 0, 0, 0, 'Sandwiches'], // detail subtotal row for the same item -- skipped (seen=item already)
    ['2002', 'Fries Medium', 610, 5, 9.75, 'Fries'],
    ['', '', '', '', '', ''], // grand-total row -- no desc, skipped
  ];

  it('extracts unit sales, discount qty/$, and family group per item, de-duping repeated item rows', () => {
    const { rows } = parsePMixData(wbFromSheets([['PMIX', PMIX_AOA]]));
    expect(rows).toHaveLength(2);
    const bigMac = rows.find(r => r.item === '1001');
    expect(bigMac.units).toBe(452);
    expect(bigMac.disc).toBe(12);
    expect(bigMac.discAmt).toBe(38.4);
    expect(bigMac.family).toBe('Sandwiches');
  });

  it('aggregates byFamily across items sharing a Family Group', () => {
    const { byFamily } = parsePMixData(wbFromSheets([['PMIX', PMIX_AOA]]));
    expect(byFamily['Fries'].units).toBe(610);
    expect(byFamily['Sandwiches'].items).toBe(1);
  });

  it('refuses (empty rows + error) when Family Group / Disc Qty / Offer Discount $ are missing — never silently defaults', () => {
    const defaultExport = [
      ['Menu Item #', 'Description', 'Units Sold'],
      ['1001', 'Big Mac', 452],
    ];
    const { rows, error } = parsePMixData(wbFromSheets([['PMIX', defaultExport]]));
    expect(rows).toEqual([]);
    expect(error).toMatch(/Family Group/);
  });
});

// WRITE SIDE — qsrsoft-email-parse.mjs's mappers/HANDLERS, same precedent as the Register Audit
// sibling test.
let sbFromImpl = () => ({});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args) => sbFromImpl(...args) }),
}));

const REAL_DAR_MANUAL_COLUMNS = new Set([
  'loc', 'date', 'hour', 'oepe', 'oepe_pk', 'r2p', 'ctp', 'sales', 'gc', 'check_avg', 'updated_at',
]);
const REAL_PMIX_MANUAL_COLUMNS = new Set([
  'loc', 'date', 'item', 'units', 'disc', 'disc_amt', 'desc_', 'family_group', 'updated_at',
]);

describe('WRITE SIDE — qsrsoft-email-parse.mjs DAR-manual / Product-Mix-manual mappers/HANDLERS', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    sbFromImpl = () => ({});
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  describe('mapDarManual', () => {
    const parsedRow = {
      loc: '3708', date: new Date('2026-11-25T12:00:00Z'), hour: '06:00',
      oepe: 215.4, oepePk: 198.1, r2p: 42.3, ctp: 28.5, sales: 1240.55, gc: 185, check: 6.71,
    };

    it('builds a payload keyed only by real qsr_dar_manual columns', () => {
      const payload = m.mapDarManual(parsedRow);
      for (const key of Object.keys(payload)) expect(REAL_DAR_MANUAL_COLUMNS.has(key)).toBe(true);
    });

    it('re-pads loc to 7 chars and renames oepePk/check onto their DB column names', () => {
      const payload = m.mapDarManual(parsedRow);
      expect(payload.loc).toBe('0003708');
      expect(payload.oepe_pk).toBe(198.1);
      expect(payload.check_avg).toBe(6.71);
    });

    it("HANDLERS registers 'dar-manual' against qsr_dar_manual with its real 3-column onConflict", () => {
      expect(m.HANDLERS['dar-manual']).toMatchObject({
        table: 'qsr_dar_manual', onConflict: 'loc,date,hour', requireKeys: ['date', 'hour'],
      });
    });
  });

  // Task #53 (2026-12-03): dar-manual dual-writes the same mapped rows into the pre-existing
  // dar_rows table (identical column shape, many more direct panel consumers) alongside
  // qsr_dar_manual. toDarRowsPayload() is the one real transform that write needs: re-stripping
  // mapDarManual()'s 7-char zero-pad back off, since dar_rows' own existing convention
  // (saveDarRows, the in-app client upload) is unpadded and none of its direct consumers
  // normalize loc themselves.
  describe('toDarRowsPayload (dar_rows dual-write shape)', () => {
    it('strips mapDarManual\'s zero-pad back to dar_rows\' own unpadded convention', () => {
      const mapped = [m.mapDarManual({ loc: '3708', date: new Date('2026-11-25T12:00:00Z'), hour: '06:00', oepe: 215.4, oepePk: 198.1, r2p: 42.3, ctp: 28.5, sales: 1240.55, gc: 185, check: 6.71 })];
      const payload = m.toDarRowsPayload(mapped);
      expect(payload).toHaveLength(1);
      expect(payload[0].loc).toBe('3708'); // not '0003708'
      expect(payload[0].date).toBe(mapped[0].date);
      expect(payload[0].hour).toBe('06:00');
      expect(payload[0].oepe_pk).toBe(198.1); // every other column passes through unchanged
      expect(payload[0].check_avg).toBe(6.71);
    });

    it('handles an empty/undefined input without throwing', () => {
      expect(m.toDarRowsPayload([])).toEqual([]);
      expect(m.toDarRowsPayload(undefined)).toEqual([]);
    });
  });

  describe('mapPmixManual', () => {
    const parsedRow = { loc: '3708', date: '2026-11-30', item: '1001', units: 452, disc: 12, discAmt: 38.4, desc: 'Big Mac', family: 'Sandwiches' };

    it('builds a payload keyed only by real qsr_pmix_manual columns', () => {
      const payload = m.mapPmixManual(parsedRow);
      for (const key of Object.keys(payload)) expect(REAL_PMIX_MANUAL_COLUMNS.has(key)).toBe(true);
    });

    it('re-pads loc, passes the filename-derived date through unchanged, and renames desc/family', () => {
      const payload = m.mapPmixManual(parsedRow);
      expect(payload.loc).toBe('0003708');
      expect(payload.date).toBe('2026-11-30');
      expect(payload.desc_).toBe('Big Mac');
      expect(payload.family_group).toBe('Sandwiches');
    });

    it("HANDLERS registers 'pmix-manual' against qsr_pmix_manual with its real 3-column onConflict", () => {
      expect(m.HANDLERS['pmix-manual']).toMatchObject({
        table: 'qsr_pmix_manual', onConflict: 'loc,date,item', requireKeys: ['date', 'item'],
      });
    });

    it("the HANDLERS 'pmix-manual' parse step derives loc/date from the FILENAME (parsePMixData's own rows carry neither)", async () => {
      // qsrsoft-email-parse.mjs's dynamic re-import (above, post vi.resetModules()) resolves a
      // FRESH copy of src/parsers/index.js too, whose own module-level XLSX binding hasn't been
      // initialized the way main() normally does at the top of a real run — mirror that one call
      // against the SAME fresh instance before exercising the real parse path.
      const { ensureParsersXLSXReady: freshEnsure } = await import('../parsers/index.js');
      await freshEnsure();
      const wb = wbFromSheets([['PMIX', [
        ['Menu Item #', 'Description', 'Units Sold', 'Disc Qty', 'Offer Discount $', 'Family Group'],
        ['1001', 'Big Mac', 452, 12, 38.4, 'Sandwiches'],
      ]]]);
      const rows = m.HANDLERS['pmix-manual'].parse(wb, '3708_Product Mix_2026-11-01_to_2026-11-30.xlsx');
      expect(rows).toHaveLength(1);
      expect(rows[0].loc).toBe('3708');
      expect(rows[0].date).toBe('2026-11-30'); // the END date, not the start
    });
  });
});

// ingest-report/index.ts is Deno, outside this repo's Vitest/Node coverage — source-text check,
// same precedent as the Register Audit / FOB Contributors tests' own scans.
describe('ingest-report detectReportType — recognizes DAR-manual / Product-Mix-manual filenames (source-text check)', () => {
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../supabase/functions/ingest-report/index.ts'),
    'utf8'
  );
  it("maps a filename containing 'daily activity report' to report_type 'dar-manual'", () => {
    expect(src).toMatch(/fn\.includes\('daily activity report'\)[\s\S]{0,40}return\s*'dar-manual';/);
  });
  it("maps a filename containing 'product mix' to report_type 'pmix-manual'", () => {
    expect(src).toMatch(/fn\.includes\('product mix'\)[\s\S]{0,60}return\s*'pmix-manual';/);
  });
});
