// @ts-nocheck
// Readiness audit B4 (2026-12-19): a request with no balance row for the START DATE's year used to be
// accepted as pending and then fail at approval ("No vacation balance on file"). The form now says so
// and won't send it. balanceForRequest is the shared definition; the source checks below make sure the
// request form actually calls it (a revert of the wiring would pass the unit tests alone).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { balanceForRequest } from '../engine/time-off.js';

const bal = (bucket, year, extra = {}) => ({ personId: 'p1', bucket, year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0, ...extra });

describe('balanceForRequest', () => {
  it('reads the row for the start date\'s year, not today\'s year (a Dec-2026 request for Jan 2027 needs a 2027 row)', () => {
    const balances = [bal('vacation', 2026)];
    const r = balanceForRequest({ balances, personId: 'p1', bucket: 'vacation', startDate: '2027-01-12', fallbackYear: 2026 });
    expect(r).toMatchObject({ year: 2027, row: null, missing: true, exempt: false });
  });
  it('finds the row when that year exists', () => {
    const balances = [bal('vacation', 2026), bal('vacation', 2027, { grantedDays: 10 })];
    const r = balanceForRequest({ balances, personId: 'p1', bucket: 'vacation', startDate: '2027-01-12', fallbackYear: 2026 });
    expect(r.missing).toBe(false);
    expect(r.row.grantedDays).toBe(10);
  });
  it('is per bucket and per person', () => {
    const balances = [bal('pto', 2027), { ...bal('vacation', 2027), personId: 'someone-else' }];
    expect(balanceForRequest({ balances, personId: 'p1', bucket: 'vacation', startDate: '2027-02-01' }).missing).toBe(true);
    expect(balanceForRequest({ balances, personId: 'p1', bucket: 'pto', startDate: '2027-02-01' }).missing).toBe(false);
  });
  it('unpaid is never balance-backed, so never "missing"', () => {
    expect(balanceForRequest({ balances: [], personId: 'p1', bucket: 'unpaid', startDate: '2027-02-01' })).toMatchObject({ exempt: true, missing: false });
  });
  it('before a start date is picked nothing is flagged (no banner on an empty form)', () => {
    expect(balanceForRequest({ balances: [], personId: 'p1', bucket: 'vacation', startDate: '', fallbackYear: 2026 }).missing).toBe(false);
  });
});

describe('request form wiring', () => {
  const src = fs.readFileSync('src/views/time-off.js', 'utf8');
  it('loads next year\'s balances for the form (the panel only loaded the current year, so a Jan row would look missing)', () => {
    expect(src).toMatch(/loadTimeOffBalances\(\{ year: YEAR\(\) \+ 1 \}\)/);
    expect(src).toMatch(/h\(RequestTab, \{ me, balances, nextYearBalances,/);
  });
  it('computes noBalanceOnFile from balanceForRequest and uses it in the banner, the submit guard and the button', () => {
    expect(src).toMatch(/balanceForRequest\(\{ balances: \[\.\.\.balances, \.\.\.nextYearBalances\], personId: me\?\.id, bucket, startDate/);
    expect(src).toMatch(/const noBalanceOnFile = reqBal\.missing;/);
    expect(src).toMatch(/if \(noBalanceOnFile\) \{ setMsg\(noBalanceMsg\(bucket, reqBal\.year\)\); return; \}/);
    expect(src).toMatch(/noBalanceOnFile && Banner\(\{ tone: 'crit' \}, noBalanceMsg/);
    expect(src).toMatch(/holidayBlocked \|\| noBalanceOnFile \|\| blackoutHard; return btn/);
  });
});
