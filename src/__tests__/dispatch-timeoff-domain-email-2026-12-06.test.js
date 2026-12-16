// @ts-nocheck
// Work-domain email directory (owner ask, 2026-12-06): "for all employees who have a mcdok or
// emerald arches domain email, use that as preferred email... these emails come from org
// structure file. others have them as well and we can add them as we get them."
//
// ⚠️ PRECEDENCE FLIPPED (owner ask, 2026-12-09): the owner told every GM/Supervisor at the 2027
// planning meeting that invites would use their LifeLenz email on file. LifeLenz email now wins
// as preferredEmail UNLESS it's a placeholder LifeLenz itself generates to satisfy its own
// required-field validation (`@noop.lifelenz.net` -- measured live, 15 real rows carry this exact
// domain), in which case the work-domain email (this file's own subject) is the fallback. The
// FIRST test below used to assert the old (domain-always-wins) precedence; it's rewritten to
// match the new rule, not left stale -- see dispatch-timeoff-lifelenz-email-default-2026-12-09
// .test.js for the full precedence/synthetic-detection test suite this correction belongs with.
//
// Covers:
//   1. parseOrgStructureEmails (src/parsers/index.js) -- extracting {loc, name, email, roleHint}
//      from the Organization Structure workbook's Operator/Supervisor/GM email columns.
//   2. buildEligibleRoster's domainEmail/preferredEmail resolution (src/engine/time-off.js) --
//      the org-structure-file email is kept as a FALLBACK (now, not the default winner) against
//      the LifeLenz-contact email, and neither is ever dropped.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseOrgStructureEmails, ensureParsersXLSXReady } from '../parsers/index.js';
import { buildEligibleRoster } from '../engine/time-off.js';

await ensureParsersXLSXReady();

function wbWithLocationsSheet(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Locations');
  return wb;
}

// Column order/headers copied verbatim from the owner's real Organization_Structure.xlsx
// (data/org-structure/README.md's own documented "Locations" column list) -- OperatorEmail2
// covers a co-owner sharing the "Owner/Operator" name field (e.g. "Rick/Kathy Thorley").
const HEADER = ['Location Name', 'Owner/Operator', 'OperatorEmail', 'OperatorEmail2', 'Organization', 'Supervisor', 'Effective Date', 'SupEmail', 'GM', 'GMEmail', 'Email Domain'];
// Row 0 is a title/legend row in the real file (header is row index 1) -- same convention
// finding-store-tax-rates-2026-12-03.test.js's own fixture uses for the identical sheet.
const REAL_ROWS = [
  ['Location Profile'],
  HEADER,
  [3708, 'Ryan Thorley', 'u12@meridian.test', null, 'MCDOK', 'Robert Spencer', null, 'u11@meridian.test', 'Cinthya Armedariz', 'u02@meridian.test', 'meridian.test'],
  [5985, 'Rick/Kathy Thorley', 'u10@meridian.test', 'u07@meridian.test', 'MCDOK', 'Ashley Podraza', null, 'u01@meridian.test', 'Stacey Hyatt', 'u13@meridian.test', 'meridian.test'],
  [6972, 'Ryan Thorley', 'u12@meridian.test', null, 'MCDOK', 'Robert Spencer', null, 'u11@meridian.test', 'Nick Rice', 'u09@meridian.test', 'meridian.test'], // Robert Spencer repeats -- same supervisor, 2nd store
  ['Above Store', 'Hugh Bonner', 'u04@meridian.test', null, 'MCDOK', null, null, null, null, null, 'meridian.test'], // not a real store -- excluded (same STORE_NAMES gate as count-days/tax-rates)
  [6178, 'Jacob Thorley', 'u05@ea.meridian.test', null, 'Emerald Arches', 'Mary Ratliff', null, 'u08@ea.meridian.test', 'Janet Jeter', 'u06@ea.meridian.test', 'ea.meridian.test'],
];

describe('parseOrgStructureEmails', () => {
  it('extracts operator/supervisor/gm {name,email,roleHint} rows per real store, OperatorEmail2 as a second row under the same name', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet(REAL_ROWS));
    const r3708 = rows.filter(r => r.loc === '3708');
    expect(r3708).toContainEqual({ loc: '3708', name: 'Ryan Thorley', email: 'u12@meridian.test', roleHint: 'operator' });
    expect(r3708).toContainEqual({ loc: '3708', name: 'Robert Spencer', email: 'u11@meridian.test', roleHint: 'supervisor' });
    expect(r3708).toContainEqual({ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' });

    const r5985 = rows.filter(r => r.loc === '5985');
    expect(r5985).toContainEqual({ loc: '5985', name: 'Rick/Kathy Thorley', email: 'u10@meridian.test', roleHint: 'operator' });
    expect(r5985).toContainEqual({ loc: '5985', name: 'Rick/Kathy Thorley', email: 'u07@meridian.test', roleHint: 'operator' });
  });

  it('a supervisor overseeing multiple stores emits one row per store (dedup is the caller\'s job, not the parser\'s)', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet(REAL_ROWS));
    const robertRows = rows.filter(r => r.name === 'Robert Spencer');
    expect(robertRows).toHaveLength(2);
    expect(robertRows.every(r => r.email === 'u11@meridian.test')).toBe(true);
  });

  it('skips the "Above Store" row (not a real store -- same STORE_NAMES gate as parseOrgStructureCountDays)', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet(REAL_ROWS));
    expect(rows.some(r => r.name === 'Hugh Bonner')).toBe(false);
  });

  it('a Florida store (ea.meridian.test domain) parses the same way as an Oklahoma one', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet(REAL_ROWS));
    expect(rows).toContainEqual({ loc: '6178', name: 'Jacob Thorley', email: 'u05@ea.meridian.test', roleHint: 'operator' });
    expect(rows).toContainEqual({ loc: '6178', name: 'Janet Jeter', email: 'u06@ea.meridian.test', roleHint: 'gm' });
  });

  it('returns [] when the Locations sheet is missing, or none of the three email columns exist', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), 'SomeOtherSheet');
    expect(parseOrgStructureEmails(wb)).toEqual([]);
    expect(parseOrgStructureEmails(wbWithLocationsSheet([['Location Name', 'Owner/Operator'], [3708, 'Ryan Thorley']]))).toEqual([]);
  });

  it('a non-email-shaped cell value (typo, blank) is skipped, not emitted as a garbage row', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet([
      ['Location Profile'], HEADER,
      [9999, 'Someone', 'not-an-email', null, 'MCDOK', 'Nobody', null, '', 'GM Name', 'u03@meridian.test', 'meridian.test'],
    ]));
    // Real store? 9999 isn't a real NSN either, so this also exercises the STORE_NAMES gate --
    // swap in a real loc to isolate the email-shape check specifically.
    expect(rows).toEqual([]);
  });

  it('a real store with a malformed operator/supervisor email is skipped for that role only, GM still extracted', () => {
    const rows = parseOrgStructureEmails(wbWithLocationsSheet([
      ['Location Profile'], HEADER,
      [3708, 'Ryan Thorley', 'not-an-email', null, 'MCDOK', 'Robert Spencer', null, '', 'Cinthya Armedariz', 'u02@meridian.test', 'meridian.test'],
    ]));
    expect(rows).toEqual([{ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' }]);
  });
});

describe('buildEligibleRoster -- domain email preference (owner ask, 2026-12-06; precedence flipped 2026-12-09)', () => {
  it('a real LifeLenz contact email now wins as preferredEmail over the work-domain email, with both kept distinct', () => {
    const profiles = [{ id: 'u1', name: 'Cinthya Armedariz', role: 'gm', person: 'geid-1', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-1', email: 'cinthya.personal@gmail.com', cellPhone: '555-1111' }];
    const orgEmails = [{ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact, orgEmails });
    const row = roster.find(r => r.name === 'Cinthya Armedariz');
    expect(row.domainEmail).toBe('u02@meridian.test');
    expect(row.email).toBe('cinthya.personal@gmail.com'); // never dropped -- "list both in user profile"
    expect(row.preferredEmail).toBe('cinthya.personal@gmail.com'); // LifeLenz wins now
  });

  it('a placeholder LifeLenz email (@noop.lifelenz.net) falls through to the work-domain email instead', () => {
    const profiles = [{ id: 'u1b', name: 'Cinthya Armedariz', role: 'gm', person: 'geid-1b', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-1b', email: 'geid-1b@noop.lifelenz.net', cellPhone: '555-1111' }];
    const orgEmails = [{ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact, orgEmails });
    const row = roster.find(r => r.name === 'Cinthya Armedariz');
    expect(row.email).toBe('geid-1b@noop.lifelenz.net'); // still shown, never hidden
    expect(row.preferredEmail).toBe('u02@meridian.test'); // but never picked as preferred
  });

  it('with no domain-email match, preferredEmail falls back to the ordinary contact/profile email', () => {
    const profiles = [{ id: 'u2', name: 'Someone Else', role: 'gm', accessible_locs: ['5183'], email: 'someone@example.com' }];
    const roster = buildEligibleRoster({ profiles, orgEmails: [{ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' }] });
    const row = roster.find(r => r.name === 'Someone Else');
    expect(row.domainEmail).toBe(null);
    expect(row.preferredEmail).toBe('someone@example.com');
  });

  it('name matching is case/whitespace-insensitive, same normalization as the existing rosterByName match', () => {
    const profiles = [{ id: 'u3', name: '  cinthya ARMEDARIZ  ', role: 'gm', accessible_locs: ['3708'] }];
    const roster = buildEligibleRoster({ profiles, orgEmails: [{ loc: '3708', name: 'Cinthya Armedariz', email: 'u02@meridian.test', roleHint: 'gm' }] });
    expect(roster[0].domainEmail).toBe('u02@meridian.test');
  });

  it('no orgEmails at all (the directory has never been uploaded) never breaks resolution -- preferredEmail is just the ordinary email', () => {
    const profiles = [{ id: 'u4', name: 'Nobody Special', role: 'gm', accessible_locs: ['3708'], email: 'nobody@example.com' }];
    const roster = buildEligibleRoster({ profiles });
    expect(roster[0].domainEmail).toBe(null);
    expect(roster[0].preferredEmail).toBe('nobody@example.com');
  });
});
