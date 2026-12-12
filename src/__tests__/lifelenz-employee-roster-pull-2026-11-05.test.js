// @ts-nocheck
// scripts/lifelenz-pull.mjs's new crew pay-rate ground-truth pull (owner request 2026-11-05) --
// see supabase/schema-lifelenz-employee-roster.sql's header for the full why. These test the
// pure parsing/matching logic directly (no I/O), same reasoning the existing
// lifelenz-punch-edit-audit test file already gives for testing this scripts/ module this way.
//
// All fixtures below are 100% synthetic (fake names, fake ids, fake SSN/DOB/address/phone/email)
// -- matching this repo's standing PII-fixture discipline. The SSN/DOB/address/emergency-contact
// columns are deliberately INCLUDED in the fixture CSV (exactly like the real LifeLenz report)
// specifically to prove parseEmployeeRosterCSV() never reads them into a row.
//
// ⚠️ UPDATED 2026-12-05 (owner decision, Time Off system): email/cellPhone are now DELIBERATELY
// parsed (see ROSTER_ALLOWED_HEADERS in scripts/lifelenz-pull.mjs) -- the test below was changed
// from asserting their absence to asserting their presence. SSN/DOB/address/emergency-contact
// are unaffected and still must never appear in a parsed row.
import { describe, it, expect } from 'vitest';
import { parseEmployeeRosterCSV, resolveRosterPersonKeys, normalizeRosterName, mergeEmploymentEdges } from '../../scripts/lifelenz-pull.mjs';

// Matches the real employee_roster_report CSV shape 1:1 (confirmed via a live owner-captured
// DevTools request, 2026-11-05): row0 "...,Store,NNNNNNN", row1 the full real header (including
// every PII column), row2+ data.
const HEADER =
  'Home Store NSN,First Name,Last Name,Nickname,DOB,Minor Age,SSN,Street Address,City,State,' +
  'Zip Code,Home Phone,Cellphone,Emergency Contact,Emergency Contact Consent,Date of Consent,' +
  'Email,Hire Date,Restaurant Start Date,Primary JTC,Pay Rate,Last PR Rating,Last PR Date,' +
  'Next PR Due Date,LOA Start Date,LOA Proposed End Date,Status,Termination Date,Termination Reason';

function csv(rows) {
  return '﻿"","","","",Store,0099999\n' + HEADER + '\n' + rows.join('\n');
}

describe('parseEmployeeRosterCSV()', () => {
  it('extracts only the allowed fields, from a row carrying every real PII column', () => {
    const text = csv([
      '0099999,Jordan,Rivera,,01/15/1995,,555-00-1234,123 Fake St,Faketown,OK,73000,' +
      '5551234567,5557654321,Pat Rivera,Y,01/01/2024,jordan.rivera@example.test,' +
      '2026-01-10,2026-01-10,00650,13.50,,,,,,Active,,',
    ]);
    const rows = parseEmployeeRosterCSV(text);
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.loc).toBe('0099999');
    expect(r.firstName).toBe('Jordan');
    expect(r.lastName).toBe('Rivera');
    expect(r.fullName).toBe('Jordan Rivera');
    expect(r.payRate).toBe(13.5);
    expect(r.jobTitleCode).toBe('00650');
    expect(r.status).toBe('Active');
    expect(r.hireDate).toBeInstanceOf(Date);

    // email/cellPhone ARE now deliberately parsed (owner decision, 2026-12-05, Time Off system) --
    // this is the one place in the CSV's wide PII surface the allowlist intentionally includes.
    expect(r.email).toBe('jordan.rivera@example.test');
    expect(r.cellPhone).toBe('5557654321');

    // The real point of this test now: every OTHER PII column the CSV carries still never makes
    // it into the parsed row object at all -- not as a named field, not under any key.
    const json = JSON.stringify(r).toLowerCase();
    expect(json).not.toContain('555-00-1234'); // SSN
    expect(json).not.toContain('01/15/1995');   // DOB
    expect(json).not.toContain('123 fake st');  // street address
    expect(json).not.toContain('5551234567');   // home phone (note: NOT cellPhone -- that one IS kept, asserted above)
    expect(json).not.toContain('pat rivera');   // emergency contact
  });

  it('parses a row with no email/cellphone as null, not a missing key', () => {
    const text = csv([
      '0099999,Alex,Kim,,,,,,,,,,,,,,,2026-02-01,2026-02-01,00650,12.00,,,,,,Active,,',
    ]);
    const r = parseEmployeeRosterCSV(text)[0];
    expect(r.email).toBeNull();
    expect(r.cellPhone).toBeNull();
  });

  it('parses a terminated employee row (termination date/reason)', () => {
    const text = csv([
      '0099999,Casey,Nguyen,,,,,,,,,,,,,,,2025-06-01,2025-06-01,00650,12.75,,,,,,Terminated,2026-10-05,Attendance',
    ]);
    const r = parseEmployeeRosterCSV(text)[0];
    expect(r.status).toBe('Terminated');
    expect(r.terminationReason).toBe('Attendance');
    expect(r.terminationDate).toBeInstanceOf(Date);
  });

  it('skips a row with no first/last name at all', () => {
    const text = csv(['0099999,,,,,,,,,,,,,,,,,,,,,,,,,,,']);
    expect(parseEmployeeRosterCSV(text)).toEqual([]);
  });

  it('returns [] when the store-number preamble row is missing', () => {
    expect(parseEmployeeRosterCSV('just one line, nothing else')).toEqual([]);
  });
});

describe('normalizeRosterName()', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeRosterName('  Jordan  ', 'Rivera')).toBe('jordan rivera');
  });
  it('handles a missing half gracefully', () => {
    expect(normalizeRosterName('Jordan', '')).toBe('jordan');
  });
});

describe('resolveRosterPersonKeys()', () => {
  const nameToId = new Map([
    ['jordan rivera', 'emp-real-id-1'],
    ['pat lee', 'AMBIGUOUS'],
  ]);

  it('resolves a row to a real employment id on an exact name match', () => {
    const { rows, ambiguous, unresolved } = resolveRosterPersonKeys(
      [{ firstName: 'Jordan', lastName: 'Rivera' }], nameToId,
    );
    expect(rows[0].personKey).toBe('emp-real-id-1');
    expect(rows[0].resolved).toBe(true);
    expect(ambiguous).toBe(0);
    expect(unresolved).toBe(0);
  });

  it('falls back to a synthetic name: key when two different ids share a name at this store', () => {
    const { rows, ambiguous } = resolveRosterPersonKeys(
      [{ firstName: 'Pat', lastName: 'Lee' }], nameToId,
    );
    expect(rows[0].personKey).toBe('name:pat lee');
    expect(rows[0].resolved).toBe(false);
    expect(ambiguous).toBe(1);
  });

  it('falls back to a synthetic name: key when no shift-assignment match exists at all (new hire)', () => {
    const { rows, unresolved } = resolveRosterPersonKeys(
      [{ firstName: 'Brand', lastName: 'Newhire' }], nameToId,
    );
    expect(rows[0].personKey).toBe('name:brand newhire');
    expect(rows[0].resolved).toBe(false);
    expect(unresolved).toBe(1);
  });
});

// ── Task 1 (2026-12-07): job-code-assisted matching -- the fallback this file's own header
// comment says to try BEFORE a name-match failure becomes a synthetic key, for the married/
// maiden-name-change case. `rosterInfoById` is getRecentShiftIdentities()'s own new return value
// (real employment id -> last-known {jobTitleCode, hireDate}).
describe('resolveRosterPersonKeys() -- job-code-assisted matching (Task 1, 2026-12-07)', () => {
  const nameToId = new Map([
    ['jordan rivera', 'emp-real-id-1'], // already resolvable by name -- never a job-code candidate too
    ['pat lee', 'AMBIGUOUS'],
  ]);
  const rosterInfoById = new Map([
    ['emp-real-id-1', { jobTitleCode: '00647', hireDate: '2024-01-10' }], // claimed by name match above
    ['emp-real-id-2', { jobTitleCode: '00641', hireDate: '2023-05-01' }], // unique GM at this store
    ['emp-real-id-3', { jobTitleCode: '00650', hireDate: '2025-02-01' }], // crew, shares a code with -4
    ['emp-real-id-4', { jobTitleCode: '00650', hireDate: '2025-03-01' }], // crew, shares a code with -3
  ]);

  it('resolves a married/maiden-name mismatch by a UNIQUE job-code match, flagged distinctly from a clean name match', () => {
    const { rows, unresolved, jobCodeMatched } = resolveRosterPersonKeys(
      [{ firstName: 'Married', lastName: 'Name', jobTitleCode: '00641' }], nameToId, rosterInfoById,
    );
    expect(rows[0]).toMatchObject({ personKey: 'emp-real-id-2', resolved: true, matchedBy: 'job_code' });
    expect(unresolved).toBe(0);
    expect(jobCodeMatched).toBe(1);
  });

  it('a clean exact-name match never carries matchedBy at all', () => {
    const { rows } = resolveRosterPersonKeys(
      [{ firstName: 'Jordan', lastName: 'Rivera', jobTitleCode: '00647' }], nameToId, rosterInfoById,
    );
    expect(rows[0].matchedBy).toBeUndefined();
  });

  it('two candidates sharing the same job code at this store -- genuinely ambiguous, never guessed, same as the name-ambiguity path', () => {
    const { rows, unresolved, jobCodeMatched, jobCodeAmbiguous } = resolveRosterPersonKeys(
      [{ firstName: 'New', lastName: 'Crewmate', jobTitleCode: '00650' }], nameToId, rosterInfoById,
    );
    expect(rows[0]).toMatchObject({ personKey: 'name:new crewmate', resolved: false });
    expect(rows[0].matchedBy).toBeUndefined();
    expect(unresolved).toBe(1);
    expect(jobCodeMatched).toBe(0);
    expect(jobCodeAmbiguous).toBe(1);
  });

  it('no job-code signal at all (unmapped code, or nobody at this store shares it) falls back exactly as before', () => {
    const { rows, unresolved, jobCodeMatched } = resolveRosterPersonKeys(
      [{ firstName: 'No', lastName: 'Signal', jobTitleCode: '99999' }], nameToId, rosterInfoById,
    );
    expect(rows[0]).toMatchObject({ personKey: 'name:no signal', resolved: false });
    expect(unresolved).toBe(1);
    expect(jobCodeMatched).toBe(0);
  });

  it('an id already claimed by an exact NAME match this run is never also offered as a job-code candidate', () => {
    // emp-real-id-1 shares job code 00647 with this row, but it's already claimed by the
    // 'jordan rivera' exact-name match above -- must NOT be double-assigned here.
    const { rows, unresolved, jobCodeMatched } = resolveRosterPersonKeys(
      [
        { firstName: 'Jordan', lastName: 'Rivera', jobTitleCode: '00647' },
        { firstName: 'Another', lastName: 'Person', jobTitleCode: '00647' },
      ],
      nameToId, rosterInfoById,
    );
    expect(rows[0]).toMatchObject({ personKey: 'emp-real-id-1', resolved: true });
    expect(rows[1]).toMatchObject({ personKey: 'name:another person', resolved: false }); // no OTHER candidate left
    expect(unresolved).toBe(1);
    expect(jobCodeMatched).toBe(0);
  });

  it('cross-checks hireDate when both sides have one -- a mismatched hire date rules out an otherwise-unique job-code candidate', () => {
    const { rows, unresolved } = resolveRosterPersonKeys(
      [{ firstName: 'Married', lastName: 'Name', jobTitleCode: '00641', hireDate: new Date('2024-09-09') }],
      nameToId, rosterInfoById, // emp-real-id-2's own hireDate is 2023-05-01 -- does not match
    );
    expect(rows[0].resolved).toBe(false);
    expect(unresolved).toBe(1);
  });

  it('a missing hireDate on either side never blocks an otherwise-unique job-code match', () => {
    const { rows } = resolveRosterPersonKeys(
      [{ firstName: 'Married', lastName: 'Name', jobTitleCode: '00641', hireDate: null }], nameToId, rosterInfoById,
    );
    expect(rows[0]).toMatchObject({ personKey: 'emp-real-id-2', resolved: true, matchedBy: 'job_code' });
  });
});

// mergeEmploymentEdges() -- dispatch 2026-12-12, closing the "salaried GMs silently missing
// from lifelenz_employee_roster" gap (measured live: a real active GM at store 0003708 has ZERO
// lifelenz_shift_assignments rows, ever, so the shift-history-only employee-id source never
// requested her from employee_roster_report at all). This merges in LifeLenz's own
// employmentsInScheduleTimeRange ("schedulable employments for period") roster, the SAME
// GraphQL query/function pullShiftAssignments already calls live, daily, to add anyone real who
// has no recent shift but IS a schedulable employment at the store.
describe('mergeEmploymentEdges() -- the fix for salaried/unscheduled employees missing from the roster pull', () => {
  it('adds a brand-new employment id + name with no prior shift history (a salaried GM with zero shifts)', () => {
    const employeeIds = new Set(['hourly-emp-1']);
    const nameToId = new Map([['crew person', 'hourly-emp-1']]);
    const added = mergeEmploymentEdges(employeeIds, nameToId, [
      { node: { id: 'gm-emp-1', computedName: 'Cinthya Armendariz', firstName: 'Cinthya', lastName: 'Armendariz' } },
    ]);
    expect(added).toBe(1);
    expect(employeeIds.has('gm-emp-1')).toBe(true);
    expect(nameToId.get('cinthya armendariz')).toBe('gm-emp-1');
    // The pre-existing shift-history entry is untouched.
    expect(nameToId.get('crew person')).toBe('hourly-emp-1');
  });

  it('does not double-count or overwrite an id already known from shift history', () => {
    const employeeIds = new Set(['emp-1']);
    const nameToId = new Map([['pat rivera', 'emp-1']]);
    const added = mergeEmploymentEdges(employeeIds, nameToId, [
      { node: { id: 'emp-1', computedName: 'Pat Rivera' } },
    ]);
    expect(added).toBe(0);
    expect(employeeIds.size).toBe(1);
    expect(nameToId.get('pat rivera')).toBe('emp-1');
  });

  it('marks a name AMBIGUOUS when the GraphQL edge names a different id than shift history already resolved for that name', () => {
    const employeeIds = new Set(['emp-shift-1']);
    const nameToId = new Map([['jamie lee', 'emp-shift-1']]);
    mergeEmploymentEdges(employeeIds, nameToId, [
      { node: { id: 'emp-schedule-2', computedName: 'Jamie Lee' } },
    ]);
    expect(nameToId.get('jamie lee')).toBe('AMBIGUOUS');
    expect(employeeIds.has('emp-schedule-2')).toBe(true); // the id itself is still added
  });

  it('skips a node with no id, and falls back to firstName+lastName when computedName is absent', () => {
    const employeeIds = new Set();
    const nameToId = new Map();
    const added = mergeEmploymentEdges(employeeIds, nameToId, [
      { node: { id: null, computedName: 'Nobody' } },
      { node: { id: 'emp-x', firstName: 'Jordan', lastName: 'Rivera' } },
    ]);
    expect(added).toBe(1);
    expect(employeeIds.has('emp-x')).toBe(true);
    expect(nameToId.get('jordan rivera')).toBe('emp-x');
  });

  it('handles empty/missing edges without throwing', () => {
    const employeeIds = new Set(['a']);
    const nameToId = new Map([['x', 'a']]);
    expect(mergeEmploymentEdges(employeeIds, nameToId, [])).toBe(0);
    expect(mergeEmploymentEdges(employeeIds, nameToId, null)).toBe(0);
    expect(employeeIds.size).toBe(1);
  });
});
