// @vitest-environment happy-dom
// @ts-nocheck
// Dec 15 2026: Meridian's dar_rows held Dec 15 sales only through the 9 AM hour (about a
// sixth of MyQSRSoft's day total). Measured cause: App.js handleFiles saved only DAR rows whose
// loc|date|hour key was NEW to the loaded data. The 8:59 AM partial export had already saved
// 24 hourly keys per store (mostly $0), so the full file re-uploaded the next morning carried
// the same keys and saved nothing. Separately, quarter-hour and hourly exports of one store-day
// both stayed loaded and both stayed in dar_rows, so Dec 12-14 summed to ~1.75x.
//
// Fix: a DAR file replaces each store-day it covers as a set (src/utils/dar-replace.js), in
// mergeDS (in memory) and in both database writers; App.js now saves the rows parsed in this
// batch by object identity, not by key novelty.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import { buildDS, mergeDS } from '../engine/pipeline.js';
import { ensureParsersXLSXReady } from '../parsers/index.js';
import { replaceDarStoreDays, freshDarRows, darPrunePlan, postgrestInList, pruneDarStaleHours, darStoreDayKey } from '../utils/dar-replace.js';

await ensureParsersXLSXReady();
const HERE = dirname(fileURLToPath(import.meta.url));

// rows: [loc, hour, sales]
function darWb(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'],
    ...rows.map(([loc, hour]) => [loc, hour, 200, 185, 40, 27]),
  ]), 'Service');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Loc', 'End Time', 'All Net Sales', 'STW GC', 'All Net Avg Check'],
    ...rows.map(([loc, hour, sales]) => [loc, hour, sales, 10, 7]),
  ]), 'Sales');
  return wb;
}
const hours24 = Array.from({ length: 24 }, (_, i) => String(i + 5).padStart(2, '0') + ':00');
const quarterHours = Array.from({ length: 96 }, (_, i) => {
  const m = (i + 1) * 15 + 4 * 60; // 04:15 .. 28:00
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
});
const sum = rows => rows.reduce((a, r) => a + (r.sales || 0), 0);
const ymd = r => r.date.toISOString().slice(0, 10);

// The exact filter App.js used before 2026-12-16, kept here as the reproduction.
function oldNewDarRows(prevRows, nowRows) {
  const _toDs = r => r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10);
  const keys = new Set((prevRows || []).map(r => r.loc + '|' + _toDs(r) + '|' + (r.hour || '')));
  return (nowRows || []).filter(r => !keys.has(r.loc + '|' + _toDs(r) + '|' + (r.hour || '')));
}

// handleFiles in miniature: snapshot before the batch, merge each file, pick what to save.
function uploadBatch(ds, files, pick) {
  const prevRows = [...(ds.darRows || [])];
  const prevSet = new Set(ds.darRows || []);
  let cur = ds;
  for (const [wb, name] of files) cur = mergeDS(cur, wb, 'dar', name);
  return { ds: cur, toSave: pick === 'old' ? oldNewDarRows(prevRows, cur.darRows) : freshDarRows(cur.darRows, prevSet) };
}

describe('Dec 15: a fuller re-upload of a day already loaded is saved', () => {
  const partial = darWb(hours24.map((h, i) => ['3708', h, i < 4 ? 500 : 0]));      // 8:59 AM: 4 hours of sales
  const full = darWb(hours24.map((h, i) => ['3708', h, i < 19 ? 540 : 0]));        // next morning: whole day

  it('the old key filter saves 0 rows for the full file (the bug)', () => {
    const first = uploadBatch(buildDS([]), [[partial, 'Daily_Activity_Report_2026-12-15_1.xlsx']], 'old');
    expect(first.toSave).toHaveLength(24);
    const second = uploadBatch(first.ds, [[full, 'Daily_Activity_Report_2026-12-15_2.xlsx']], 'old');
    expect(second.toSave).toHaveLength(0); // exactly what happened live
  });

  it('the new rule saves all 24 rows of the full file, with the full-day sales', () => {
    const first = uploadBatch(buildDS([]), [[partial, 'Daily_Activity_Report_2026-12-15_1.xlsx']]);
    const second = uploadBatch(first.ds, [[full, 'Daily_Activity_Report_2026-12-15_2.xlsx']]);
    expect(second.toSave).toHaveLength(24);
    expect(sum(second.toSave)).toBe(19 * 540);
    // In memory too: one set of rows for the store-day, the newest file's.
    const day = second.ds.darRows.filter(r => r.loc === '3708' && ymd(r) === '2026-12-15');
    expect(day).toHaveLength(24);
    expect(sum(day)).toBe(19 * 540);
  });

  it('App.js calls the new helper with the pre-batch row set (call site, not just the helper)', () => {
    const src = readFileSync(join(HERE, '../app/App.js'), 'utf8');
    expect(src).toContain('freshDarRows(currentDS.darRows,_prevDarRowSet)');
    expect(src).toContain('new Set(currentDS.darRows||[])');
    expect(src).not.toMatch(/_prevDarKeys/);
    // The saved set is what goes to saveDarRows.
    expect(src).toMatch(/saveDarRows\s*\(\s*newDarRows\s*\)/);
  });
});

describe('a quarter-hour and an hourly file for one store-day do not stack', () => {
  it('the newest file replaces the store-day; other store-days are left alone', () => {
    let ds = buildDS([]);
    ds = mergeDS(ds, darWb(quarterHours.map(h => ['3708', h, 100])), 'dar', 'Daily_Activity_Report_2026-12-13_1.xlsx');
    ds = mergeDS(ds, darWb(hours24.map(h => ['3708', h, 100])), 'dar', 'Daily_Activity_Report_2026-12-12_1.xlsx');
    const before = ds.darRows;
    ds = mergeDS(ds, darWb(hours24.map(h => ['3708', h, 400])), 'dar', 'Daily_Activity_Report_2026-12-13_2.xlsx');
    const d13 = ds.darRows.filter(r => ymd(r) === '2026-12-13');
    const d12 = ds.darRows.filter(r => ymd(r) === '2026-12-12');
    expect(d13).toHaveLength(24);
    expect(sum(d13)).toBe(24 * 400);
    expect(d12).toHaveLength(24);
    expect(before).toHaveLength(96 + 24); // the earlier array was not mutated
  });

  it('replaceDarStoreDays matches padded and unpadded locs as one store', () => {
    const d = new Date('2026-12-14T12:00:00Z');
    const out = replaceDarStoreDays([{ loc: '0003708', date: d, hour: '06:00' }, { loc: '5183', date: d, hour: '06:00' }], [{ loc: '3708', date: d, hour: '07:00' }]);
    expect(out.map(darStoreDayKey)).toEqual(['5183|2026-12-14', '3708|2026-12-14']);
  });
});

describe('database prune: remove hour slots the new file does not carry', () => {
  const rows = [
    ...hours24.map(h => ({ loc: '3708', date: '2026-12-13', hour: h })),
    ...hours24.map(h => ({ loc: '5183', date: '2026-12-13', hour: h })),
    { loc: '3708', date: '2026-12-14', hour: '06:00' },
  ];

  it('groups store-days with the same hour set into one delete', () => {
    const plan = darPrunePlan(rows);
    expect(plan).toHaveLength(2);
    expect(plan[0]).toEqual({ date: '2026-12-13', hours: [...hours24].sort(), locs: ['3708', '5183'] });
    expect(plan[1]).toEqual({ date: '2026-12-14', hours: ['06:00'], locs: ['3708'] });
  });

  it('quotes hour values for PostgREST', () => {
    expect(postgrestInList(['05:00', '06:00'])).toBe('("05:00","06:00")');
  });

  it('issues delete().eq(date).in(loc).not(hour in ...) per group and sums counts', async () => {
    const calls = [];
    const client = { from: table => {
      const c = { table, ops: [] };
      calls.push(c);
      const chain = {
        delete: o => (c.ops.push(['delete', o]), chain),
        eq: (k, v) => (c.ops.push(['eq', k, v]), chain),
        in: (k, v) => (c.ops.push(['in', k, v]), chain),
        not: (k, op, v) => (c.ops.push(['not', k, op, v]), Promise.resolve({ error: null, count: 72 })),
      };
      return chain;
    } };
    const r = await pruneDarStaleHours(client, 'dar_rows', rows);
    expect(r).toEqual({ deleted: 144, errors: [] });
    expect(calls[0].ops).toEqual([
      ['delete', { count: 'exact' }],
      ['eq', 'date', '2026-12-13'],
      ['in', 'loc', ['3708', '5183']],
      ['not', 'hour', 'in', postgrestInList([...hours24].sort())],
    ]);
  });
});
