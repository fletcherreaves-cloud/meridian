// @ts-nocheck
// Time Off staging import (2026-12-19). Synthetic people, emails and stores only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  isStagingSheet, parseStagingSheet, resolveStagingRole, resolveStagingAccess, resolveStagingStores, resolveHomeStore,
  resolveAssignedPatch, resolveJobCode, parseSheetDate, parseOverrideDays, matchLifelenzPerson, buildContactIndex,
  chooseStagingEmail, resolveApprover, buildStagingPreview, stagingPlanFor, planApproverRouting, STAGING_GRANT_YEAR,
  computeStagedAllotment,
} from '../engine/timeoff-staging.js';
import { GRANT_TABLE_BY_JOB_CODE, roleTableFromTiers } from '../engine/time-off-grants.js';
import { allStoresAccessFor, isUnrestrictedStoreRole } from '../engine/accessible-locs.js';
import { desiredLocsFor, buildInviteCsvTemplateRows } from '../engine/bulk-onboarding.js';
import { activeStoreLocs, STORE_NAMES } from '../constants.js';
import { writeStagingPlan } from '../lib/timeoff-staging-io.js';

const HEADERS = 'Name,Email,Role,Position Tag,Store(s),Account Access,Home Store,First Email Approver,Second Email Approver,Third Email Approver,Job Code or Job Title,Hire Date,2027 PTO Override,2027 Vacation Override';
const STORES = { '1001': 'Alpha Town', '1002': 'Beta City', '1003': 'Gamma Falls', '1004': 'Delta Ridge', '1009': 'Closed Corner' };
const ACTIVE = ['1001', '1002', '1003', '1004'];
const STATE = { '1001': 'OK', '1002': 'OK', '1003': 'FL', '1004': 'OK' };
const GROUPS = { supervisor: { 'Zoë Supervisor': ['1001', '1002'] }, om: {}, do: { 'Dana Director': ['1001', '1002', '1003', '1004'] }, operator: {} };
// Same shape as the live benefit tiers (measured 2026-12-19): the GM tier also matches above-store roles.
const ROLE_TABLE = roleTableFromTiers([
  { label: 'GM / Area Supervisor (Dept 30)', vacationSchedule: [{ weeks: 2, afterYears: 1 }], ptoDaysPerYear: 5, holidaysPerYear: 3, roles: ['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin'] },
  { label: 'Maintenance Department', vacationSchedule: [{ weeks: 2, afterYears: 1 }], ptoDaysPerYear: 0, holidaysPerYear: 0, roles: ['maintenance'] },
]);
const baseCtx = (over = {}) => ({
  profiles: [], pendingInvites: [], roster: [], contacts: [], storeNames: STORES, activeLocs: ACTIVE,
  stateOfLoc: l => STATE[l] || null, groupMaps: GROUPS, jobCodeTable: GRANT_TABLE_BY_JOB_CODE, roleTable: ROLE_TABLE, ...over,
});

describe('template and sheet parsing', () => {
  it('the downloaded template is recognized as a staging sheet', () => {
    const { headers } = buildInviteCsvTemplateRows();
    expect(headers).toHaveLength(14);
    expect(isStagingSheet(headers.join(','))).toBe(true);
  });
  it('a plain 6-column CSV is not a staging sheet', () => {
    expect(isStagingSheet('Name,Email,Role,Position Tag,Store(s),Account Access\nA B,a@example.com,gm,GM,1001,Full access')).toBe(false);
  });
  it('reads all 14 columns, including the misspelled "2027 Vacation Overide"', () => {
    const text = HEADERS.replace('Vacation Override', 'Vacation Overide') +
      '\nAlex Sample,,GENERAL MANAGER,GM,1001,Time Off only,1001,Zoë Supervisor,Dana Director,NOT USED,00641,3/4/2019,4,10';
    const { rows, missingColumns } = parseStagingSheet(text);
    expect(missingColumns).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rowNum: 2, name: 'Alex Sample', sheetEmail: '', roleRaw: 'GENERAL MANAGER', positionTag: 'GM', storesRaw: '1001',
      accessRaw: 'Time Off only', homeStoreRaw: '1001', approverRaw: ['Zoë Supervisor', 'Dana Director', 'NOT USED'],
      jobRaw: '00641', hireRaw: '3/4/2019', ptoRaw: '4', vacationRaw: '10',
    });
  });
  it('skips fully blank lines and keeps a row that has only a name', () => {
    const { rows } = parseStagingSheet(HEADERS + '\n,,,,,,,,,,,,,\nOnly Name,,,,,,,,,,,,,');
    expect(rows.map(r => r.name)).toEqual(['Only Name']);
  });
});

describe('role mapping', () => {
  it.each([
    ['GENERAL MANAGER', 'gm'], ['GENERAL MANAGER W/ MGR PUNCHES', 'gm'], ['General Manager w/ Crew Punches', 'gm'], ['GM', 'gm'],
    ['AGM', 'sm_am_dm'], ['CSM', 'sm_am_dm'], ['KDM', 'sm_am_dm'], ['PDM', 'sm_am_dm'], ['GDM', 'sm_am_dm'],
    ['Cert. Swing Mgr.', 'sm_am_dm'], ['Dept Mgr II w/ Crew Punches', 'sm_am_dm'], ['Department Manager III', 'sm_am_dm'],
    ['Kitchen Department Manager', 'sm_am_dm'],
    ['AS', 'area_supervisor'], ['Area Supervisor', 'area_supervisor'], ['DO', 'do'], ['OM', 'om'], ['Owner', 'owner'],
    ['office_staff', 'office_staff'], ['Office Staff', 'office_staff'],
  ])('%s -> %s', (raw, id) => { expect(resolveStagingRole(raw).roleId).toBe(id); });
  it('department words are flagged with suggestions, never guessed', () => {
    const m = resolveStagingRole('Maintenance');
    expect(m.roleId).toBeNull();
    expect(m.suggestions).toEqual(['maintenance', 'office_staff']);
    expect(resolveStagingRole('IT/Tech').suggestions[0]).toBe('it_tech');
    expect(resolveStagingRole('RGR Specialist').suggestions[0]).toBe('store_support');
    expect(resolveStagingRole('Consultant/Admin Specialist')).toMatchObject({ roleId: null, suggestions: ['office_staff'] });
    expect(resolveStagingRole('People Lead').suggestions[0]).toBe('people_training');
  });
  it('store maintenance titles are excluded from this import', () => {
    expect(resolveStagingRole('Primary Main. Person').excluded).toBe(true);
    expect(resolveStagingRole('Backup Maintenance Person').excluded).toBe(true);
  });
  it('blank is unresolved', () => { expect(resolveStagingRole('').roleId).toBeNull(); });
});

describe('account access', () => {
  it('maps the three values the owner uses', () => {
    expect(resolveStagingAccess('Time Off only')).toMatchObject({ accessType: 'timeoff_only', grantAdmin: false, superAdmin: false });
    expect(resolveStagingAccess('Full Access')).toMatchObject({ accessType: 'full', grantAdmin: false });
    expect(resolveStagingAccess('Time Off only - Super Admin')).toMatchObject({ accessType: 'timeoff_only', grantAdmin: true, superAdmin: true });
  });
  it('blank defaults to Time Off only and says so; nonsense is an error', () => {
    expect(resolveStagingAccess('')).toMatchObject({ accessType: 'timeoff_only', defaulted: true });
    expect(resolveStagingAccess('sometimes').error).toBeTruthy();
  });
});

describe('active-store helper (the "All stores" bug)', () => {
  it('excludes the closed store 18213 and keeps NULL only for admin/owner', () => {
    const list = allStoresAccessFor('gm');
    expect(list).toEqual(activeStoreLocs());
    expect(list).not.toContain('18213');
    expect(Object.keys(STORE_NAMES)).toContain('18213');
    expect(list.length).toBeGreaterThan(20);
    expect(allStoresAccessFor('owner')).toBeNull();
    expect(allStoresAccessFor('admin')).toBeNull();
    expect(isUnrestrictedStoreRole('vp')).toBe(false);
    expect(allStoresAccessFor('vp')).toEqual(activeStoreLocs());
  });
  it('desiredLocsFor("all", ..., role) goes through it; without a role it keeps the old NULL', () => {
    expect(desiredLocsFor('all', [], 'gm')).toEqual(activeStoreLocs());
    expect(desiredLocsFor('all', [], 'owner')).toBeNull();
    expect(desiredLocsFor('all', ['3708'])).toBeNull();
  });
  it('all three invite paths (and the two roster invite paths) call it instead of saving NULL', () => {
    const read = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
    const admin = read('views/admin.js'), timeOff = read('views/time-off.js'), bulk = read('views/bulk-import.js');
    expect(admin).toMatch(/const accessLocs = locValue\.level === 'all' \? allStoresAccessFor\(role\)/);
    expect(timeOff).toMatch(/const accessLocs = locValue\.level === 'all' \? allStoresAccessFor\(role\)/);
    expect(timeOff).toMatch(/storeScope === 'all' \? allStoresAccessFor\(role\)/);
    expect(timeOff).toMatch(/inviteStoreScope === 'all' \? allStoresAccessFor\(inviteRole\)/);
    expect(bulk).toMatch(/desiredLocsFor\(row\.storeScope, row\.locs, row\.role\)/);
    expect(admin).not.toMatch(/const accessLocs = locValue\.level === 'all' \? null/);
    expect(timeOff).not.toMatch(/const accessLocs = locValue\.level === 'all' \? null : locationSelectorLocs/);
  });
});

describe('store resolution', () => {
  const opt = (over = {}) => ({ storeNames: STORES, activeLocs: ACTIVE, stateOfLoc: l => STATE[l], groupMaps: GROUPS, ...over });
  it('ALL is the active list below owner, NULL for owner', () => {
    expect(resolveStagingStores('ALL', opt({ roleId: 'gm' })).locs).toEqual(ACTIVE);
    expect(resolveStagingStores('ALL', opt({ roleId: 'owner' })).locs).toBeNull();
  });
  it('a state code is every active store in that state', () => {
    expect(resolveStagingStores('OK', opt({ roleId: 'do' })).locs).toEqual(['1001', '1002', '1004']);
  });
  it('Assigned Patch resolves from the org-chart map by the person\'s own name (accents tolerated)', () => {
    expect(resolveStagingStores('Assigned Patch', opt({ roleId: 'area_supervisor', personName: 'Zoe Supervisor' })).locs).toEqual(['1001', '1002']);
    expect(resolveStagingStores('Assigned Patch', opt({ roleId: 'area_supervisor', personName: 'Nobody Here' })).error).toMatch(/no patch found/);
  });
  it('store numbers and names resolve; a closed or unknown store is an error', () => {
    expect(resolveStagingStores('1001, Beta City', opt({ roleId: 'gm' })).locs).toEqual(['1001', '1002']);
    expect(resolveStagingStores('1009', opt({ roleId: 'gm' })).error).toMatch(/1009/);
  });
  it('blank uses the home store below owner, NULL for owner, error with no home store', () => {
    expect(resolveStagingStores('', opt({ roleId: 'gm', homeLoc: '1003' }))).toMatchObject({ locs: ['1003'] });
    expect(resolveStagingStores('', opt({ roleId: 'owner' })).locs).toBeNull();
    expect(resolveStagingStores('', opt({ roleId: 'gm' })).error).toBeTruthy();
  });
  it('home store must be exactly one active store', () => {
    expect(resolveHomeStore('Alpha Town', opt())).toEqual({ loc: '1001' });
    expect(resolveHomeStore('1009', opt()).error).toMatch(/closed/);
    expect(resolveHomeStore('1001, 1002', opt()).error).toMatch(/more than one/);
    expect(resolveHomeStore('', opt())).toMatchObject({ blank: true });
  });
  it('an ambiguous patch name is an error, not a pick', () => {
    const g = { supervisor: { 'Sam Same': ['1001'], 'Sam  SAME': ['1003'] } };
    expect(resolveAssignedPatch('Sam Same', 'area_supervisor', g).error).toMatch(/more than one/);
  });
});

describe('job code, hire date, overrides', () => {
  it('job codes and LifeLenz job titles', () => {
    expect(resolveJobCode('641')).toMatchObject({ code: '00641' });
    expect(resolveJobCode('GENERAL MANAGER W/ MGR PUNCHES')).toMatchObject({ code: '00045' });
    expect(resolveJobCode('Chief Fun Officer')).toMatchObject({ code: null });
    expect(resolveJobCode('Chief Fun Officer').note).toBeTruthy();
  });
  it('dates', () => {
    expect(parseSheetDate('3/4/2019').date).toBe('2019-03-04');
    expect(parseSheetDate('2019-03-04').date).toBe('2019-03-04');
    expect(parseSheetDate('3/4/19').date).toBe('2019-03-04');
    expect(parseSheetDate('43528').date).toBe('2019-03-04');
    expect(parseSheetDate('2/30/2019').error).toBeTruthy();
  });
  it('override days', () => {
    expect(parseOverrideDays('5', 'x')).toEqual({ days: 5 });
    expect(parseOverrideDays('2.5 days', 'x')).toEqual({ days: 2.5 });
    expect(parseOverrideDays('', 'x')).toEqual({ days: null });
    expect(parseOverrideDays('lots', 'x').error).toBeTruthy();
  });
});

describe('LifeLenz email default', () => {
  const roster = [
    { loc: '0001001', personKey: 'p1', fullName: 'Alex Sample', jobTitleCode: '00641', status: 'Active' },
    { loc: '0001002', personKey: 'p2', fullName: 'Pat Placeholder', jobTitleCode: '00647', status: 'Active' },
    { loc: '0001001', personKey: 'p3', fullName: 'Twin Name', jobTitleCode: '00647', status: 'Active' },
    { loc: '0001002', personKey: 'p4', fullName: 'Twin Name', jobTitleCode: '00647', status: 'Active' },
    { loc: '0001003', personKey: 'p5', fullName: 'Gone Person', jobTitleCode: '00641', status: 'Terminated' },
    { loc: '0001004', personKey: 'p6', fullName: 'Married Newname', jobTitleCode: '00641', status: 'Active' },
    { loc: '0001003', personKey: 'p7', fullName: 'Moved Around', jobTitleCode: '00647', status: 'Active' },
  ];
  const contacts = [
    { loc: '0001001', personKey: 'p1', email: 'alex.ll@example.com' },
    { loc: '0001002', personKey: 'p2', email: 'x123@noop.lifelenz.net' },
    { loc: '0001001', personKey: 'p3', email: 'twin1@example.com' },
    { loc: '0001002', personKey: 'p4', email: 'twin2@example.com' },
    { loc: '0001003', personKey: 'p5', email: 'gone@example.com' },
    { loc: '0001004', personKey: 'p6', email: 'newname@example.com' },
    { loc: '0001003', personKey: 'p7', email: 'moved@example.com' },
  ];
  const ci = buildContactIndex(contacts);
  it('a unique name match at the home store is used', () => {
    const ll = matchLifelenzPerson({ name: 'alex  SAMPLE', homeLoc: '1001' }, { roster, contactIndex: ci });
    expect(ll).toMatchObject({ status: 'match', email: 'alex.ll@example.com' });
    expect(chooseStagingEmail({ sheetEmail: 'alex.sheet@example.com', ll })).toMatchObject({ email: 'alex.ll@example.com', source: 'lifelenz' });
  });
  it('a name unique across the roster but at another store still matches, and says so', () => {
    const ll = matchLifelenzPerson({ name: 'Moved Around', homeLoc: '1001' }, { roster, contactIndex: ci });
    expect(ll).toMatchObject({ status: 'match', email: 'moved@example.com', via: 'name at another store' });
  });
  it('a placeholder address is never used; the sheet email is', () => {
    const ll = matchLifelenzPerson({ name: 'Pat Placeholder', homeLoc: '1002' }, { roster, contactIndex: ci });
    expect(ll.status).toBe('noop_only');
    expect(chooseStagingEmail({ sheetEmail: 'pat@example.com', ll })).toMatchObject({ email: 'pat@example.com', source: 'sheet' });
    const none = chooseStagingEmail({ sheetEmail: '', ll });
    expect(none.email).toBeNull();
    expect(none.reason).toMatch(/placeholder/);
  });
  it('a sheet email that is itself a placeholder is not used', () => {
    expect(chooseStagingEmail({ sheetEmail: 'q@noop.lifelenz.net', ll: { status: 'none' } }).email).toBeNull();
  });
  it('two people with one name (no home-store tie-break) is ambiguous, so the sheet email wins', () => {
    const ll = matchLifelenzPerson({ name: 'Twin Name', homeLoc: '1003' }, { roster, contactIndex: ci });
    expect(ll).toMatchObject({ status: 'ambiguous', count: 2 });
    expect(chooseStagingEmail({ sheetEmail: 'twin@example.com', ll }).source).toBe('sheet');
    expect(matchLifelenzPerson({ name: 'Twin Name', homeLoc: '1002' }, { roster, contactIndex: ci }).email).toBe('twin2@example.com');
  });
  it('terminated people never match', () => {
    expect(matchLifelenzPerson({ name: 'Gone Person', homeLoc: '1003' }, { roster, contactIndex: ci }).status).toBe('none');
  });
  it('the job-code fallback is shown but never used by default; the admin can switch to it', () => {
    const ll = matchLifelenzPerson({ name: 'Maiden Oldname', homeLoc: '1004', jobCode: '00641' }, { roster, contactIndex: ci });
    expect(ll).toMatchObject({ status: 'job_code', email: 'newname@example.com' });
    expect(chooseStagingEmail({ sheetEmail: 'old@example.com', ll })).toMatchObject({ email: 'old@example.com', canUseLifelenz: true });
    expect(chooseStagingEmail({ sheetEmail: 'old@example.com', ll, choice: 'lifelenz' }).email).toBe('newname@example.com');
  });
  it('the per-row switch can force the sheet email over a confident match', () => {
    const ll = matchLifelenzPerson({ name: 'Alex Sample', homeLoc: '1001' }, { roster, contactIndex: ci });
    expect(chooseStagingEmail({ sheetEmail: 'alex.sheet@example.com', ll, choice: 'sheet' })).toMatchObject({ email: 'alex.sheet@example.com', source: 'sheet' });
  });
  it('a blank sheet Email is fine when LifeLenz has the address, and a blocker when it does not', () => {
    const text = HEADERS + '\nAlex Sample,,GM,GM,1001,Time Off only,1001,,,,00641,1/2/2018,,\nNo Match Person,,GM,GM,1002,Time Off only,1002,,,,00641,1/2/2018,,';
    const rows = buildStagingPreview(parseStagingSheet(text).rows, baseCtx({ roster, contacts }));
    expect(rows[0]).toMatchObject({ status: 'ready' });
    expect(rows[0].emailPick.email).toBe('alex.ll@example.com');
    expect(rows[1].status).toBe('attention');
    expect(rows[1].blockers.join(' ')).toMatch(/No email/);
  });
});

describe('approvers', () => {
  const pool = [
    { name: 'Zoë Supervisor', email: 'zoe@example.com', source: 'account' },
    { name: 'Dana Director', email: 'dana@example.com', source: 'sheet' },
    { name: 'Chris Common', email: 'chris1@example.com', source: 'sheet' },
    { name: 'Chris Common', email: 'chris2@example.com', source: 'account' },
    { name: 'Nomail Person', email: null, source: 'sheet' },
    { name: '', email: 'staged@example.com', source: 'staged' },
  ];
  it('unique names resolve, with accents, case and a doubled letter tolerated', () => {
    expect(resolveApprover('zoe supervisor', pool)).toMatchObject({ status: 'ok', email: 'zoe@example.com' });
    expect(resolveApprover('Zoë Supervisor', pool)).toMatchObject({ status: 'ok', email: 'zoe@example.com', via: 'name' });
    expect(resolveApprover('Danna Director', pool)).toMatchObject({ status: 'ok', email: 'dana@example.com', via: 'name (spelling variant)' });
  });
  it('NOT USED and blank mean no approver', () => {
    expect(resolveApprover('NOT USED', pool).status).toBe('none');
    expect(resolveApprover('', pool).status).toBe('none');
    expect(resolveApprover('n/a', pool).status).toBe('none');
  });
  it('ambiguous and unmatched names are flagged, never picked', () => {
    expect(resolveApprover('Chris Common', pool)).toMatchObject({ status: 'ambiguous', candidates: ['chris1@example.com', 'chris2@example.com'] });
    expect(resolveApprover('Nobody Known', pool).status).toBe('unmatched');
    expect(resolveApprover('Nomail Person', pool).status).toBe('unmatched');
  });
  it('an email resolves only when it is an account, a sheet row or a staged invite', () => {
    expect(resolveApprover('STAGED@example.com', pool)).toMatchObject({ status: 'ok', email: 'staged@example.com' });
    expect(resolveApprover('stranger@example.com', pool).status).toBe('unmatched');
  });
  it('a person cannot approve themselves', () => {
    expect(resolveApprover('Zoë Supervisor', pool, { selfEmail: 'zoe@example.com' }).status).toBe('self');
  });
});

describe('preview rows', () => {
  const profiles = [{ id: 'u-zoe', name: 'Zoë Supervisor', email: 'zoe@example.com', role: 'area_supervisor' }];
  const text = HEADERS + '\n' + [
    'Alex Sample,alex@example.com,GENERAL MANAGER,GM,,Time Off only,1001,Zoe Supervisor,Dana Director,NOT USED,00641,3/4/2019,4,',
    'Dana Director,dana@example.com,DO,DO,ALL,Full Access,1001,NOT USED,,,,,,',
    'Morgan Maint,morgan@example.com,Maintenance,Maintenance,ALL,Time Off only,1002,Dana Director,,,,,,',
    'Owen Owner,owen@example.com,Owner,,ALL,Time Off only - Super Admin,,,,,,,,',
  ].join('\n');
  const parsed = parseStagingSheet(text).rows;
  it('computes status, approvers and the write plan without writing anything', () => {
    const rows = buildStagingPreview(parsed, baseCtx({ profiles }));
    const [alex, dana, morgan, owen] = rows;
    expect(alex.status).toBe('ready');
    expect(alex.stores.locs).toEqual(['1001']);
    expect(alex.approvers.map(a => a.email || a.status)).toEqual(['zoe@example.com', 'dana@example.com', 'none']);
    expect(alex.plan.pendingRow).toMatchObject({
      role: 'gm', accessible_locs: ['1001'], access_type: 'timeoff_only', staged_loc: '1001', staged_hire_date: '2019-03-04',
      staged_job_title_code: '00641', staged_grant_year: STAGING_GRANT_YEAR,
      staged_pto_days: 4, staged_vacation_days: 10, staged_holiday_days: 3, staged_grant_source: 'manual',
    });
    expect(alex.allotment.computed).toEqual({ vacation: 10, pto: 5, holiday: 3 });
    expect(alex.plan.chain).toEqual([{ stepOrder: 1, approverEmail: 'zoe@example.com' }, { stepOrder: 2, approverEmail: 'dana@example.com' }]);
    expect(dana.status).toBe('ready');
    expect(dana.plan.pendingRow.accessible_locs).toEqual(ACTIVE);
    expect(dana.plan.pendingRow).toMatchObject({ staged_grant_year: STAGING_GRANT_YEAR, staged_vacation_days: 10, staged_pto_days: 5, staged_holiday_days: 3, staged_grant_source: 'auto' });
    expect(dana.allotment.source).toBe('role');
    expect(morgan.status).toBe('attention');
    expect(morgan.roleSuggestions).toEqual(['maintenance', 'office_staff']);
    expect(owen.status).toBe('attention');
    expect(owen.blockers.join(' ')).toMatch(/owner-level/i);
    expect(owen.notes.join(' ')).toMatch(/does not apply to owner/);
    expect(owen.stores.locs).toBeNull();
  });
  it('admin edits clear the flags: picking a role, confirming owner and super admin', () => {
    const rows = buildStagingPreview(parsed, baseCtx({ profiles }), {
      4: { roleId: 'maintenance' }, 5: { confirmTopRole: true, confirmSuperAdmin: true },
    });
    expect(rows[2].status).toBe('ready');
    expect(rows[2].role).toBe('maintenance');
    expect(rows[2].plan.pendingRow.accessible_locs).toEqual(ACTIVE);
    expect(rows[3].status).toBe('ready');
    expect(rows[3].plan.pendingRow).toMatchObject({ role: 'owner', accessible_locs: null, grant_admin: true, super_admin: true });
    expect(rows[3].plan.pendingRow).not.toHaveProperty('staged_grant_year'); // no Home Store, so no balances loc
    expect(rows[3].notes.join(' ')).toMatch(/No Home Store, so the 2027 allotment is not staged/);
    expect(rows[2].plan.pendingRow).toMatchObject({ staged_vacation_days: 10, staged_pto_days: 0, staged_grant_source: 'auto' });
  });
  it('a missing home store blocks every role below owner', () => {
    const rows = buildStagingPreview(parseStagingSheet(HEADERS + '\nNo Home,nh@example.com,GM,GM,1001,Time Off only,,,,,,,,').rows, baseCtx());
    expect(rows[0].blockers.join(' ')).toMatch(/Home Store is required/);
  });
  it('existing account and consumed invite are never staged as invites; their chain still is', () => {
    const pendingInvites = [{ email: 'used@example.com', consumedAt: '2026-12-10T00:00:00Z' }, { email: 'open@example.com', consumedAt: null }];
    const t = HEADERS + '\n' + [
      'Zoë Supervisor,zoe@example.com,AS,AS,Assigned Patch,Full Access,1001,Dana Director,,,,,,',
      'Used Already,used@example.com,GM,GM,1002,Time Off only,1002,Zoë Supervisor,,,,,,',
      'Open Invite,open@example.com,GM,GM,1003,Time Off only,1003,Zoë Supervisor,,,,,,',
      'Dana Director,dana@example.com,DO,DO,ALL,Full Access,1001,,,,,,,',
    ].join('\n');
    const rows = buildStagingPreview(parseStagingSheet(t).rows, baseCtx({ profiles, pendingInvites }), { 4: { noAllotment: true } });
    expect(rows[1].status).toBe('ready'); // consumed: no allotment is staged, so a missing hire date does not block
    expect(rows[0]).toMatchObject({ mode: 'account', status: 'ready' });
    expect(rows[0].notes.join(' ')).toMatch(/Already has an account: use Grant & Carryover/);
    expect(rows[0].plan.pendingRow).toBeNull();
    expect(rows[0].plan.chain).toEqual([{ stepOrder: 1, approverEmail: 'dana@example.com' }]);
    expect(rows[1].mode).toBe('consumed');
    expect(rows[1].plan.pendingRow).toBeNull();
    expect(rows[2].mode).toBe('update');
    expect(rows[2].plan.pendingRow).not.toBeNull();
  });
  it('two rows landing on the same email are both blocked', () => {
    const t = HEADERS + '\nA One,same@example.com,GM,GM,1001,,1001,,,,,,,\nB Two,same@example.com,GM,GM,1002,,1002,,,,,,,';
    const rows = buildStagingPreview(parseStagingSheet(t).rows, baseCtx());
    expect(rows.every(r => r.status === 'attention')).toBe(true);
  });
});

describe('2027 allotment before inviting (reuses the Apply Auto Grants engine)', () => {
  const opts = { jobCodeTable: GRANT_TABLE_BY_JOB_CODE, roleTable: ROLE_TABLE };
  it('job code + hire date compute the benefit-guide numbers for 2027', () => {
    expect(computeStagedAllotment({ role: 'sm_am_dm', jobCode: '00647', hireDate: '2020-05-01' }, opts))
      .toMatchObject({ vacation: 5, pto: 2, holiday: null, stage: true, overridden: false, source: 'job code' });
    expect(computeStagedAllotment({ role: 'sm_am_dm', jobCode: '00845', hireDate: '2019-01-01' }, opts)).toMatchObject({ vacation: 10, pto: 3 });
  });
  it('a filled override wins for its own bucket only', () => {
    expect(computeStagedAllotment({ role: 'gm', jobCode: '00641', hireDate: '2015-01-01', vacationOverride: 15 }, opts))
      .toMatchObject({ vacation: 15, pto: 5, holiday: 3, overridden: true, computed: { vacation: 10, pto: 5, holiday: 3 } });
  });
  it('missing hire date or job code stages nothing and says which', () => {
    expect(computeStagedAllotment({ role: 'gm', jobCode: '00641', hireDate: null }, opts)).toMatchObject({ stage: false, missing: ['hire date'] });
    expect(computeStagedAllotment({ role: 'gm', jobCode: null, hireDate: '2015-01-01' }, opts)).toMatchObject({ stage: false, missing: ['job code'] });
  });
  it('an override alone still stages that bucket', () => {
    expect(computeStagedAllotment({ role: 'gm', jobCode: null, hireDate: null, ptoOverride: 3 }, opts)).toMatchObject({ pto: 3, vacation: null, stage: true });
  });
  it('hired in 2026 is eligible in 2027 (the guide: eligible the year after hire); hired in 2027 is not', () => {
    expect(computeStagedAllotment({ role: 'gm', jobCode: '00641', hireDate: '2026-06-01' }, opts)).toMatchObject({ stage: true, vacation: 10 });
    expect(computeStagedAllotment({ role: 'gm', jobCode: '00641', hireDate: '2027-01-05' }, opts)).toMatchObject({ stage: false, missing: [], reason: 'not_yet_eligible' });
  });
  it('above-store roles use their benefit tier without a hire date', () => {
    expect(computeStagedAllotment({ role: 'area_supervisor' }, opts)).toMatchObject({ vacation: 10, pto: 5, holiday: 3, source: 'role' });
  });
  it('a row with no hire date is flagged until fixed or "Stage without allotment" is ticked', () => {
    const t = HEADERS + '\nCasey Cert,casey@example.com,CSM,CSM,1002,Time Off only,1002,,,,00647,,,';
    const parsed = parseStagingSheet(t).rows;
    const [flagged] = buildStagingPreview(parsed, baseCtx());
    expect(flagged.status).toBe('attention');
    expect(flagged.blockers.join(' ')).toMatch(/missing hire date/);
    const [ok] = buildStagingPreview(parsed, baseCtx(), { 2: { noAllotment: true } });
    expect(ok.status).toBe('ready');
    expect(ok.plan.pendingRow).not.toHaveProperty('staged_grant_year');
  });
  it('a confident LifeLenz match fills a blank job code and hire date', () => {
    const roster = [{ loc: '0001002', personKey: 'k9', fullName: 'Casey Cert', jobTitleCode: '00647', status: 'Active' }];
    const contacts = [{ loc: '0001002', personKey: 'k9', email: 'casey.ll@example.com' }];
    const t = HEADERS + '\nCasey Cert,,CSM,CSM,1002,Time Off only,1002,,,,,,,';
    const [row] = buildStagingPreview(parseStagingSheet(t).rows, baseCtx({ roster, contacts, hireDateByKey: new Map([['k9', '2021-02-03']]) }));
    expect(row.status).toBe('ready');
    expect(row.allotment).toMatchObject({ jobCode: '00647', jobFrom: 'LifeLenz', hireDate: '2021-02-03', hireFrom: 'LifeLenz', vacation: 5, pto: 2 });
    expect(row.plan.pendingRow).toMatchObject({ staged_grant_year: 2027, staged_vacation_days: 5, staged_pto_days: 2, staged_holiday_days: null, staged_grant_source: 'auto', staged_loc: '1002' });
  });
});

// ── Idempotent writes against an in-memory stand-in for the Supabase client ──────────────────────
function fakeSupabase(tables) {
  const db = { pending_invites: [], time_off_staged_approvers: [], ...tables };
  const calls = [];
  function q(table) {
    const st = { table, filters: [], op: 'select', payload: null, returning: false };
    const rowsMatching = () => db[table].filter(r => st.filters.every(f => f(r)));
    const exec = () => {
      calls.push({ table, op: st.op });
      if (st.op === 'select') return { data: rowsMatching(), error: null };
      if (st.op === 'update') { const hit = rowsMatching(); hit.forEach(r => Object.assign(r, st.payload)); return { data: st.returning ? hit : null, error: null }; }
      if (st.op === 'insert') {
        if (db[table].some(r => r.email === st.payload.email)) return { data: null, error: { message: 'duplicate key' } };
        db[table].push({ consumed_at: null, ...st.payload }); return { data: null, error: null };
      }
      if (st.op === 'upsert') {
        for (const row of st.payload) {
          const i = db[table].findIndex(r => r.email === row.email && r.step_order === row.step_order);
          if (i >= 0) db[table][i] = { ...db[table][i], ...row }; else db[table].push({ ...row });
        }
        return { data: null, error: null };
      }
      if (st.op === 'delete') { const keep = db[table].filter(r => !st.filters.every(f => f(r))); db[table] = keep; return { data: null, error: null }; }
      return { data: null, error: null };
    };
    const b = {
      select(cols) { if (st.op !== 'select') st.returning = true; return b; },
      eq(c, v) { st.filters.push(r => r[c] === v); return b; },
      is(c, v) { st.filters.push(r => (r[c] ?? null) === v); return b; },
      not(c, op, list) { const vals = list.replace(/[()]/g, '').split(',').map(Number); st.filters.push(r => !vals.includes(r[c])); return b; },
      update(p) { st.op = 'update'; st.payload = p; return b; },
      insert(p) { st.op = 'insert'; st.payload = p; return b; },
      upsert(p) { st.op = 'upsert'; st.payload = p; return b; },
      delete() { st.op = 'delete'; return b; },
      maybeSingle() { const r = exec(); return Promise.resolve({ data: (r.data || [])[0] || null, error: r.error }); },
      then(res, rej) { return Promise.resolve(exec()).then(res, rej); },
    };
    return b;
  }
  return { from: q, db, calls };
}

describe('writeStagingPlan: idempotent, consumed rows untouched', () => {
  const plan = (over = {}) => ({
    email: 'alex@example.com', mode: 'new',
    pendingRow: { role: 'gm', accessible_locs: ['1001'], access_type: 'timeoff_only', staged_loc: '1001' },
    chain: [{ stepOrder: 1, approverEmail: 'zoe@example.com' }, { stepOrder: 2, approverEmail: 'dana@example.com' }], ...over,
  });
  it('first run inserts, second run updates the same row, no duplicates', async () => {
    const sb = fakeSupabase();
    expect((await writeStagingPlan(sb, plan(), { createdBy: 'u-admin' })).invite).toBe('inserted');
    expect((await writeStagingPlan(sb, plan({ pendingRow: { ...plan().pendingRow, role: 'sm_am_dm' } }))).invite).toBe('updated');
    expect(sb.db.pending_invites).toHaveLength(1);
    expect(sb.db.pending_invites[0]).toMatchObject({ role: 'sm_am_dm', created_by: 'u-admin', consumed_at: null });
    expect(sb.db.time_off_staged_approvers).toHaveLength(2);
  });
  it('a step the sheet no longer names is removed from the staged chain', async () => {
    const sb = fakeSupabase();
    await writeStagingPlan(sb, plan());
    await writeStagingPlan(sb, plan({ chain: [{ stepOrder: 1, approverEmail: 'zoe@example.com' }] }));
    expect(sb.db.time_off_staged_approvers.map(r => r.step_order)).toEqual([1]);
    await writeStagingPlan(sb, plan({ chain: [] }));
    expect(sb.db.time_off_staged_approvers).toHaveLength(0);
  });
  it('a consumed invite is never updated or reopened', async () => {
    const consumed = { email: 'alex@example.com', role: 'gm', consumed_at: '2026-12-10T00:00:00Z', accessible_locs: ['1001'] };
    const sb = fakeSupabase({ pending_invites: [consumed] });
    const res = await writeStagingPlan(sb, plan({ pendingRow: { ...plan().pendingRow, role: 'owner' } }));
    expect(res.invite).toBe('consumed');
    expect(sb.db.pending_invites[0]).toEqual({ email: 'alex@example.com', role: 'gm', consumed_at: '2026-12-10T00:00:00Z', accessible_locs: ['1001'] });
    expect(sb.calls.some(c => c.table === 'pending_invites' && (c.op === 'update' || c.op === 'insert'))).toBe(false);
  });
  it('an account row writes only the chain', async () => {
    const sb = fakeSupabase();
    const res = await writeStagingPlan(sb, plan({ mode: 'account', pendingRow: null }));
    expect(res.invite).toBe('not_staged');
    expect(sb.db.pending_invites).toHaveLength(0);
    expect(sb.db.time_off_staged_approvers).toHaveLength(2);
  });
});

describe('planApproverRouting', () => {
  const profiles = [{ id: 'u-alex', email: 'alex@example.com' }, { id: 'u-zoe', email: 'ZOE@example.com' }, { id: 'u-old', email: 'old@example.com', merged_into: 'u-x' }];
  const staged = [
    { email: 'alex@example.com', stepOrder: 1, approverEmail: 'zoe@example.com' },
    { email: 'alex@example.com', stepOrder: 2, approverEmail: 'dana@example.com' },
    { email: 'nobody@example.com', stepOrder: 1, approverEmail: 'zoe@example.com' },
    { email: 'old@example.com', stepOrder: 1, approverEmail: 'zoe@example.com' },
  ];
  it('writes only where both accounts exist and reports what waits', () => {
    const p = planApproverRouting({ staged, profiles, routingRows: [] });
    expect(p.writes).toEqual([expect.objectContaining({ kind: 'insert', id: null, personId: 'u-alex', stepOrder: 1, approverPersonId: 'u-zoe' })]);
    expect(p.waiting.map(w => w.reason)).toEqual(['approver has no account yet', 'person has no account yet', 'person has no account yet']);
  });
  it('is idempotent: an existing identical person-level row is left alone', () => {
    const routingRows = [{ id: 'r1', personId: 'u-alex', loc: null, patch: null, stepOrder: 1, approverPersonId: 'u-zoe' }];
    const p = planApproverRouting({ staged, profiles, routingRows });
    expect(p.writes).toEqual([]);
    expect(p.unchanged).toBe(1);
  });
  it('a changed approver updates the existing row in place, keeping its escalation timer', () => {
    const routingRows = [{ id: 'r1', personId: 'u-alex', loc: null, patch: null, stepOrder: 1, approverPersonId: 'u-someone', escalateAfterHours: 48 }];
    const p = planApproverRouting({ staged, profiles, routingRows });
    expect(p.writes[0]).toMatchObject({ kind: 'update', id: 'r1', approverPersonId: 'u-zoe', escalateAfterHours: 48 });
  });
  it('a store- or patch-level row for the same step is not mistaken for the person-level one', () => {
    const routingRows = [{ id: 'r9', personId: null, loc: '1001', patch: null, stepOrder: 1, approverPersonId: 'u-zoe' }];
    expect(planApproverRouting({ staged, profiles, routingRows }).writes[0]).toMatchObject({ kind: 'insert' });
  });
});

describe('Bulk Import wiring', () => {
  it('staging sheets route to the staging review; the view never sends invites itself', () => {
    const bulk = fs.readFileSync(path.resolve(__dirname, '../views/bulk-import.js'), 'utf8');
    const view = fs.readFileSync(path.resolve(__dirname, '../views/bulk-import-staging.js'), 'utf8');
    expect(bulk).toMatch(/if \(isStagingSheet\(text\)\)/);
    expect(view).not.toMatch(/sendInviteLink|signInWithOtp|invite-ensure-user/);
    expect(view).not.toMatch(/console\.(log|warn)\([^)]*email/);
  });
});
