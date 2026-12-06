// @ts-nocheck
// Owner-reported 2026-12-06: Bobbie Marshall shows at the wrong store; separately asked for "a
// manual upload option" for the LifeLenz Employee Roster export (Employee_Roster_2026-11-01_to_
// 2026-11-30.xlsx) as a fallback, consistent with CLAUDE.md's "automate everything, always keep
// manual upload as fallback" standing rule. This is the SAME report scripts/lifelenz-pull.mjs's
// pullEmployeeRoster() already pulls daily via the API — not a new data source.
//
// CRITICAL PII CONSTRAINT (CLAUDE.md "PII / credential-handling standing rules"): the owner's
// real export has 56 columns, most of them exactly the dangerous ones that section names
// outright (SSN, Date Of Birth, full address, National Origin, Gender, Federal Marital Status,
// Emergency Contact name/phone x3). This test fixture deliberately includes ALL of those,
// verbatim-shaped like a real roster export, and asserts the parser's output never contains any
// of them — not just that it doesn't define those keys, but that none of the actual dangerous
// VALUES leak into any field (e.g. a column-offset bug grabbing the wrong cell).
import { describe, it, expect, beforeAll } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectType, detectLifelenzEmployeeRosterManual, parseLifelenzEmployeeRosterManual,
  ROSTER_MANUAL_ALLOWED_HEADERS, ensureParsersXLSXReady,
} from '../parsers/index.js';

beforeAll(async () => { await ensureParsersXLSXReady(); });

// Dangerous values that must NEVER appear anywhere in parsed output, keyed by what a real
// 56-column export would call them. Every value is synthetic, matching this repo's standing
// PII-fixture discipline (no real SSN/DOB/etc anywhere in this file).
const DANGEROUS = {
  ssn: '999-99-9999',
  dob: '1990-05-14',
  address: '123 Fake Lane',
  streetAddress: 'Apt Fake',
  city: 'Nowhereville',
  state: 'OK',
  zip: '73000',
  nationalOrigin: 'Synthetic Origin',
  gender: 'X',
  maritalStatus: 'Synthetic Status',
  emergencyName: 'Synthetic Contact',
  emergencyPhone1: '555-000-0001',
  emergencyPhone2: '555-000-0002',
  emergencyPhone3: '555-000-0003',
  homePhone: '555-100-0001',
};

// Full 56-column-shaped header row (order doesn't matter to a header-name lookup, only the
// header text + the data row's matching position) -- includes every allowed field PLUS every
// dangerous field, mirroring the real export's actual breadth.
const HEADER = [
  'First Name', 'Last Name', 'Home Store NSN', 'Hire Date', 'Restaurant Start Date',
  'Primary JTC', 'Pay Rate', 'Status', 'Termination Date', 'Termination Reason',
  'Email Address', 'Cell Phone Number',
  'SSN', 'Date Of Birth', 'Address', 'Street Address', 'Apt Number', 'City', 'State', 'Zip Code',
  'National Origin', 'Gender', 'Federal Marital Status',
  'Emergency Contact Name', 'Emergency Contact Phone 1', 'Emergency Contact Phone 2', 'Emergency Contact Phone 3',
  'Home Phone Number',
];

function makeRosterWb(rows) {
  const aoa = [HEADER, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return wb;
}

function rowFor({ first, last, loc, hire, startDate, jtc, payRate, status, termDate, termReason, email, cell }) {
  const r = new Array(HEADER.length).fill(null);
  r[0] = first; r[1] = last; r[2] = loc; r[3] = hire ?? null; r[4] = startDate ?? null;
  r[5] = jtc ?? null; r[6] = payRate ?? null; r[7] = status ?? null; r[8] = termDate ?? null; r[9] = termReason ?? null;
  r[10] = email ?? null; r[11] = cell ?? null;
  r[12] = DANGEROUS.ssn; r[13] = DANGEROUS.dob; r[14] = DANGEROUS.address; r[15] = DANGEROUS.streetAddress;
  r[16] = 'Apt 1'; r[17] = DANGEROUS.city; r[18] = DANGEROUS.state; r[19] = DANGEROUS.zip;
  r[20] = DANGEROUS.nationalOrigin; r[21] = DANGEROUS.gender; r[22] = DANGEROUS.maritalStatus;
  r[23] = DANGEROUS.emergencyName; r[24] = DANGEROUS.emergencyPhone1; r[25] = DANGEROUS.emergencyPhone2; r[26] = DANGEROUS.emergencyPhone3;
  r[27] = DANGEROUS.homePhone;
  return r;
}

describe('detectType / detectLifelenzEmployeeRosterManual — routing', () => {
  it('routes the owner\'s real filename shape to lifelenz-roster-manual', () => {
    const t = detectType('Employee_Roster_2026-11-01_to_2026-11-30.xlsx', null);
    expect(t.type).toBe('lifelenz-roster-manual');
  });

  it('sheet-shape fallback also detects it when the filename does not match', () => {
    const wb = makeRosterWb([rowFor({ first: 'Jane', last: 'Doe', loc: '3708' })]);
    expect(detectLifelenzEmployeeRosterManual(wb)).toBe(true);
    const t = detectType('export_12_06.xlsx', wb);
    expect(t.type).toBe('lifelenz-roster-manual');
  });

  it('does not false-positive on a workbook with no loc/name columns at all', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Something', 'Else'], [1, 2]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    expect(detectLifelenzEmployeeRosterManual(wb)).toBe(false);
  });
});

describe('parseLifelenzEmployeeRosterManual() — field extraction correctness', () => {
  it('extracts every allowed field, loc padded to 7 chars, fullName combined', () => {
    const wb = makeRosterWb([rowFor({
      first: 'Bobbie', last: 'Marshall', loc: '35064', hire: '2022-03-01', startDate: '2022-03-01',
      jtc: '00650', payRate: 14.5, status: 'Active', termDate: null, termReason: null,
      email: 'bobbie@example.com', cell: '555-234-5678',
    })]);
    const rows = parseLifelenzEmployeeRosterManual(wb);
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.loc).toBe('0035064');
    expect(r.firstName).toBe('Bobbie');
    expect(r.lastName).toBe('Marshall');
    expect(r.fullName).toBe('Bobbie Marshall');
    expect(r.jobTitleCode).toBe('00650');
    expect(r.payRate).toBe(14.5);
    expect(r.status).toBe('Active');
    expect(r.email).toBe('bobbie@example.com');
    expect(r.cellPhone).toBe('555-234-5678');
    expect(r.hireDate).toBeInstanceOf(Date);
    expect(r.terminationDate).toBeNull();
    expect(r.terminationReason).toBeNull();
  });

  it('skips a row with no name at all', () => {
    const wb = makeRosterWb([rowFor({ first: '', last: '', loc: '3708' })]);
    expect(parseLifelenzEmployeeRosterManual(wb)).toHaveLength(0);
  });

  it('skips a row with a name but no loc — never guesses a store', () => {
    const wb = makeRosterWb([rowFor({ first: 'Jane', last: 'Doe', loc: null })]);
    expect(parseLifelenzEmployeeRosterManual(wb)).toHaveLength(0);
  });

  it('parses multiple real rows independently', () => {
    const wb = makeRosterWb([
      rowFor({ first: 'Bobbie', last: 'Marshall', loc: '35064', status: 'Active' }),
      rowFor({ first: 'Aaron', last: 'Marshall', loc: '5985', status: 'Active' }),
    ]);
    const rows = parseLifelenzEmployeeRosterManual(wb);
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.fullName).sort()).toEqual(['Aaron Marshall', 'Bobbie Marshall']);
  });
});

describe('parseLifelenzEmployeeRosterManual() — PII exclusion (CLAUDE.md standing rule)', () => {
  it('never emits an SSN/DOB/address/gender/marital-status/emergency-contact FIELD', () => {
    const wb = makeRosterWb([rowFor({ first: 'Jane', last: 'Doe', loc: '3708', status: 'Active' })]);
    const [row] = parseLifelenzEmployeeRosterManual(wb);
    const deniedKeys = [
      'ssn', 'dateOfBirth', 'dob', 'address', 'streetAddress', 'aptNumber', 'city', 'state', 'zipCode',
      'nationalOrigin', 'gender', 'federalMaritalStatus', 'maritalStatus',
      'emergencyContactName', 'emergencyContactPhone', 'emergencyContactPhone1',
      'emergencyContactPhone2', 'emergencyContactPhone3', 'homePhoneNumber', 'homePhone',
    ];
    for (const k of deniedKeys) expect(row).not.toHaveProperty(k);
  });

  it('never emits a dangerous VALUE under any key, even by a column-offset accident', () => {
    const wb = makeRosterWb([rowFor({
      first: 'Jane', last: 'Doe', loc: '3708', status: 'Active',
      email: 'jane@example.com', cell: '555-999-0000',
    })]);
    const [row] = parseLifelenzEmployeeRosterManual(wb);
    const serialized = JSON.stringify(row);
    for (const [label, value] of Object.entries(DANGEROUS)) {
      expect(serialized, `dangerous value for ${label} leaked into parsed output`).not.toContain(value);
    }
  });

  it('the allowed-header map itself names exactly the twelve fields the automated pull extracts — nothing more', () => {
    expect(Object.keys(ROSTER_MANUAL_ALLOWED_HEADERS).sort()).toEqual([
      'cellPhone', 'email', 'firstName', 'hireDate', 'jobTitleCode', 'lastName', 'loc',
      'payRate', 'restaurantStartDate', 'status', 'terminationDate', 'terminationReason',
    ]);
  });
});
