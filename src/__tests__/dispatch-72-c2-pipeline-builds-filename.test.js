// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch #72 C2 -- src/engine/pipeline.js's buildDS(workbooks) read `filename` (projections,
// inventory) and `file.name` (dar, pmix) without either ever being destructured from a
// `workbooks` entry (`for(const{wb,type}of workbooks)` -- no `filename`, and `file` was never
// a binding at all). Read the caller this codebase actually uses -- mergeDS(existing, wb,
// type, filename) (line ~478) -- which takes `filename` as an explicit parameter and handles
// these same four types identically. buildDS is its from-scratch-rebuild counterpart and is
// currently only ever invoked with an empty array (App.js:2066), so these branches are
// unreachable today, but the loop's own try/catch (line ~94) would silently swallow the
// ReferenceError/TypeError and drop the file the moment anything calls buildDS with real
// workbooks -- exactly the "quietly doesn't work" signature this whole dispatch chases.
//
// buildDS is exported. This calls it directly with one workbook entry per fixed type (an
// empty-but-well-formed SheetNames/Sheets shape, which every parser involved already handles
// gracefully with no data -- confirmed by reading parseDARData/parsePMixData/
// parseProjectionsFile/parseInventoryData), spies on console.warn (the catch's own logger,
// which only fires on a real exception), and asserts it's never called -- plus checks
// ds.pmixData actually keys off the real filename, not just "didn't throw".
import { describe, it, expect, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { buildDS, mergeDS } from '../engine/pipeline.js';
import { ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

const emptyWb = () => ({ SheetNames: [], Sheets: {} });

describe('buildDS threads filename through instead of reading a free variable (dispatch #72 C2)', () => {
  it('parses projections/inventory/dar/pmix entries without hitting the catch-all warn', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const workbooks = [
      { wb: emptyWb(), type: 'projections', filename: 'July 2026 - Restaurant Projections.xlsx' },
      { wb: emptyWb(), type: 'inventory',   filename: '10422 - Inventory.xlsx' },
      { wb: emptyWb(), type: 'dar',         filename: 'Daily_Activity_Report_20260310.xlsx' },
      { wb: emptyWb(), type: 'pmix',        filename: 'Product_Mix_20260310.xlsx' },
    ];

    let ds;
    expect(() => { ds = buildDS(workbooks); }).not.toThrow();

    expect(warnSpy).not.toHaveBeenCalled();
    expect(ds.pmixData['Product_Mix_20260310.xlsx']).toBeTruthy();

    warnSpy.mockRestore();
  });
});

// Found 2026-12-12: both 'dar' branches (buildDS above, mergeDS below) extracted the upload
// date with `(filename||'').match(/(\d{8})/)` -- an unbroken 8-digit run -- which never matches
// QSRSoft's REAL export name, 'Daily_Activity_Report_YYYY-MM-DD_<n>.xlsx' (hyphenated, trailing
// sequence number: the owner's actual re-upload for this gap was literally
// 'Daily_Activity_Report_2026-12-12_1.xlsx'). Every such upload silently fell back to `new
// Date()` -- i.e. today's date, not the report's date -- so re-uploading several different days
// in one sitting (exactly what a gap backfill does) would have written every one of them onto
// today instead of their own dates. Fixed by using the already-existing lastDateFromFilename()
// (same helper qsrsoft-email-parse.mjs's locFrom/lastDateFrom already share) before falling
// back to the legacy unhyphenated form, then to today.
function darWb() {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
    ['3708', '06:00', 200, 185, 40, 27],
  ]), 'Service');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'],
    ['3708', '06:00', 1000, 150, 6.67],
  ]), 'Sales');
  return wb;
}

describe('dar filename-date extraction handles the real hyphenated QSRSoft export name', () => {
  it('buildDS: reads the date out of "Daily_Activity_Report_2026-12-12_1.xlsx", not today', () => {
    const ds = buildDS([{ wb: darWb(), type: 'dar', filename: 'Daily_Activity_Report_2026-12-12_1.xlsx' }]);
    expect(ds.darRows).toHaveLength(1);
    expect(ds.darRows[0].date.toISOString().slice(0, 10)).toBe('2026-12-12');
  });

  it('mergeDS: same filename shape, same correct date', () => {
    const base = buildDS([]);
    const ds = mergeDS(base, darWb(), 'dar', 'Daily_Activity_Report_2026-12-03_1.xlsx');
    expect(ds.darRows).toHaveLength(1);
    expect(ds.darRows[0].date.toISOString().slice(0, 10)).toBe('2026-12-03');
  });

  it('still honors the legacy unhyphenated "...YYYYMMDD.xlsx" form', () => {
    const ds = buildDS([{ wb: darWb(), type: 'dar', filename: 'Daily_Activity_Report_20261212.xlsx' }]);
    expect(ds.darRows[0].date.toISOString().slice(0, 10)).toBe('2026-12-12');
  });
});
