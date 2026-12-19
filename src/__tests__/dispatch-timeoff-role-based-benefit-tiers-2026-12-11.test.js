// @ts-nocheck
// Role-based benefit-tier matching (owner ask, live, 2026-12-11). Reported bug: an area_supervisor
// ("ZüKarr Eaves") never showed a Holiday grant in "Review Auto Grants", despite his role plainly
// being above-store. Root cause: his profiles.job_title_code is null (above-store roles are never
// tracked in the LifeLenz roster, so never carry a job code), so computeAutoGrantEntitlement fell
// into the generic org-wide-fallback branch, which hardcodes holidaysPerYear:0 always. Owner's own
// words resolving this: "for above store (supervisor and up)... they will not [have] a valid job
// code" and "don't think [hire dates] are necessary here" -- so a role match is unconditional
// (eligible:true, no hire-date gate, no years-of-service curve), checked BEFORE job-code matching.
import { describe, it, expect } from 'vitest';
import { computeAutoGrantEntitlement, autoGrantForRosterRow, roleTableFromTiers } from '../engine/time-off-grants.js';

const GM_AS_TIER = {
  id: 't-gmas', label: 'GM / Area Supervisor (Dept 30)',
  jobTitleCodes: ['00045', '00541', '00641'], roles: ['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin'],
  vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5, holidaysPerYear: 3,
};

describe('roleTableFromTiers', () => {
  it('maps every role in a tier to the same tier entry', () => {
    const table = roleTableFromTiers([GM_AS_TIER]);
    expect(table.area_supervisor).toEqual(table.om);
    expect(table.area_supervisor.holidaysPerYear).toBe(3);
  });
  it('is empty-safe', () => {
    expect(roleTableFromTiers([])).toEqual({});
    expect(roleTableFromTiers(null)).toEqual({});
  });
  it('a tier with no roles contributes nothing', () => {
    expect(roleTableFromTiers([{ label: 'Shift Lead', jobTitleCodes: ['00900'], roles: [] }])).toEqual({});
  });
});

describe('computeAutoGrantEntitlement -- role match (the reported bug, fixed)', () => {
  const roleTable = roleTableFromTiers([GM_AS_TIER]);

  it('an area_supervisor with NO job title code and NO hire date is still eligible, full entitlement, holiday included', () => {
    const res = computeAutoGrantEntitlement({ jobTitleCode: null, hireDate: null, asOfYear: 2026, role: 'area_supervisor', roleTable });
    expect(res.matched).toBe(true);
    expect(res.eligible).toBe(true);
    expect(res.matchedByRole).toBe(true);
    expect(res.vacationDays).toBe(10); // 2 weeks * 5 days/week
    expect(res.ptoDaysPerYear).toBe(5);
    expect(res.holidaysPerYear).toBe(3); // <- this was the actual bug: always 0 before this fix
    expect(res.reason).toBeNull();
  });

  it('om/do/vp/admin all resolve the same way; owner is exempt (owner decision 2026-12-19)', () => {
    for (const role of ['om', 'do', 'vp', 'admin']) {
      const res = computeAutoGrantEntitlement({ role, roleTable, asOfYear: 2026 });
      expect(res.eligible).toBe(true);
      expect(res.holidaysPerYear).toBe(3);
    }
    for (const role of ['owner']) {
      const res = computeAutoGrantEntitlement({ role, roleTable, asOfYear: 2026 });
      expect(res).toMatchObject({ eligible: false, reason: 'exempt', holidaysPerYear: 0 });
    }
  });

  it('role match wins even when a job title code IS present (role takes priority, never falls to job-code logic)', () => {
    const jobCodeTable = { '99999': { label: 'Unrelated', vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 1, holidaysPerYear: 0 } };
    const res = computeAutoGrantEntitlement({ jobTitleCode: '99999', hireDate: null, role: 'area_supervisor', roleTable, jobCodeTable, asOfYear: 2026 });
    expect(res.matchedByRole).toBe(true);
    expect(res.holidaysPerYear).toBe(3);
  });

  it('a role with NO tier entry falls through to ordinary job-code/fallback logic unaffected', () => {
    const res = computeAutoGrantEntitlement({ jobTitleCode: null, hireDate: null, role: 'manager', roleTable, asOfYear: 2026, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 5 } });
    expect(res.matchedByRole).toBeUndefined();
    expect(res.reason).toBe('unmapped_job_code');
    expect(res.holidaysPerYear).toBe(0); // the pre-existing fallback gap -- unaffected, still correct for a role with no tier
  });

  it('no roleTable at all behaves exactly as before (backward compatible)', () => {
    const res = computeAutoGrantEntitlement({ jobTitleCode: null, hireDate: null, role: 'area_supervisor', asOfYear: 2026 });
    expect(res.reason).toBe('unmapped_job_code');
  });
});

describe('autoGrantForRosterRow -- the real call site (the exact bug repro)', () => {
  const roleTable = roleTableFromTiers([GM_AS_TIER]);

  it('reproduces the reported bug and confirms the fix: ZüKarr-shaped row (role=area_supervisor, job_title_code=null, hire_date=null)', () => {
    const row = { personId: 'p1', role: 'area_supervisor', jobTitleCode: null };
    const before = autoGrantForRosterRow(row, { asOfYear: 2026, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 5 } });
    expect(before.holidaysPerYear).toBe(0); // the bug, reproduced: fallback path never grants holiday

    const after = autoGrantForRosterRow(row, { asOfYear: 2026, roleTable, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 5 } });
    expect(after.eligible).toBe(true);
    expect(after.holidaysPerYear).toBe(3); // the fix
    expect(after.vacationDays).toBe(10);
    expect(after.ptoDaysPerYear).toBe(5);
  });

  it('a GM with a real job code + hire date is completely unaffected by roleTable being present', () => {
    const row = { personId: 'p2', role: 'gm', jobTitleCode: '00045' };
    const res = autoGrantForRosterRow(row, {
      hireDateByKey: new Map(), profileDatesByPersonId: new Map([['p2', { hireDate: '2020-01-01', jobTitleCode: '00045' }]]),
      asOfYear: 2026, roleTable,
      jobCodeTable: { '00045': GM_AS_TIER },
    });
    expect(res.matchedByRole).toBeUndefined();
    expect(res.eligible).toBe(true);
    expect(res.holidaysPerYear).toBe(3);
  });
});
