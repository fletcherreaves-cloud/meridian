// @ts-nocheck
// Someone who moves stores in LifeLenz must stay at the new one. The cleanup that removes a second store row used to go by
// recent shifts only, so a person with no shifts at the new store yet kept the old row and lost the new one after every sync.
// Runs the real parse -> resolve -> note -> cleanup path against an in-memory table. Synthetic people only.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ roster: [], shifts: [] }));
vi.mock('../../scripts/lib/safe-supabase-client.mjs', () => {
  const query = (table) => {
    const f = []; let del = false, lim = Infinity, range = null, order = null;
    const rowsOf = () => (table === 'lifelenz_employee_roster' ? db.roster : db.shifts);
    const b = {
      select: () => b, delete: () => { del = true; return b; },
      eq: (c, v) => { f.push(r => r[c] === v); return b; }, in: (c, v) => { f.push(r => v.includes(r[c])); return b; },
      order: (c, o) => { order = [c, o]; return b; }, limit: (n) => { lim = n; return b; }, range: (a, z) => { range = [a, z]; return b; },
      then: (ok, bad) => Promise.resolve().then(() => {
        let out = rowsOf().filter(r => f.every(t => t(r)));
        if (del) { db.roster = db.roster.filter(r => !out.includes(r)); return { data: null, error: null }; }
        if (order) out = [...out].sort((x, y) => (order[1].ascending ? 1 : -1) * (x[order[0]] < y[order[0]] ? -1 : 1));
        if (range) out = out.slice(range[0], range[1] + 1);
        return { data: out.slice(0, lim), error: null };
      }).then(ok, bad),
    };
    return b;
  };
  return { safeCreateClient: () => ({ from: query }) };
});
import { parseEmployeeRosterCSV, resolveRosterPersonKeys, noteConfirmedHomes, reconcileRosterLocDuplicates } from '../../scripts/lifelenz-pull.mjs';
import { resolveCurrentLocForDuplicates } from '../engine/lifelenz-roster-dedup.js';

const OLD = '0029760', NEW = '0033222';
const report = (store, home) => [
  `"","","","",Store,${store}`,
  'Home Store NSN,First Name,Last Name,Hire Date,Restaurant Start Date,Primary JTC,Pay Rate,Status,Termination Date,Termination Reason',
  `${home},Alex,Mover,2024-01-01,2024-01-01,00647,10.0,Active,,`,
].join('\n');
const homesFrom = (...csvs) => {
  const m = new Map();
  for (const c of csvs) noteConfirmedHomes(m, resolveRosterPersonKeys(parseEmployeeRosterCSV(c), new Map([['alex mover', 'pk1']]), new Map()).rows);
  return m;
};
const stores = () => db.roster.map(r => r.loc).sort();

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  db.roster = [OLD, NEW].map(loc => ({ person_key: 'pk1', loc, status: 'Active' }));
  db.shifts = [{ assigned_employment_id: 'pk1', loc: OLD, date: '2027-01-01' }, { assigned_employment_id: 'pk1', loc: NEW, date: '2026-12-31' }];
});

describe('LifeLenz roster: a person who moves stores', () => {
  it('stays at the home store LifeLenz reports, even when the latest shift is at the old one', async () => {
    await reconcileRosterLocDuplicates([OLD, NEW], { homeByKey: homesFrom(report(OLD, NEW), report(NEW, NEW)) });
    expect(stores()).toEqual([NEW]);
  });
  it('stays at the new store with no shifts there at all', async () => {
    db.shifts = [{ assigned_employment_id: 'pk1', loc: OLD, date: '2026-11-10' }];
    await reconcileRosterLocDuplicates([OLD, NEW], { homeByKey: homesFrom(report(NEW, NEW)) });
    expect(stores()).toEqual([NEW]);
  });
  it('falls back to the latest shift when the report leaves the home store blank', async () => {
    const homes = homesFrom(report(NEW, ''));
    expect(homes.size).toBe(0);
    await reconcileRosterLocDuplicates([OLD, NEW], { homeByKey: homes });
    expect(stores()).toEqual([OLD]);
  });
  it('a dry run removes nothing', async () => {
    const r = await reconcileRosterLocDuplicates([OLD, NEW], { dryRun: true, homeByKey: homesFrom(report(NEW, NEW)) });
    expect(r.affected).toEqual([{ personKey: 'pk1', currentLoc: NEW, staleLocs: [OLD] }]);
    expect(stores()).toEqual([OLD, NEW].sort());
  });
  it('two confirmed homes, or a home with no saved row, never decide it', () => {
    const rows = [{ loc: OLD }, { loc: NEW }];
    expect(resolveCurrentLocForDuplicates(rows, { [OLD]: '2027-01-01' }, new Set([OLD, NEW])).currentLoc).toBe(OLD);
    expect(resolveCurrentLocForDuplicates(rows, {}, new Set(['0099999'])).staleLocs).toEqual([]);
  });
});
