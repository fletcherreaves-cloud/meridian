// @ts-nocheck
// 2026-12-16: the LifeLenz sync reported success while store 0033704's roster saved 0 of 61 rows -- two roster rows resolved to the same
// (loc, person_key), and one Postgres upsert cannot touch a row twice, so the whole store's batch (and its contact batch) was rejected and
// its job codes stayed stale. dedupeRosterRows keeps one row per person before either upsert.
import { describe, it, expect, vi } from 'vitest';
import { dedupeRosterRows, upsertEmployeeRoster } from '../../scripts/lifelenz-pull.mjs';

const row = (o) => ({ loc: '0033704', personKey: 'pk1', fullName: 'A B', jobTitleCode: '00650', hireDate: '2024-01-01', status: 'Active', matchedBy: null, ...o });

describe('dedupeRosterRows', () => {
  it('collapses two rows sharing a person_key to one, and leaves distinct people alone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = dedupeRosterRows([row({}), row({ jobTitleCode: '00647' }), row({ personKey: 'pk2' })]);
    expect(out.map(r => r.personKey).sort()).toEqual(['pk1', 'pk2']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('prefers an Active row over a terminated one', () => {
    const out = dedupeRosterRows([row({ status: 'Terminated', jobTitleCode: '00650', hireDate: '2026-01-01' }), row({ status: 'Active', jobTitleCode: '10002', hireDate: '2020-01-01' })]);
    expect(out).toHaveLength(1);
    expect(out[0].jobTitleCode).toBe('10002');
  });
  it('prefers a clean name match over a job-code-assisted one, then the later hire date', () => {
    expect(dedupeRosterRows([row({ matchedBy: 'job_code', jobTitleCode: 'X' }), row({ matchedBy: null, jobTitleCode: 'Y' })])[0].jobTitleCode).toBe('Y');
    expect(dedupeRosterRows([row({ hireDate: '2020-01-01', jobTitleCode: 'OLD' }), row({ hireDate: '2025-06-01', jobTitleCode: 'NEW' })])[0].jobTitleCode).toBe('NEW');
  });
  it('is a no-op (and silent) when every row is unique', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rows = [row({ personKey: 'a' }), row({ personKey: 'b' })];
    expect(dedupeRosterRows(rows)).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it('keys per store: the same person_key at two different stores is two rows, not a collision', () => {
    expect(dedupeRosterRows([row({ loc: '0033704' }), row({ loc: '0006972' })])).toHaveLength(2);
  });
});

describe('upsertEmployeeRoster (call site)', () => {
  it('does not throw on a batch holding a duplicate person_key (it is collapsed before the upsert)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // the module-level supabase client is null under test -> the function would throw on .from if it got past dedupe with rows; it must
    // return early on an empty list and otherwise reach the client, so assert the dedupe happened via the warning on the way in.
    await upsertEmployeeRoster([row({}), row({ jobTitleCode: '00647' })]).catch(() => {});
    expect(warn.mock.calls.some(c => String(c[0]).includes('shared a person_key'))).toBe(true);
    warn.mockRestore();
  });
});

describe('parseEmployeeRosterCSV: above-store people stay out of another store\'s roster', () => {
  // synthetic rows only (no real people): store report 0033704 containing one person homed at 0044689
  const csv = [
    '"","","","",Store,0033704',
    'Home Store NSN,First Name,Last Name,Hire Date,Restaurant Start Date,Primary JTC,Pay Rate,Status,Termination Date,Termination Reason',
    '0033704,Alex,Local,2024-01-01,2024-01-01,00650,10.0,Active,,',
    '0044689,Casey,Aboveshop,2026-01-08,2026-01-20,00846,0.0,Active,,',
    '33704,Sam,Unpadded,2023-05-05,2023-05-05,00648,11.0,Active,,',
    ',Pat,Nohome,2022-02-02,2022-02-02,00647,12.0,Active,,',
  ].join('\n');
  it('drops a row whose Home Store NSN is a different store, keeps same-store (padded or not) and blank-home rows', async () => {
    const { parseEmployeeRosterCSV } = await import('../../scripts/lifelenz-pull.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const rows = parseEmployeeRosterCSV(csv);
    expect(rows.map(r => r.firstName).sort()).toEqual(['Alex', 'Pat', 'Sam']);
    expect(rows.every(r => r.loc === '0033704')).toBe(true);
    expect(log.mock.calls.some(c => String(c[0]).includes('skipped 1 row(s) homed at a different store'))).toBe(true);
    log.mockRestore();
  });
});
