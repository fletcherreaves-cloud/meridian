// @ts-nocheck
// Owner ask, live, 2026-12-08: uploaded an updated Organization Structure workbook with two new
// sheets full of email addresses and asked "let's utilize them somehow to our benefit please."
// mcdok_all_unique_contacts is a deduplicated directory of every @mcdok.com/@emeraldarches.com
// contact seen across several source distribution-list exports -- most of them NOT one of the
// 3 per-store roles (Operator/Supervisor/GM) parseOrgStructureEmails already covers. This feeds
// the same org_email_directory table, widening the invite-flow email-resolution pool.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseOrgStructureContacts, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbWithContactsSheet(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'mcdok_all_unique_contacts');
  return wb;
}

// Shape copied verbatim from the owner's real uploaded sheet (header row 0, no title row above).
const HEADER = ['Full Name', 'First Name', 'Last Name', 'Email', 'Batches Seen', 'Notes'];
const REAL_ROWS = [
  HEADER,
  ['Jalena Doyle', 'Jalena', 'Doyle', 'jalena@mcdok.com', 1, null],
  [null, null, null, 'caitlin@mcdok.com', 1, 'No display name provided'],
  ['Matt Timperley', 'Matt', 'Timperley', 'matt@mcdok.com', 1, 'Multiple emails for person (also: otp3@mcdok.com)'],
  ['Matt Timperley', 'Matt', 'Timperley', 'otp3@mcdok.com', '1, 5', 'Multiple emails for person (also: matt@mcdok.com)'],
  ['Jacob Thorley', 'Jacob', 'Thorley', 'jacob@emeraldarches.com', 5, 'Non-@mcdok.com domain'],
  ['Not An Email', 'Not', 'An Email', 'not-a-real-email', 1, null],
];

describe('parseOrgStructureContacts', () => {
  it('extracts {name,email,roleHint} for every row with a real name and a valid email', () => {
    const rows = parseOrgStructureContacts(wbWithContactsSheet(REAL_ROWS));
    expect(rows).toContainEqual({ name: 'Jalena Doyle', email: 'jalena@mcdok.com', roleHint: 'directory_contact' });
    expect(rows).toContainEqual({ name: 'Jacob Thorley', email: 'jacob@emeraldarches.com', roleHint: 'directory_contact' });
  });

  it('skips a row with no display name at all -- org_email_directory is keyed by name, there is nothing to key on', () => {
    const rows = parseOrgStructureContacts(wbWithContactsSheet(REAL_ROWS));
    expect(rows.find(r => r.email === 'caitlin@mcdok.com')).toBeUndefined();
  });

  it('skips a row whose email does not look like a real email', () => {
    const rows = parseOrgStructureContacts(wbWithContactsSheet(REAL_ROWS));
    expect(rows.find(r => r.name === 'Not An Email')).toBeUndefined();
  });

  it('emits one row per email for a person with multiple emails on file (both under the same name)', () => {
    const rows = parseOrgStructureContacts(wbWithContactsSheet(REAL_ROWS));
    const matt = rows.filter(r => r.name === 'Matt Timperley');
    expect(matt).toHaveLength(2);
    expect(matt.map(r => r.email).sort()).toEqual(['matt@mcdok.com', 'otp3@mcdok.com']);
  });

  it('falls back to First + Last when Full Name is blank', () => {
    const rows = parseOrgStructureContacts(wbWithContactsSheet([
      HEADER,
      [null, 'Alex', 'Rivera', 'alex@mcdok.com', 1, null],
    ]));
    expect(rows).toContainEqual({ name: 'Alex Rivera', email: 'alex@mcdok.com', roleHint: 'directory_contact' });
  });

  it('returns [] when the sheet is absent -- this is an optional sheet, not every Organization Structure upload carries it', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Location Name']]), 'Locations');
    expect(parseOrgStructureContacts(wb)).toEqual([]);
  });

  it('returns [] when the sheet has no Email column at all', () => {
    expect(parseOrgStructureContacts(wbWithContactsSheet([['Full Name', 'Notes'], ['Someone', 'x']]))).toEqual([]);
  });
});
