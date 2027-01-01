// @vitest-environment happy-dom
// @ts-nocheck
// 2027-01-01: a full December Operations Report was dropped in and only the last store's last 26 days were saved; a corrected
// month-end food sheet saved nothing. Runs the REAL mergeDS on a real workbook, then the same call App.js makes.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { uploadedRows } from '../lib/uploaded-rows.js';

const STORES = ['3708', '5183', '44689'];
const DAYS = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const d = (iso) => new Date(iso + 'T12:00:00');

function workbook(days, { fob = 0.0399, cash = -5 } = {}) {
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  const each = (fn) => STORES.flatMap((l) => days.map((x) => fn(l, x)));
  add('Controls', [['Loc', 'Date', 'OT', null, 'Punched Labor %', 'Over/Short', null], [null, null, 'OT Hrs', 'OT $', null, 'Cash Over/Short', 'Cash Over/Short %'],
    ...each((l, x) => [l, d(x), 1, 20, 0.2, cash, -0.001])]);
  add('FOB', [['Loc', 'Month', 'Prod Net Sales', 'FOB %', 'Base Food %', 'Condiment %', 'FOB $'], ...STORES.map((l) => [l, d('2026-12-01'), 367007, fob, 0.2294, 0.0177, 14655])]);
  return wb;
}

let mergeDS, buildDS, base;
beforeAll(async () => {
  const P = await import('../parsers/index.js'); await P.ensureParsersXLSXReady();
  ({ mergeDS, buildDS } = await import('../engine/pipeline.js'));
  base = mergeDS(buildDS([]), workbook(DAYS.slice(0, 30), { fob: 0.0406, cash: -3700 }), 'ops_report', 'Operations Report 2026-12-01 to 2026-12-30.xlsx', {});
});
const upload = (ds, wb, opts) => {
  const before = { fob: ds.fobRows, ctrl: ds.ctrlRows };
  const after = mergeDS(ds, wb, 'ops_report', 'Operations Report 2026-12-01 to 2026-12-31.xlsx', {});
  return { after, before, fob: uploadedRows(before.fob, after.fobRows, opts), ctrl: uploadedRows(before.ctrl, after.ctrlRows, opts) };
};

describe('rows saved from an uploaded report', () => {
  it('saves every store-day in the file, corrections included', () => {
    expect(base.ctrlRows).toHaveLength(90); expect(base.fobRows).toHaveLength(3);
    const r = upload(base, workbook(DAYS));
    expect(r.after.ctrlRows).toHaveLength(93);
    expect(r.ctrl).toHaveLength(93);
    expect(new Set(r.ctrl.map((x) => x.loc)).size).toBe(3);
    expect(r.ctrl.every((x) => x.cashOSAmt === -5)).toBe(true);
    expect(r.after.ctrlRows.slice(r.before.ctrl.length)).toHaveLength(3);   // what the old slice would have saved
  });
  it('saves a corrected food sheet for a date that is already loaded', () => {
    const r = upload(base, workbook(DAYS));
    expect(r.after.fobRows).toHaveLength(3);
    expect(r.fob.map((x) => [x.loc, x.fobPct])).toEqual(STORES.map((l) => [l, 0.0399]));
  });
  it('a background reload fills missing store-days and never overwrites one', () => {
    const r = upload(base, workbook(DAYS), { background: true });
    expect(r.fob).toHaveLength(0);
    expect(r.ctrl.map((x) => x.loc).sort()).toEqual([...STORES].sort());
    expect(r.ctrl.every((x) => x.date.getDate() === 31)).toBe(true);
  });
  it('is what the upload path in App.js uses for all four de-duplicated datasets', () => {
    const src = fs.readFileSync(process.cwd() + '/src/app/App.js', 'utf8');
    for (const [v, k] of [['Labor', 'labor'], ['Fob', 'fob'], ['Ops', 'ops'], ['Ctrl', 'ctrl']]) expect(src).toContain(`_new${v}=_up(_before.${k},`);
    expect(src).toContain('uploadedRows(a,b,{background:isBackground})');
    expect(src).not.toMatch(/(laborRows|fobRows\|\|\[\]\)|opsRows|ctrlRows)\.slice\(_b[LFOC]\)/);
  });
});
