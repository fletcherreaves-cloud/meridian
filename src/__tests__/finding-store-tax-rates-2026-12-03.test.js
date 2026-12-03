// @ts-nocheck
// Owner-added per-store sales-tax reference columns on the Organization Structure workbook's
// "Locations" sheet (2026-12-03) -- own tax-rate research, feeding the DoorDash/Uber Eats
// tax-reconciliation work (memory/plan-delivery-platform-reconciliation-2026-12-03.md).
//
// Fixture note: the real "Locations" sheet has ~66 columns (Location Name, Owner/Operator,
// scheduling fields, etc.) before the 10 new tax columns. Column lookup here is by NAME via
// fc(), not position, so this fixture omits the unrelated columns for brevity -- the 11 column
// headers actually used (Location Name + the 10 tax columns) are copied verbatim from the
// owner's real file, and so are the two real stores' values below (store 3708's percentage-
// string RFM form, store 10422's plain-fraction form -- both forms exist side by side in the
// same real column).
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseOrgStructureTaxRates, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbWithLocationsSheet(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Locations');
  return wb;
}

const HEADER = [
  'Location Name', 'State_Tax_Rate', 'County_Local_Rate', 'Municipal_Rate', 'State_Local_Breakdown',
  'Combined_Sales_Tax_Rate', 'RFM Tax Rate', 'Tax Match?', 'Has DoorDash', 'Has Uber Eats', 'Has Grub Hub',
];

const REAL_ROWS = [
  ['x'], // row 0 is a title/legend row in the real file, ignored (header is row index 1)
  HEADER,
  [3708, 0.045, 0.00875, 0.0375, '4.5% OK + 0.875% Carter Cty + 3.75% Ardmore', 0.09125, ' 9.125%', 'Yes', 'Yes', 'Yes', 'No'],
  [10422, 0.045, 0.02, 0.04, '4.5% OK + 2.0% Atoka Cty + 4.0% Atoka', 0.105, 0.105, 'Yes', 'Yes', 'Yes', 'No'],
  ['Above Store', null, null, null, null, null, null, null, null, null, null], // legend row, not a real store
  [43701, 0.06, 0.015, 0, '6.0% FL + 1.5% Washington Cty', 0.075, null, null, 'No', 'No', 'No'], // real store, blank RFM/match -- not entered yet
];

describe('parseOrgStructureTaxRates', () => {
  it('parses a real store\'s percentage-string RFM form, re-deriving the plain fraction', () => {
    const rows = parseOrgStructureTaxRates(wbWithLocationsSheet(REAL_ROWS));
    const r3708 = rows.find(r => r.loc === '3708');
    expect(r3708).toMatchObject({
      stateTaxRate: 0.045, countyLocalRate: 0.00875, municipalRate: 0.0375,
      stateLocalBreakdown: '4.5% OK + 0.875% Carter Cty + 3.75% Ardmore',
      combinedSalesTaxRate: 0.09125, rfmTaxRate: 0.09125,
      taxMatch: true, hasDoorDash: true, hasUberEats: true, hasGrubHub: false,
    });
  });

  it('parses a real store\'s plain-fraction RFM form identically to the percentage-string form', () => {
    const rows = parseOrgStructureTaxRates(wbWithLocationsSheet(REAL_ROWS));
    const r10422 = rows.find(r => r.loc === '10422');
    expect(r10422.rfmTaxRate).toBe(0.105);
    expect(r10422.combinedSalesTaxRate).toBe(0.105);
    expect(r10422.taxMatch).toBe(true);
  });

  it('skips the "Above Store"/legend row (no real store number)', () => {
    const rows = parseOrgStructureTaxRates(wbWithLocationsSheet(REAL_ROWS));
    expect(rows.find(r => r.loc === 'Above Store')).toBeUndefined();
    expect(rows).toHaveLength(3); // 3708, 10422, 43701 -- not the legend row
  });

  it('a store with a real combined rate but no RFM rate/match yet still parses (null, not a crash)', () => {
    const rows = parseOrgStructureTaxRates(wbWithLocationsSheet(REAL_ROWS));
    const r43701 = rows.find(r => r.loc === '43701');
    expect(r43701.combinedSalesTaxRate).toBe(0.075);
    expect(r43701.rfmTaxRate).toBeNull();
    expect(r43701.taxMatch).toBeNull();
    expect(r43701.hasDoorDash).toBe(false);
  });

  it('returns [] when the Locations sheet is missing entirely', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), 'SomeOtherSheet');
    expect(parseOrgStructureTaxRates(wb)).toEqual([]);
  });

  it('returns [] when the Combined_Sales_Tax_Rate column itself is absent (shape drifted)', () => {
    const wb = wbWithLocationsSheet([['x'], ['Location Name', 'Something Else'], [3708, 'n/a']]);
    expect(parseOrgStructureTaxRates(wb)).toEqual([]);
  });
});
