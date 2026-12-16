// @vitest-environment happy-dom
// @ts-nocheck
// A CLOSED store's Loc cell on every Operations Report sheet is decorated -- measured on the owner's stored export
// (Operations Report 2026-11-01 to 2026-11-30.xlsx, uploaded 2026-12-01): "18213 (Closed) (18213)". The Sales sheet parser already took it;
// the Controls parser DROPPED it (so ctrl_rows has no 18213 rows) and the FOB parser MANGLED it (every non-digit stripped ->
// "1821318213"). The stored workbook carries 30 daily Controls rows and one FOB row for 18213 (Prod Net Sales 61,854.55, FOB % -2.69%).
import { describe, it, expect, beforeEach } from 'vitest';
import * as XLSX from 'xlsx';

let parseFOBData, parseCtrlData, opsLocCell, ensureParsersXLSXReady;
beforeEach(async () => {
  ({ parseFOBData, parseCtrlData, opsLocCell, ensureParsersXLSXReady } = await import('../parsers/index.js'));
  await ensureParsersXLSXReady();
});
const wbOf = (name, aoa) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name); return wb; };
const XL_NOV = 46327;   // Excel serial for 2026-11-01 (the sheet's own Month / Date cell)

describe('opsLocCell', () => {
  it('bare numbers, the closed-store decoration, and non-stores', () => {
    expect(opsLocCell('3708')).toBe('3708');
    expect(opsLocCell(3708)).toBe('3708');
    expect(opsLocCell('18213 (Closed) (18213)')).toBe('18213');
    expect(opsLocCell(' 44689 ')).toBe('44689');
    expect(opsLocCell('Total')).toBeNull();
    expect(opsLocCell('')).toBeNull();
    expect(opsLocCell(null)).toBeNull();
  });
});

describe('FOB sheet: the closed store is its own row, not "1821318213"', () => {
  const aoa = [
    ['Loc', 'Month', 'Prod Net Sales', 'Base Food %', 'FOB %', 'Unexplained %'],
    ['3708', XL_NOV, 100000, 0.23, 0.04, 0.001],
    ['18213 (Closed) (18213)', XL_NOV, 61854.55, 0.2304, -0.0269, -0.0708],
  ];
  it('keeps both stores and reads the closed one\'s own numbers', () => {
    const rows = parseFOBData(wbOf('FOB 2026-11-01 to 2026-11-30', aoa));
    expect(rows.map(r => r.loc).sort()).toEqual(['18213', '3708']);
    const c = rows.find(r => r.loc === '18213');
    expect(c.sales).toBe(61854.55);
    expect(c.fobPct).toBeCloseTo(-0.0269, 6);
    expect(c.unexplained).toBeCloseTo(-0.0708, 6);
    expect(rows.some(r => r.loc === '1821318213')).toBe(false);
  });
});

describe('Controls sheet: the closed store\'s daily rows are no longer dropped', () => {
  const aoa = [
    ['Loc', 'Date', 'Crew Labor %'],
    ['3708', XL_NOV, 0.21],
    ['18213 (Closed) (18213)', XL_NOV, 0.2016],
    ['18213 (Closed) (18213)', XL_NOV + 1, 0.2481],
  ];
  it('returns the 3708 row and both 18213 rows', () => {
    const rows = parseCtrlData(wbOf('Controls 2026-11-01 to 2026-11-', aoa));
    expect(rows.filter(r => r.loc === '18213').length).toBe(2);
    expect(rows.filter(r => r.loc === '3708').length).toBe(1);
  });
});
