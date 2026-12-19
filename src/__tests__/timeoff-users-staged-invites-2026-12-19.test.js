// @ts-nocheck
// 2026-12-19 (owner): the Time Off Users panel lists people with an account plus everyone staged, with the
// vacation/PTO/holiday they will get at first sign-in. Above-store people's home store is "Office" (code 99999).
import { describe, it, expect } from 'vitest';
import { buildStagedInviteRows, usersPanelRows, isAboveStoreRow } from '../engine/time-off.js';
import { sName, sNameC, OFFICE_LOC, unpadLoc } from '../constants.js';

const invites = [
  { email: 'Zed@X.com', role: 'gm', stagedName: 'Zed Zulu', stagedLoc: '3708', stagedJobCode: '00641', stagedGrantYear: 2027, stagedVacationDays: 10, stagedPtoDays: 5, stagedHolidayDays: 3, consumedAt: null },
  { email: 'amy@x.com', role: 'owner', stagedName: 'Amy Able', stagedLoc: OFFICE_LOC, consumedAt: null },
  { email: 'used@x.com', role: 'gm', stagedName: 'Signed Up', consumedAt: '2026-12-10T00:00:00Z' },
  { email: 'acct@x.com', role: 'gm', stagedName: 'Has Account', consumedAt: null },
  { email: '', role: 'gm', consumedAt: null },
];
const profiles = [{ id: 'p1', email: 'ACCT@x.com' }];

describe('buildStagedInviteRows', () => {
  const rows = buildStagedInviteRows(invites, { profiles });
  it('lists only waiting invites with an email and no matching account, sorted by name', () => {
    expect(rows.map(r => r.email)).toEqual(['amy@x.com', 'zed@x.com']);
  });
  it('carries name, home store, job code and staged allotments', () => {
    const z = rows.find(r => r.email === 'zed@x.com');
    expect(z).toMatchObject({ key: 'invite:zed@x.com', personId: null, staged: true, name: 'Zed Zulu', loc: '3708', jobTitleCode: '00641', role: 'gm' });
    expect(z.stagedGrant).toEqual({ year: 2027, vacation: 10, pto: 5, holiday: 3 });
  });
  it('falls back to the email when no name was staged, and handles empty input', () => {
    expect(buildStagedInviteRows([{ email: 'n@x.com', consumedAt: null }])[0].name).toBe('n@x.com');
    expect(buildStagedInviteRows(null)).toEqual([]);
  });
});

describe('usersPanelRows', () => {
  it('keeps people with an account, drops LifeLenz-only people, and appends staged invites', () => {
    const roster = [{ key: 'a', personId: 'p1', name: 'Acct' }, { key: 'b', personId: null, name: 'LifeLenz Only' }];
    const staged = [{ key: 'invite:x', personId: null, staged: true, name: 'Staged' }];
    expect(usersPanelRows(roster, staged).map(r => r.key)).toEqual(['a', 'invite:x']);
  });
});

describe('Office home store', () => {
  it('is labeled Office, padded or not, and survives the number-based store helpers', () => {
    expect(sName(OFFICE_LOC)).toBe('Office');
    expect(sNameC('0099999')).toBe('Office');
    expect(unpadLoc(OFFICE_LOC)).toBe(OFFICE_LOC);
  });
  it('leaves real store names alone', () => {
    expect(sName('3708')).toContain('3708');
    expect(sName('3708')).not.toBe('Office');
  });
});

describe('Office / Above Store filter', () => {
  it('matches an Office home store or an above-store role, not a store manager', () => {
    expect(isAboveStoreRow({ role: 'sm_am_dm', loc: OFFICE_LOC })).toBe(true);
    expect(isAboveStoreRow({ role: 'owner', loc: null })).toBe(true);
    expect(isAboveStoreRow({ role: 'maintenance', loc: '3708' })).toBe(true);
    expect(isAboveStoreRow({ role: 'gm', loc: '3708' })).toBe(false);
    expect(isAboveStoreRow({ role: 'sm_am_dm', loc: '3708' })).toBe(false);
    expect(isAboveStoreRow(null)).toBe(false);
  });
});

import { inviteAcceptanceReport } from '../engine/time-off.js';
describe('Invite Status shows the staged name, then the email', () => {
  it('a staged invite with no account carries its staged name', () => {
    const r = inviteAcceptanceReport({ pendingInvites: [{ email: 'dee@x.com', stagedName: 'Dee Dept', role: 'sm_am_dm', consumedAt: null }], profiles: [], lastLogins: {} });
    const row = r.rows.find(x => x.email === 'dee@x.com');
    expect(row.name).toBe('Dee Dept');
  });
  it('an account name still wins over the staged name', () => {
    const r = inviteAcceptanceReport({ pendingInvites: [{ email: 'gm@x.com', stagedName: 'Old Name', consumedAt: '2026-12-19T00:00:00Z' }], profiles: [{ id: 'p1', email: 'gm@x.com', name: 'Real Name' }], lastLogins: {} });
    expect(r.rows.find(x => x.email === 'gm@x.com').name).toBe('Real Name');
  });
});

import { inviteAcceptanceReportCsvRows } from '../engine/time-off.js';
describe('Invite Status location', () => {
  it('carries the staged home store and exports it as a Location column', () => {
    const r = inviteAcceptanceReport({ pendingInvites: [{ email: 'own@x.com', stagedName: 'Olive Owner', stagedLoc: OFFICE_LOC, consumedAt: null }], profiles: [], lastLogins: {} });
    expect(r.rows[0].loc).toBe(OFFICE_LOC);
    const csv = inviteAcceptanceReportCsvRows(r, { locLabelOf: sName });
    expect(csv.headers.slice(0, 3)).toEqual(['Name', 'Email', 'Location']);
    expect(csv.rows[0].slice(0, 3)).toEqual(['Olive Owner', 'own@x.com', 'Office']);
  });
});

import { activeRoutingRows } from '../engine/time-off.js';
describe('activeRoutingRows: never route to a disabled or merged account', () => {
  const rows = [
    { id: 'r1', approverPersonId: 'gone', loc: null, personId: null, patch: null, stepOrder: 1 },
    { id: 'r2', approverPersonId: 'live', loc: '3708', personId: null, patch: null, stepOrder: 1 },
    { id: 'r3', approverPersonId: 'merged', loc: '3708', personId: null, patch: null, stepOrder: 2 },
  ];
  const profiles = [{ id: 'gone', disabled_at: '2026-12-19T00:00:00Z' }, { id: 'live' }, { id: 'merged', merged_into: 'live' }];
  it('drops rules whose approver is disabled or merged away', () => {
    expect(activeRoutingRows(rows, profiles).map(r => r.id)).toEqual(['r2']);
  });
  it('keeps every rule when no account is disabled', () => {
    expect(activeRoutingRows(rows, [{ id: 'gone' }, { id: 'live' }, { id: 'merged' }]).length).toBe(3);
  });
});
