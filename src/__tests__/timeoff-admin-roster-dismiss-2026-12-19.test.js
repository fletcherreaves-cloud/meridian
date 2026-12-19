// @ts-nocheck
// 2026-12-19, two owner reports from the same Time Off staging session:
//  1) "molly still does not see them" -- a Time Off super admin whose app role is office_staff read 0 rows from
//     lifelenz_employee_roster (its RLS allows only admin/owner/vp/do, because the table carries pay_rate), so her
//     Users list was nearly empty. The loaders now fall back to the pay-free time_off_roster_directory() function.
//  2) "Brad and Hugh on sync exceptions will not let us dismiss" -- district-level people with no single store
//     (loc null) were saved with loc '' but matched as 'null:Name', so a saved dismissal never cleared the row.
import { describe, it, expect, vi, beforeEach } from 'vitest';

let _tableRows = {};
let _rpcRows = [];
let _rpcCalls = 0;
let _upserted = null;

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

function chainFor(rows) {
  const chain = {
    eq: () => chain, is: () => chain, not: () => chain, limit: () => chain, order: () => chain,
    range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
    then: (resolve) => resolve({ data: rows, error: null }),
  };
  return chain;
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u-1' } } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from: (t) => ({
      select: () => chainFor(_tableRows[t] || []),
      upsert: (row) => { _upserted = row; return Promise.resolve({ error: null }); },
    }),
    rpc: (name) => { _rpcCalls++; return chainFor(name === 'time_off_roster_directory' ? _rpcRows : []); },
    functions: { invoke: async () => ({ data: null, error: null }) },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
  }),
}));

const { loadLifelenzEmployeeRoster, loadLifelenzHireDates, dismissTimeOffException } = await import('../lib/supabase.js');
const { detectSyncExceptions, exceptionDismissKey, exceptionDismissLoc } = await import('../engine/time-off.js');

beforeEach(() => { _tableRows = {}; _rpcRows = []; _rpcCalls = 0; _upserted = null; });

const fnRow = { loc: '0006838', person_key: 'pk-1', full_name: 'Sample Person', job_title_code: 'GM', status: 'active', matched_by: null, hire_date: '2020-01-02' };

describe('Time Off admin roster without pay data', () => {
  it('a caller who can read the roster table keeps the direct read (no function call)', async () => {
    _tableRows.lifelenz_employee_roster = [fnRow];
    const out = await loadLifelenzEmployeeRoster();
    expect(out).toHaveLength(1);
    expect(_rpcCalls).toBe(0);
  });
  it('an empty direct read falls back to time_off_roster_directory()', async () => {
    _rpcRows = [fnRow];
    const out = await loadLifelenzEmployeeRoster();
    expect(_rpcCalls).toBe(1);
    expect(out).toEqual([{ loc: '0006838', personKey: 'pk-1', fullName: 'Sample Person', jobTitleCode: 'GM', status: 'active', matchedBy: null }]);
  });
  it('hire dates use the same fallback', async () => {
    _rpcRows = [fnRow];
    expect(await loadLifelenzHireDates()).toEqual([{ personKey: 'pk-1', hireDate: '2020-01-02' }]);
  });
  it('nobody allowed and nothing returned is still an empty list', async () => {
    expect(await loadLifelenzEmployeeRoster()).toEqual([]);
  });
});

describe('Sync Exceptions dismissals for people with no single store', () => {
  const noStore = { personId: null, personKey: 'District Person', name: 'District Person', loc: null, provenance: 'assignment' };
  const padded = { personId: null, personKey: 'Store Person', name: 'Store Person', loc: '0006838', provenance: 'assignment' };

  it('the key ignores leading zeros and treats null, undefined and empty store the same', () => {
    expect(exceptionDismissLoc(null)).toBe('');
    expect(exceptionDismissLoc('')).toBe('');
    expect(exceptionDismissLoc('0006838')).toBe('6838');
    expect(exceptionDismissKey(null, 'A')).toBe(exceptionDismissKey('', 'A'));
    expect(exceptionDismissKey('0006838', 'A')).toBe(exceptionDismissKey('6838', 'A'));
  });

  it('both rows show before any dismissal', () => {
    const r = detectSyncExceptions({ roster: [noStore, padded], statusChanges: [], dismissals: [] });
    expect(r.newOrEligible.map(x => x.name).sort()).toEqual(['District Person', 'Store Person']);
  });

  it('a dismissal saved the way dismissTimeOffException saves it clears both rows', async () => {
    await dismissTimeOffException({ loc: noStore.loc, candidateKey: noStore.personKey, reason: 'not eligible' });
    const savedNoStore = { loc: _upserted.loc, candidateKey: _upserted.candidate_key, undoneAt: null };
    expect(savedNoStore.loc).toBe('');
    await dismissTimeOffException({ loc: padded.loc, candidateKey: padded.personKey, reason: 'not eligible' });
    const savedPadded = { loc: _upserted.loc, candidateKey: _upserted.candidate_key, undoneAt: null };
    expect(savedPadded.loc).toBe('6838');
    const r = detectSyncExceptions({ roster: [noStore, padded], statusChanges: [], dismissals: [savedNoStore, savedPadded] });
    expect(r.newOrEligible).toEqual([]);
  });

  it('an undone dismissal brings the row back', () => {
    const r = detectSyncExceptions({ roster: [noStore], statusChanges: [], dismissals: [{ loc: '', candidateKey: 'District Person', undoneAt: '2026-12-19T00:00:00Z' }] });
    expect(r.newOrEligible).toHaveLength(1);
  });
});
