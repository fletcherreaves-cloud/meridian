// @ts-nocheck
// resolveJobTitleDisplay() (owner ask, 2026-12-14/15: "add the Job Title Code of the employee
// (JTC) and Job Title if we know it, else, list job title for supervisors and above... to
// Payroll Entry report and other reports as well"). Resolved interpretation (coordinator's call):
// a known JTC resolves to its real benefit-guide label; an unmapped JTC (or none at all) leaves
// Job Title blank for an ordinary employee, but falls back to the role's own display label for
// area_supervisor/om/do/vp/owner/admin (NOT gm). This is the ONE shared helper every modified
// report's CsvRows builder calls -- tested here in isolation so every report's own test doesn't
// have to re-prove the fallback rule itself.
import { describe, it, expect } from 'vitest';
import { resolveJobTitleDisplay, roleDisplayLabel, GRANT_TABLE_BY_JOB_CODE } from '../engine/time-off-grants.js';

describe('resolveJobTitleDisplay', () => {
  it('a known JTC resolves to its real benefit-guide label', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: '00647' });
    expect(r).toEqual({ jtc: '00647', jobTitle: 'Certified Shift Manager', source: 'jtc' });
  });

  it('a known JTC still resolves correctly with leading/trailing whitespace', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: ' 00846 ' });
    expect(r.jobTitle).toBe('Salaried Assistant Manager (FT/Open Availability)');
  });

  it('an unmapped JTC for an ORDINARY employee (no role, or a role outside the supervisor tier) leaves Job Title blank', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: '99999' });
    expect(r.jtc).toBe('99999');
    expect(r.jobTitle).toBeNull();
    expect(r.source).toBeNull();
  });

  it('no JTC at all, no role -- jtc and jobTitle both null', () => {
    expect(resolveJobTitleDisplay({})).toEqual({ jtc: null, jobTitle: null, source: null });
    expect(resolveJobTitleDisplay()).toEqual({ jtc: null, jobTitle: null, source: null });
  });

  // The core supervisor-and-above fallback rule, one role at a time, per the owner's own list:
  // area_supervisor, om, do, vp, owner, admin.
  for (const role of ['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']) {
    it(`an unmapped JTC for role '${role}' falls back to that role's own display label`, () => {
      const r = resolveJobTitleDisplay({ jobTitleCode: null, role });
      expect(r.jobTitle).toBe(roleDisplayLabel(role));
      expect(r.jobTitle).not.toBeNull();
      expect(r.source).toBe('role');
    });
  }

  it('gm is explicitly NOT in the supervisor-and-above fallback tier -- stays blank, per the owner\'s own wording ("supervisor and up")', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: null, role: 'gm' });
    expect(r.jobTitle).toBeNull();
    expect(r.source).toBeNull();
  });

  it('manager, sm_am_dm, office_staff and other non-supervisor roles also stay blank on an unmapped JTC', () => {
    for (const role of ['manager', 'sm_am_dm', 'office_staff', 'maintenance', 'it_tech']) {
      expect(resolveJobTitleDisplay({ jobTitleCode: null, role }).jobTitle).toBeNull();
    }
  });

  it('a KNOWN JTC always wins over the role fallback -- the JTC mapping is checked first', () => {
    // area_supervisor with a real, mapped JTC (e.g. the GM/AS tier's own 00045) should show the
    // JTC-mapped label, not re-derive the role label a second way -- one real source per row.
    const r = resolveJobTitleDisplay({ jobTitleCode: '00045', role: 'area_supervisor' });
    expect(r.source).toBe('jtc');
    expect(r.jobTitle).toBe(GRANT_TABLE_BY_JOB_CODE['00045'].label);
  });

  it('an unrecognized role string never fabricates a label', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: null, role: 'not_a_real_role' });
    expect(r.jobTitle).toBeNull();
  });

  it('respects a caller-supplied jobCodeTable (e.g. jobCodeTableFromTiers output) instead of the hardcoded fallback', () => {
    const customTable = { '12345': { label: 'Custom Tier', vacationSchedule: [], ptoDaysPerYear: 0 } };
    const r = resolveJobTitleDisplay({ jobTitleCode: '12345', jobCodeTable: customTable });
    expect(r.jobTitle).toBe('Custom Tier');
    expect(r.source).toBe('jtc');
  });

  it('empty-string jobTitleCode is treated the same as null (no JTC on file)', () => {
    const r = resolveJobTitleDisplay({ jobTitleCode: '' });
    expect(r.jtc).toBeNull();
    expect(r.jobTitle).toBeNull();
  });
});

describe('roleDisplayLabel', () => {
  it('resolves a real role id to its DEFAULT_ROLES label', () => {
    expect(roleDisplayLabel('area_supervisor')).toBe('AS (Area Supervisor)');
    expect(roleDisplayLabel('do')).toBe('DO (District Ops)');
  });
  it('returns null for an unrecognized or missing role', () => {
    expect(roleDisplayLabel('nope')).toBeNull();
    expect(roleDisplayLabel(null)).toBeNull();
    expect(roleDisplayLabel(undefined)).toBeNull();
  });
});
