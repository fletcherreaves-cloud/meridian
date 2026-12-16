// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797374900001 (2026-12-16): a re-uploaded fuller DAR for an already-saved day was
// silently skipped (App.js key-diff filter), and a quarter-hour file + an hourly file for the
// same store-day stacked (per-key upsert). Also card req-1797337500005 (district-total rows).
// Everything runs through the REAL writers: App.js's upload wiring (source guard + the exact
// helpers it calls over real parseDARData/mergeDS output), supabase.js's saveDarRows, and
// qsrsoft-email-parse.mjs's writeDarManual -- against an in-memory supabase-js fake that honours
// upsert / delete().eq().not('in') like PostgREST.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';

const tables = {};
const keyOf = r => `${r.loc}|${r.date}|${r.hour}`;
function makeBuilder(table) {
  tables[table] ??= new Map();
  const T = tables[table];
  let mode = null, filt = [], notIn = null;
  const b = {
    upsert: (rows) => { for (const r of rows) T.set(keyOf(r), { ...r }); return Promise.resolve({ error: null }); },
    delete: () => { mode = 'delete'; return b; },
    eq: (c, v) => { filt.push([c, v]); return b; },
    not: (c, op, v) => { notIn = { c, set: new Set([...v.matchAll(/"([^"]*)"/g)].map(m => m[1])) }; return b; },
    then: (resolve) => {
      let count = 0;
      for (const [k, r] of [...T]) {
        if (filt.every(([c, v]) => r[c] === v) && (!notIn || !notIn.set.has(r[notIn.c]))) { T.delete(k); count++; }
      }
      resolve({ error: null, count });
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => makeBuilder(t) }) }));

const here = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(here, '..', '..', p), 'utf8');

let sup, parsers, pipeline, rep, mail;
beforeEach(async () => {
  for (const k of Object.keys(tables)) delete tables[k];
  vi.resetModules();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake-service-key');
  sup = await import('../lib/supabase.js');
  parsers = await import('../parsers/index.js');
  await parsers.ensureParsersXLSXReady();
  pipeline = await import('../engine/pipeline.js');
  rep = await import('../lib/dar-replace.js');
  mail = await import('../../scripts/qsrsoft-email-parse.mjs');
});
afterEach(() => { vi.unstubAllEnvs(); });

const wbOf = (svc, sal) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(svc), 'Service');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sal), 'Sales');
  return wb;
};
// A DAR workbook for one store-day with the given end-time slots, each worth `perSlot` sales.
const darWb = (slots, perSlot, loc = '3708', extra = []) => wbOf(
  [['Loc', 'End Time', 'OEPE', 'OEPE W/O Parked', 'R2P', 'Avg CTP'], ...[...slots.map(h => [loc, h]), ...extra].map(([l, h]) => [l ?? loc, h ?? l, 200, 190, 40, 28])],
  [['Loc', 'End Time', 'Prod Net Sales', 'STW GC', 'Prod Avg Check'], ...[...slots.map(h => [loc, h]), ...extra].map(([l, h]) => [l ?? loc, h ?? l, perSlot, 10, 7])],
);
const HOURLY = Array.from({ length: 24 }, (_, i) => String((i + 5) % 24).padStart(2, '0') + ':00');
const QUARTER = Array.from({ length: 96 }, (_, i) => { const m = (5 * 60 + i * 15); const h = Math.floor(m / 60) % 24, mm = m % 60; return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'); });
const FN = 'Daily_Activity_Report_2026-12-15_1.xlsx';
const sum = t => [...tables[t].values()].reduce((a, r) => a + (+r.sales || 0), 0);

describe('DONE WHEN 4 -- App.js upload saves every row of a re-uploaded DAR (no key diff)', () => {
  it('App.js no longer filters the save by already-loaded keys', () => {
    const app = read('src/app/App.js');
    expect(app).not.toMatch(/_prevDarKeys/);
    expect(app).not.toMatch(/newDarRows/);
    expect(app).toMatch(/persistFreshDarFiles\(_freshDarFiles,saveDarRows\)/);
  });

  it('partial then fuller file with the SAME keys: every row of the fuller file is handed to the writer', () => {
    // Exactly what handleFiles does around mergeDS, with the real parser + merge.
    let ds = pipeline.buildDS([]);
    const upload = (wb) => { const before = (ds.darRows || []).length; ds = pipeline.mergeDS(ds, wb, 'dar', FN); return rep.freshDarRows(before, ds); };
    const partial = upload(darWb(HOURLY.slice(0, 5), 100));
    expect(partial).toHaveLength(5);
    const full = upload(darWb(HOURLY, 100)); // 24 rows; the first 5 keys already exist in ds
    expect(full).toHaveLength(24);
    // The retired filter: keep only rows whose loc|date|hour key was already loaded -> drops 5 of 24
    // (and, for a same-slot re-upload of the whole day, ALL of them -- the Dec 15 incident).
    const prevKeys = new Set(partial.map(r => r.loc + '|' + r.date.toISOString().slice(0, 10) + '|' + r.hour));
    const oldFilter = full.filter(r => !prevKeys.has(r.loc + '|' + r.date.toISOString().slice(0, 10) + '|' + r.hour));
    expect(oldFilter.length).toBeLessThan(full.length);
  });

  it('end to end through persistFreshDarFiles + saveDarRows: Dec 15 partial then full file ends with the full day', async () => {
    let ds = pipeline.buildDS([]);
    const files = [];
    const upload = (wb) => { const before = ds.darRows.length; ds = pipeline.mergeDS(ds, wb, 'dar', FN); files.push(rep.freshDarRows(before, ds)); };
    upload(darWb(HOURLY.slice(0, 5), 10)); // partial: 5 slots x 10
    await rep.persistFreshDarFiles(files, sup.saveDarRows);
    expect(tables.dar_rows.size).toBe(5);
    files.length = 0;
    upload(darWb(HOURLY, 10)); // full: same first 5 keys + 19 more
    await rep.persistFreshDarFiles(files, sup.saveDarRows);
    expect(tables.dar_rows.size).toBe(24);
    expect(sum('dar_rows')).toBe(240);
    // dar_rows stays unpadded, qsr_dar_manual padded
    expect([...tables.dar_rows.values()].every(r => r.loc === '3708')).toBe(true);
    expect([...tables.qsr_dar_manual.values()].every(r => r.loc === '0003708')).toBe(true);
    expect(tables.qsr_dar_manual.size).toBe(24);
  });
});

describe('DONE WHEN 5 -- quarter-hour file then hourly file leaves only the hourly rows', () => {
  it('in-app writer (saveDarRows): both tables', async () => {
    const parse = (slots, per) => parsers.parseDARData(darWb(slots, per), new Date('2026-12-14T12:00:00'));
    await sup.saveDarRows(parse(QUARTER, 2));
    expect(tables.dar_rows.size).toBe(96);
    await sup.saveDarRows(parse(HOURLY, 8)); // hourly totals: 24 x 8 = 192 = 96 x 2
    for (const t of ['dar_rows', 'qsr_dar_manual']) {
      expect(tables[t].size).toBe(24);
      expect([...tables[t].values()].every(r => /:00$/.test(r.hour))).toBe(true);
      expect(sum(t)).toBe(192);
    }
  });

  it('email-parse handler (writeDarManual): quarter then hourly, and keeps each table\'s loc convention', async () => {
    const mapped = (slots, per) => parsers.parseDARData(darWb(slots, per), new Date('2026-12-14T12:00:00')).map(mail.mapDarManual);
    const client = { from: t => makeBuilder(t) };
    const a = await mail.writeDarManual(client, mapped(QUARTER, 2));
    expect(a).toMatchObject({ manual: 96, dar: 96 });
    const b = await mail.writeDarManual(client, mapped(HOURLY, 8));
    expect(b).toMatchObject({ manual: 24, dar: 24, pruned: 144 });
    for (const t of ['dar_rows', 'qsr_dar_manual']) {
      expect(tables[t].size).toBe(24);
      expect(sum(t)).toBe(192);
    }
    expect([...tables.dar_rows.values()].every(r => r.loc === '3708')).toBe(true);
    expect([...tables.qsr_dar_manual.values()].every(r => r.loc === '0003708')).toBe(true);
  });

  it('a partial file followed by a full file ends with the full file only; other store-days are untouched', async () => {
    const client = { from: t => makeBuilder(t) };
    const m = (loc, date, slots, per) => parsers.parseDARData(darWb(slots, per, loc), new Date(date + 'T12:00:00')).map(mail.mapDarManual);
    await mail.writeDarManual(client, [...m('3708', '2026-12-15', HOURLY.slice(0, 5), 10), ...m('5985', '2026-12-15', HOURLY, 7), ...m('3708', '2026-12-14', HOURLY, 9)]);
    await mail.writeDarManual(client, m('3708', '2026-12-15', HOURLY, 10));
    const rows = [...tables.dar_rows.values()];
    expect(rows.filter(r => r.loc === '3708' && r.date === '2026-12-15')).toHaveLength(24);
    expect(rows.filter(r => r.loc === '5985')).toHaveLength(24);       // other store, same day: untouched
    expect(rows.filter(r => r.date === '2026-12-14')).toHaveLength(24); // same store, other day: untouched
  });

  it('a failed insert never prunes (the old day survives)', async () => {
    const good = { from: t => makeBuilder(t) };
    const m = (slots, per) => parsers.parseDARData(darWb(slots, per), new Date('2026-12-14T12:00:00')).map(mail.mapDarManual);
    await mail.writeDarManual(good, m(QUARTER, 2));
    const bad = { from: t => { const b = makeBuilder(t); b.upsert = () => Promise.resolve({ error: { message: 'boom' } }); return b; } };
    const r = await mail.writeDarManual(bad, m(HOURLY, 8));
    expect(r.pruned).toBe(0);
    expect(tables.dar_rows.size).toBe(96);
  });
});

describe('review fixes', () => {
  it('in-app path writes oepe_pk and check_avg non-null into qsr_dar_manual (and dar_rows)', async () => {
    const rows = parsers.parseDARData(darWb(HOURLY.slice(0, 3), 10), new Date('2026-12-14T12:00:00'));
    expect(rows[0].oepePk).toBe(190);
    const r = await sup.saveDarRows(rows);
    expect(r.manualErrors).toEqual([]);
    for (const t of ['dar_rows', 'qsr_dar_manual']) {
      expect(tables[t].size).toBe(3);
      for (const x of tables[t].values()) { expect(x.oepe_pk).toBe(190); expect(x.check_avg).toBe(7); expect(x.r2p).toBe(40); expect(x.ctp).toBe(28); }
    }
  });
  it('a qsr_dar_manual failure is returned as manualErrors without failing the dar_rows save', async () => {
    sup.supabase.from = t => { const b = makeBuilder(t); if (t === 'qsr_dar_manual') b.upsert = () => Promise.resolve({ error: { message: 'denied' } }); return b; };
    const r = await sup.saveDarRows(parsers.parseDARData(darWb(HOURLY.slice(0, 3), 10), new Date('2026-12-14T12:00:00')));
    expect(r.errors).toEqual([]);
    expect(r.saved).toBe(3);
    expect(r.manualErrors.length).toBe(1);
    expect(tables.dar_rows.size).toBe(3);
  });
  it('writeDarManual reports errors when either table fails', async () => {
    const bad = { from: t => { const b = makeBuilder(t); if (t === 'dar_rows') b.upsert = () => Promise.resolve({ error: { message: 'x' } }); return b; } };
    const r = await mail.writeDarManual(bad, parsers.parseDARData(darWb(HOURLY.slice(0, 2), 5), new Date('2026-12-14T12:00:00')).map(mail.mapDarManual));
    expect(r.errors.length).toBe(1);
  });
  it('main() counts a write error as a failed file and sets a non-zero exit code', () => {
    const src = read('scripts/qsrsoft-email-parse.mjs');
    expect(src).toMatch(/darWrite && darWrite\.errors\.length\) \{ failed\+\+; process\.exitCode = 1;/);
  });
});

describe('req-1797337500005 -- district-total rows never reach the tables', () => {
  it('parseDARData drops loc 0 / Total rows', () => {
    const wb = darWb(HOURLY.slice(0, 2), 5, '3708', [['0', '06:00'], ['Total', '06:00']]);
    const rows = parsers.parseDARData(wb, new Date('2026-12-14T12:00:00'));
    expect(rows.map(r => r.loc)).toEqual(['3708', '3708']);
  });
  it('both writers also refuse them at the write boundary', async () => {
    const bad = [{ loc: '0', date: '2026-12-14', hour: '06:00', sales: 9 }, { loc: 'Total', date: '2026-12-14', hour: '06:00', sales: 9 }, { loc: '0000000', date: '2026-12-14', hour: '06:00', sales: 9 }];
    await sup.saveDarRows(bad);
    expect(tables.dar_rows?.size || 0).toBe(0);
    await mail.writeDarManual({ from: t => makeBuilder(t) }, bad.map(r => ({ ...r, oepe: null })));
    expect(tables.dar_rows?.size || 0).toBe(0);
    expect(tables.qsr_dar_manual?.size || 0).toBe(0);
  });
});
