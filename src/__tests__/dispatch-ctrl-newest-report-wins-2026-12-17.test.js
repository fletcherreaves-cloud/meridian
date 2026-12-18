// @ts-nocheck
// Newest Operations Report wins (2026-12-17). Later uploads of an overlapping period carry punch corrections, so an OLDER report
// processed later (backfill re-run, out-of-order email processing, stale manual upload) must not overwrite corrected numbers in
// ctrl_rows. Each row records report_asof_date; an incoming row is skipped when the stored one is strictly newer; the same date
// overwrites; a null in a newer report never blanks a stored value for the three new columns. Synthetic data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dropStaleRows, loadStoredAsof, groupByKeySet } from '../engine/report-asof.js';

describe('dropStaleRows', () => {
  const rows = [{ loc: '9001', date: '2026-12-05', v: 1 }];
  const stored = (a) => new Map([['9001|2026-12-05', a]]);
  it('a NEWER report overwrites (stored older)', () => expect(dropStaleRows(rows, stored('2026-12-10'), '2026-12-16').keep).toHaveLength(1));
  it('an OLDER report is ignored (stored newer)', () => {
    const r = dropStaleRows(rows, stored('2026-12-16'), '2026-12-10');
    expect(r.keep).toHaveLength(0); expect(r.skipped).toHaveLength(1);
  });
  it('a same-date re-upload overwrites', () => expect(dropStaleRows(rows, stored('2026-12-16'), '2026-12-16').keep).toHaveLength(1));
  it('a stored NULL (pre-column row) never blocks, and an unseen day is written', () => {
    expect(dropStaleRows(rows, stored(null), '2026-12-10').keep).toHaveLength(1);
    expect(dropStaleRows(rows, new Map(), '2026-12-10').keep).toHaveLength(1);
  });
  it('padded and unpadded loc resolve to the same stored row', () => {
    expect(dropStaleRows([{ loc: '0009001', date: '2026-12-05' }], stored('2026-12-16'), '2026-12-10').skipped).toHaveLength(1);
  });
});

describe('groupByKeySet (a row omitting a column is never batched beside rows that carry it)', () => {
  it('splits by key set; uniform input stays one group', () => {
    expect(groupByKeySet([{ a: 1, b: 2 }, { a: 3, b: 4 }])).toHaveLength(1);
    const g = groupByKeySet([{ a: 1, b: 2 }, { a: 3 }]);
    expect(g).toHaveLength(2);
  });
});

describe('loadStoredAsof (the handler/backfill read)', () => {
  it('reads one ranged query and keys by loc|date', async () => {
    const calls = [];
    const chain = { select: () => chain, gte: (c, v) => (calls.push(['gte', v]), chain), lte: (c, v) => (calls.push(['lte', v]), chain), order: () => chain,
      range: () => Promise.resolve({ data: [{ loc: '9001', date: '2026-12-05', report_asof_date: '2026-12-16' }], error: null }) };
    const m = await loadStoredAsof({ from: () => chain }, [{ loc: '9001', date: '2026-12-05' }, { loc: '9002', date: '2026-12-07' }]);
    expect(m.get('9001|2026-12-05')).toBe('2026-12-16');
    expect(calls).toEqual([['gte', '2026-12-05'], ['lte', '2026-12-07']]);
  });
});

describe('the ops_report handler really applies the guard (reverting the wiring fails this)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../scripts/qsrsoft-email-parse.mjs'), 'utf8');
  it('stamps the report date, drops stale rows, and batches per key set', () => {
    expect(src).toMatch(/newestReportWins: true/);
    expect(src).toMatch(/newestReportRows\(sb, w\.table, sideRows, asof\)/);   // same shared call for every side-write table
    expect(src).toMatch(/for \(const group of groupByKeySet\(clean\)\)/);
    expect(src).toMatch(/report_asof_date: String\(asof\)\.slice\(0, 10\)/);
  });
});

// ── client saveCtrlRows, the real function against a fake Postgrest client ────────────────────────────────────────────────
const __db = { stored: [], upserts: [] };
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from(table) {
      const chain = {};
      for (const m of ['select', 'gte', 'lte', 'order', 'eq', 'in', 'limit']) chain[m] = () => chain;
      chain.range = () => Promise.resolve({ data: __db.stored, error: null });
      chain.upsert = (rows) => { __db.upserts.push({ table, rows }); return Promise.resolve({ error: null }); };
      return chain;
    },
  }),
}));
let saveCtrlRows;
beforeEach(async () => {
  vi.resetModules(); __db.stored = []; __db.upserts = [];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ saveCtrlRows } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const today = () => new Date().toISOString().slice(0, 10);
const day = (n) => new Date(2026, 11, n, 12);

describe('saveCtrlRows: newest report wins', () => {
  it('stamps report_asof_date and writes when nothing newer is stored', async () => {
    __db.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2000-01-01' }];
    const r = await saveCtrlRows([{ loc: '9001', date: day(5), otHrs: 3, tRedAAmt: 20, crewLaborDollar: 2000 }]);
    expect(r.saved).toBe(1);
    expect(__db.upserts[0].rows[0]).toMatchObject({ loc: '9001', report_asof_date: today(), t_red_a_amt: 20, crew_labor_dollars: 2000 });
  });
  it('same-date re-upload overwrites', async () => {
    __db.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: today() }];
    expect((await saveCtrlRows([{ loc: '9001', date: day(5), otHrs: 3 }])).saved).toBe(1);
  });
  it('an upload older than the stored report is skipped, other days still written', async () => {
    __db.stored = [{ loc: '9001', date: '2026-12-05', report_asof_date: '2999-01-01' }];
    const r = await saveCtrlRows([{ loc: '9001', date: day(5), otHrs: 3 }, { loc: '9001', date: day(6), otHrs: 1 }]);
    expect(r.saved).toBe(1);
    expect(__db.upserts.flatMap(u => u.rows).map(x => x.date)).toEqual(['2026-12-06']);
  });
  it('a null in the newer report never blanks a stored value: the key is omitted and batched separately', async () => {
    const r = await saveCtrlRows([{ loc: '9001', date: day(5), crewLaborDollar: 2000 }, { loc: '9002', date: day(5), crewLaborDollar: null }]);
    expect(r.saved).toBe(2);
    expect(__db.upserts).toHaveLength(2);
    const noCrew = __db.upserts.flatMap(u => u.rows).find(x => x.loc === '9002');
    expect('crew_labor_dollars' in noCrew).toBe(false);
    expect(__db.upserts.find(u => u.rows.some(x => x.loc === '9002')).rows.every(x => !('crew_labor_dollars' in x))).toBe(true);
  });
});
