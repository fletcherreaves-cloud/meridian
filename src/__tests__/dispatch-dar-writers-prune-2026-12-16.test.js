// @ts-nocheck
// Companion to dispatch-dar-reupload-replace-2026-12-16.test.js: the database writers.
//  - saveDarRows (in-app upload) prunes stale hour slots only after every upsert chunk worked.
//  - qsrsoft-email-parse.mjs's pruneAfterFullWrite prunes a table only when its upsert wrote
//    every row, for both qsr_dar_manual and the dar_rows dual-write.
//  - qsrsoft-mcp-pull.mjs runs when yesterday is missing even inside its 24h cadence, and uses
//    Central business dates. Measured 2026-12-15/16: the GitHub tick landed ~18h late, the 24h
//    gate skipped, and Dec 15 never reached the speed tables until a hand-run.
import { describe, it, expect, vi, beforeEach } from 'vitest';

let _ops = [];
let _upsertError = null;

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => {
      const chain = {
        upsert: (rows, opts) => { _ops.push(['upsert', table, rows.length, opts]); return Promise.resolve({ error: _upsertError }); },
        delete: () => { _ops.push(['delete', table]); return chain; },
        eq: () => chain,
        in: () => chain,
        not: () => Promise.resolve({ error: null, count: 3 }),
        select: () => Promise.resolve({ data: [], error: null }),
      };
      return chain;
    },
    auth: { getSession: () => Promise.resolve({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  }),
}));

const { saveDarRows } = await import('../lib/supabase.js');
const { pruneAfterFullWrite } = await import('../../scripts/qsrsoft-email-parse.mjs');
const { shouldSkipRun, yesterdayMissingPure, pullDatesPure } = await import('../../scripts/qsrsoft-mcp-pull.mjs');
const { centralBusinessDateISO, centralLastClosedBusinessDateISO } = await import('../../scripts/lib/count-window.mjs');

beforeEach(() => { _ops = []; _upsertError = null; });

const day = (loc, date, hours) => hours.map(hour => ({ loc, date: new Date(date + 'T12:00:00Z'), hour, sales: 1 }));

describe('saveDarRows', () => {
  it('upserts, then prunes the store-days it wrote', async () => {
    const r = await saveDarRows(day('3708', '2026-12-15', ['05:00', '06:00']));
    expect(_ops.map(o => o.slice(0, 2))).toEqual([['upsert', 'dar_rows'], ['delete', 'dar_rows']]);
    expect(r).toEqual({ saved: 2, pruned: 3, errors: [] });
  });

  it('does not prune when the upsert failed', async () => {
    _upsertError = { message: 'boom' };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await saveDarRows(day('3708', '2026-12-15', ['05:00']));
    expect(_ops.some(o => o[0] === 'delete')).toBe(false);
    expect(r.saved).toBe(0);
    expect(r.errors).toEqual(['boom']);
  });
});

describe('qsrsoft-email-parse pruneAfterFullWrite', () => {
  const client = () => {
    const deletes = [];
    return { deletes, from: table => { const chain = { delete: () => (deletes.push(table), chain), eq: () => chain, in: () => chain, not: () => Promise.resolve({ error: null, count: 5 }) }; return chain; } };
  };
  const rows = [{ loc: '0003708', date: '2026-12-15', hour: '05:00' }, { loc: '0003708', date: '2026-12-15', hour: '06:00' }];

  it('prunes both tables after full writes', async () => {
    const c = client();
    const out = await pruneAfterFullWrite(c, [{ table: 'qsr_dar_manual', rows, written: 2 }, { table: 'dar_rows', rows, written: 2 }]);
    expect(c.deletes).toEqual(['qsr_dar_manual', 'dar_rows']);
    expect(out.map(o => o.deleted)).toEqual([5, 5]);
  });

  it('skips a table whose upsert wrote fewer rows than expected', async () => {
    const c = client();
    const out = await pruneAfterFullWrite(c, [{ table: 'qsr_dar_manual', rows, written: 2 }, { table: 'dar_rows', rows, written: 1 }]);
    expect(c.deletes).toEqual(['qsr_dar_manual']);
    expect(out[1]).toMatchObject({ table: 'dar_rows', skipped: true, deleted: 0 });
  });
});

describe('qsrsoft-mcp-pull: yesterday missing overrides the 24h gate', () => {
  const stub = rows => ({ from: () => ({ select: () => Promise.resolve({ data: rows, error: null }) }) });
  const recent = new Date(Date.now() - 2 * 3600e3);

  it('runs inside the cadence window when yesterday is missing', async () => {
    expect((await shouldSkipRun(stub([]), recent)).skip).toBe(true);
    const r = await shouldSkipRun(stub([]), recent, { yesterdayMissing: true });
    expect(r).toMatchObject({ skip: false, reason: 'yesterday-missing' });
  });

  it('a pause still wins', async () => {
    const r = await shouldSkipRun(stub([{ key: 'qsrsoft-mcp-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'x' }]), recent, { yesterdayMissing: true });
    expect(r).toMatchObject({ skip: true, reason: 'paused' });
  });

  it('yesterdayMissingPure', () => {
    expect(yesterdayMissingPure({ a: '2026-12-15', b: '2026-12-15' }, '2026-12-15')).toBe(false);
    expect(yesterdayMissingPure({ a: '2026-12-15', b: '2026-12-14' }, '2026-12-15')).toBe(true);
    expect(yesterdayMissingPure({ a: null, b: '2026-12-15' }, '2026-12-15')).toBe(true);
  });

  it('pull window starts at the last closed Central business day', () => {
    expect(pullDatesPure('2026-12-15', 3)).toEqual(['2026-12-15', '2026-12-14', '2026-12-13']);
  });
});

describe('Central business date (4am cutover)', () => {
  it.each([
    ['2026-12-16T04:54:00Z', '2026-12-15', '2026-12-14'], // 10:54 PM CST Dec 15: the late tick
    ['2026-12-16T09:59:00Z', '2026-12-15', '2026-12-14'], // 3:59 AM CST
    ['2026-12-16T10:01:00Z', '2026-12-16', '2026-12-15'], // 4:01 AM CST
    ['2026-07-01T08:59:00Z', '2026-06-30', '2026-06-29'], // 3:59 AM CDT
    ['2026-07-01T09:01:00Z', '2026-07-01', '2026-06-30'],
    ['2026-03-08T09:30:00Z', '2026-03-08', '2026-03-07'], // DST start, 4:30 AM CDT
    ['2026-03-08T08:30:00Z', '2026-03-07', '2026-03-06'], // 2:30 AM local
    ['2026-11-01T09:30:00Z', '2026-10-31', '2026-10-30'], // DST end, 3:30 AM CST
    ['2027-01-01T05:00:00Z', '2026-12-31', '2026-12-30'],
  ])('%s', (iso, bd, closed) => {
    expect(centralBusinessDateISO(new Date(iso))).toBe(bd);
    expect(centralLastClosedBusinessDateISO(new Date(iso))).toBe(closed);
  });
});
