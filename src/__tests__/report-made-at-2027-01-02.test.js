// @ts-nocheck
// Reports In goes by the time inside each file, falls back to arrival, and prefers Month-End Contributors (owner go 2027-01-02).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { buildReportChecklist } from '../engine/report-checklist.js';
import { madeAtFrom, wasReplaced } from '../../scripts/report-made-at.mjs';

const run = files => buildReportChecklist({ files, locs: ['33222'], period: '2026-12', now: '2027-01-02T16:00:00Z' }).stores[0].cells;
const V = '33222_Variance Stat_2026-12-01_to_2026-12-31.xlsx';
const ME = '33222_Contributors_Month-End_2026-12-01_to_2026-12-31.xlsx', CM = '33222_Contributors_Current Month_2026-12-01_to_2026-12-31.xlsx';
const f = (report_type, filename, uploaded_at, made_at) => ({ report_type, filename, uploaded_at, made_at });

describe('download time', () => {
  it('a file made before the close but delivered after it has to be downloaded again', () => {
    expect(run([f('variance', V, '2027-01-01T14:00:00Z', '2027-01-01T02:00:00Z')]).variance).toEqual({ state: 'early', at: Date.parse('2027-01-01T02:00:00Z') });
  });
  it('uses the arrival time when the file has none', () => {
    for (const none of [null, undefined, 'not a date']) expect(run([f('variance', V, '2027-01-01T14:00:00Z', none)]).variance).toEqual({ state: 'in', at: Date.parse('2027-01-01T14:00:00Z') });
  });
  it('an older file that arrives last does not replace a newer one', () => {
    const c = run([f('variance', V, '2027-01-01T14:00:00Z', '2027-01-01T13:59:00Z'), f('variance', V, '2027-01-01T20:00:00Z', '2026-12-31T20:00:00Z')]);
    expect(c.variance.state).toBe('in');
  });
  it('a same-name file downloaded again counts from its new time', () => {
    expect(run([f('variance', V, '2026-12-31T14:00:00Z', '2027-01-01T14:00:00Z')]).variance.state).toBe('in');
  });
  it('the recount check compares download times too', () => {
    const files = [f('variance', V, '2027-01-01T20:00:00Z', '2027-01-01T12:00:00Z'), f('onhand', '33222_On Hand Inventory_2027-01-01.xlsx', '2027-01-01T18:00:00Z', '2027-01-01T18:00:00Z')];
    const c = buildReportChecklist({ files, counted: [{ loc: '33222', first_seen: '2027-01-01T18:05:00Z' }], locs: ['33222'], period: '2026-12', now: '2027-01-02T16:00:00Z' });
    expect(c.stores[0].cells.variance.state).toBe('recount');
  });
});

describe('Contributors', () => {
  it('Month-End wins over a newer Current Month', () => {
    expect(run([f('fob-contributors', ME, '2027-01-01T14:30:00Z'), f('fob-contributors', CM, '2027-01-01T20:00:00Z')])['fob-contributors'].at).toBe(Date.parse('2027-01-01T14:30:00Z'));
  });
  it('Current Month still counts when it is the only one', () => {
    expect(run([f('fob-contributors', CM, '2027-01-01T20:00:00Z')])['fob-contributors'].state).toBe('in');
  });
});

describe('reading the time from the file', () => {
  it('reads the creation time a workbook carries, and returns nothing for anything else', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), 'S');
    wb.Props = { CreatedDate: new Date('2027-01-01T14:30:00Z') };
    expect(madeAtFrom(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))).toBe('2027-01-01T14:30:00.000Z');
    expect(madeAtFrom(Buffer.from('store,item\n1,2\n'))).toBe(null);
  });
  it('reads a file again only when it was stored again later', () => {
    const row = { uploaded_at: '2026-12-31T13:17:14Z', made_at: '2026-12-31T13:17:05Z' };
    expect(wasReplaced(row, Date.parse('2026-12-31T18:55:59Z'))).toBe(true);
    expect(wasReplaced({ ...row, made_at: '2026-12-31T18:55:52Z' }, Date.parse('2026-12-31T18:55:59Z'))).toBe(false);
    expect(wasReplaced(row, Date.parse('2026-12-31T13:17:14Z'))).toBe(false);
    expect(wasReplaced(row, undefined)).toBe(false);
  });
  it('the half-hourly job runs it, and a failure there never fails the job', () => {
    const y = readFileSync(process.cwd() + '/.github/workflows/qsrsoft-email-parse.yml', 'utf8');
    expect(y).toMatch(/if: always\(\)\n\s+continue-on-error: true\n\s+run: node scripts\/report-made-at\.mjs/);
  });
});
