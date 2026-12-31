// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { newestOnHandRows } from '../engine/report-asof.js';

const fakeSb = (stored, error = null) => ({ from: () => { const q = { _f: {}, select: () => q, order: () => q, eq: (k, v) => { q._f[k] = v; return q; },
  range: async (a, b) => ({ data: error ? null : stored.filter(r => r.loc === q._f.loc && r.period === q._f.period).slice(a, b + 1), error }) }; return q; } });
const row = (wrin, o = {}) => ({ loc: '0003708', period: '2026-12', wrin, total_units: 1, updated_at: 'run-time', ...o });
const DAY1 = '2026-12-30T13:00:00.000Z', DAY2 = '2026-12-31T13:00:00.000Z';

describe('On Hand rows carry their report\'s own upload time and the newest report wins', () => {
  it('stamps with the upload time, not the time of the run', async () => {
    const { keep, skipped } = await newestOnHandRows(fakeSb([]), [row('a'), row('b')], DAY2);
    expect(keep.map(r => r.updated_at)).toEqual([DAY2, DAY2]);
    expect(skipped).toEqual([]);
  });
  it('an older file replayed later never overwrites a newer count, but still writes items only it has', async () => {
    const sb = fakeSb([row('a', { updated_at: '2026-12-31T13:00:00+00:00' }), row('gone', { updated_at: DAY1 })]);
    const { keep, skipped } = await newestOnHandRows(sb, [row('a'), row('gone'), row('new')], DAY1);
    expect(skipped.map(r => r.wrin)).toEqual(['a']);
    expect(keep.map(r => r.wrin)).toEqual(['gone', 'new']);
  });
  it('the same report again is not skipped', async () => {
    const { keep } = await newestOnHandRows(fakeSb([row('a', { updated_at: DAY2 })]), [row('a')], DAY2);
    expect(keep).toHaveLength(1);
  });
  it('another store or month never blocks a row, and a store with over a thousand items is read in full', async () => {
    const many = Array.from({ length: 1500 }, (_, i) => row('w' + i, { updated_at: DAY2 }));
    const sb = fakeSb([...many, row('x', { loc: '0005985', updated_at: DAY2 }), row('x', { period: '2026-11', updated_at: DAY2 })]);
    const { keep, skipped } = await newestOnHandRows(sb, [row('x'), row('w1400')], DAY1);
    expect(keep.map(r => r.wrin)).toEqual(['x']); expect(skipped.map(r => r.wrin)).toEqual(['w1400']);
  });
  it('a failed read stops the write; a missing upload time leaves rows as they were', async () => {
    await expect(newestOnHandRows(fakeSb([], { message: 'boom' }), [row('a')], DAY1)).rejects.toThrow(/boom/);
    expect((await newestOnHandRows(fakeSb([]), [row('a')], null)).keep[0].updated_at).toBe('run-time');
  });
  it('the email job uses it before writing', () => {
    const src = readFileSync(new URL('../../scripts/qsrsoft-email-parse.mjs', import.meta.url), 'utf8');
    const i = src.indexOf('await newestOnHandRows(sb, rows, p.uploaded_at)'), j = src.indexOf('await upsertRows(h.table, rows');
    expect(i).toBeGreaterThan(0); expect(j).toBeGreaterThan(i);
  });
});
