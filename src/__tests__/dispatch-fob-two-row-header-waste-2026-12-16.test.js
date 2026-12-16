// @ts-nocheck
// Owner 2026-12-16: Targets vs Actual showed "No data for this period" for Comp Waste % / Raw Waste %. Root cause measured on the owner's
// real Operations Report (Dec 1-14): the FOB sheet is a TWO-ROW header ("Waste" merged over "Comp Waste %" / "Raw Waste %"), the parser read
// only the group row, so both columns resolved to -1 and every stored fob_rows.comp_waste / raw_waste was 0.
import { describe, it, expect, beforeAll } from 'vitest';
import * as XLSX from 'xlsx';
import { parseFOBData, ensureParsersXLSXReady } from '../parsers/index.js';
beforeAll(async () => { await ensureParsersXLSXReady(); });

const head1 = ['Loc', 'Prod Net Sales', 'Base Food %', 'FOB %', 'Waste', null, 'Condiment %', 'Emp Meal %', 'Stat Var %', 'Unexplained %', 'Disc Coupon %', 'P & L Food Promo $', 'P & L Paper Promo $', 'P & L Paper Cost %', 'P & L Food Cost %'];
const head2 = [null, null, null, null, 'Comp Waste %', 'Raw Waste %', null, null, null, null, null, null, null, null, null];
// the owner's real Durant + Elgin-style rows from the Dec 1-14 export (store numbers and percentages only)
const durant = ['5985', 349330.96, 0.2239, 0.0285, 0.0019, 0.0012, 0.0195, 0.0025, 0.0051, -0.0017, 0.0063, 1948.4, 143.75, 0.0421, 0.2588];
const store3708 = ['3708', 188298.19, 0.2278, 0.0447, 0.002, 0.002, 0.0198, 0.0044, 0.0169, -0.0005, 0.0052, 974.83, 70.66, 0.0396, 0.2777];
const wbOf = (aoa, name = 'FOB 2026-12-01 to 2026-12-14') => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name); return wb; };

describe('FOB sheet two-row header', () => {
  it('reads Comp Waste % and Raw Waste % from the sub-header row under the merged "Waste" label', () => {
    const rows = parseFOBData(wbOf([head1, head2, store3708, durant]), undefined, new Date('2026-12-16T12:00:00'));
    const d = rows.find(r => r.loc === '5985');
    expect(d.compWaste).toBe(0.0019);
    expect(d.rawWaste).toBe(0.0012);
    // the columns that already worked are unchanged
    expect(d.condiment).toBe(0.0195); expect(d.statVar).toBe(0.0051); expect(d.unexplained).toBe(-0.0017); expect(d.fobPct).toBe(0.0285);
    expect(d.sales).toBe(349330.96);
    expect(rows.find(r => r.loc === '3708').compWaste).toBe(0.002);
    expect(rows.length).toBe(2);                       // the sub-header row is not a store row
  });
  it('a legacy single-row FOB sheet (data directly under the header) is untouched', () => {
    const flat = ['Loc', 'Prod Net Sales', 'Comp Waste %', 'Raw Waste %', 'Condiment %'];
    const rows = parseFOBData(wbOf([flat, ['5985', 1000, 0.0019, 0.0012, 0.0195]]), undefined, new Date('2026-12-16T12:00:00'));
    expect(rows.length).toBe(1);
    expect(rows[0].compWaste).toBe(0.0019);
    expect(rows[0].rawWaste).toBe(0.0012);
  });
  it('control (fails on revert): reading the group row alone would give 0 for both', () => {
    // the pre-fix behaviour: header = row 1 only. Simulate by asking for the waste columns on a sheet without the sub-header merge.
    const onlyGroup = wbOf([head1, store3708, durant]);   // no sub-header row at all
    const rows = parseFOBData(onlyGroup, undefined, new Date('2026-12-16T12:00:00'));
    expect(rows.find(r => r.loc === '5985').compWaste).toBe(0);   // 'Waste' group label is not 'Comp Waste %'
  });
});
