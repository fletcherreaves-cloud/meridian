// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: a full bulk-import/editor to replace one-at-a-time invites ahead
// of inviting dozens of real users. Builds on the SAME pending_invites staging primitive this
// same-day session shipped (see src/__tests__/dispatch-pending-invites-2026-12-08.test.js for
// that one's own coverage) -- this file covers the new pieces: engine/bulk-onboarding.js's pure
// parse/match/diff logic, and views/bulk-import.js's BulkImportTool component (mocked
// '../lib/supabase.js', same convention as the pending-invites test file).
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

import {
  parseCsvLines, detectColumns, resolveRoleId, parseInviteCsv, resolveStoreTokens, desiredLocsFor,
  positionTagHintFromRoleHint, buildProfileEmailMap, buildPendingEmailMap, diffAgainstExisting,
  classifySeedRow, liveDiffForRow, resolveAccessType, buildInviteCsvTemplateRows,
} from '../engine/bulk-onboarding.js';
import { STORE_NAMES } from '../constants.js';

// ════════════════════════════════════════════════════════════════════════════
// Pure engine logic
// ════════════════════════════════════════════════════════════════════════════

describe('parseCsvLines', () => {
  it('splits plain comma-separated lines', () => {
    expect(parseCsvLines('a,b,c\n1,2,3')).toEqual([['a', 'b', 'c'], ['1', '2', '3']]);
  });
  it('handles quoted fields with embedded commas and escaped quotes', () => {
    expect(parseCsvLines('"Lee, Dana","5\'10"" guy"\n')).toEqual([['Lee, Dana', '5\'10" guy']]);
  });
  it('drops fully-blank lines', () => {
    expect(parseCsvLines('a,b\n\n1,2\n   \n')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('handles a trailing row with no final newline', () => {
    expect(parseCsvLines('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('detectColumns', () => {
  it('matches common header aliases case-insensitively', () => {
    expect(detectColumns(['Name', 'Email Address', 'Role', 'Position Tag', 'Store(s)', 'Account Access']))
      .toEqual({ name: 0, email: 1, role: 2, positionTag: 3, store: 4, accessType: 5 });
  });
  it('returns -1 for a column not present', () => {
    expect(detectColumns(['Full Name', 'E-Mail'])).toMatchObject({ role: -1, positionTag: -1, store: -1, accessType: -1 });
  });
});

describe('resolveAccessType', () => {
  it('matches "Full access" (and common variants) to full', () => {
    expect(resolveAccessType('Full access')).toBe('full');
    expect(resolveAccessType('full')).toBe('full');
    expect(resolveAccessType('Standard')).toBe('full');
  });
  it('matches "Time Off only" (and common variants) to timeoff_only', () => {
    expect(resolveAccessType('Time Off only')).toBe('timeoff_only');
    expect(resolveAccessType('time-off only')).toBe('timeoff_only');
    expect(resolveAccessType('PTO only')).toBe('timeoff_only');
  });
  it('returns null (never a guess) for blank or unrecognized text', () => {
    expect(resolveAccessType('')).toBeNull();
    expect(resolveAccessType(null)).toBeNull();
    expect(resolveAccessType('Admin')).toBeNull();
  });
});

describe('buildInviteCsvTemplateRows', () => {
  it('is the owner\'s 14-column staging layout, blank, and the importer still finds its six columns in it', () => {
    const { headers, rows } = buildInviteCsvTemplateRows();
    expect(headers).toEqual(['Name', 'Email', 'Role', 'Position Tag', 'Store(s)', 'Account Access',
      'Home Store', 'First Email Approver', 'Second Email Approver', 'Third Email Approver',
      'Job Code or Job Title', 'Hire Date', '2027 PTO Override', '2027 Vacation Override']);
    expect(rows).toEqual([]);
    const cols = detectColumns(headers);
    expect(Object.values(cols).every(i => i >= 0)).toBe(true);
    expect(cols).toMatchObject({ name: 0, email: 1, role: 2, positionTag: 3, store: 4, accessType: 5 });
  });
  it('a filled-in row in the new layout parses the six importer columns and ignores the rest', () => {
    const { headers } = buildInviteCsvTemplateRows();
    const row = ['Dana Lee', 'dana@example.com', 'gm', 'GM', 'Ardmore', 'Time Off only',
      '3708', 'Approver One', 'Approver Two', 'Approver Three', 'GM', '2020-01-01', '', ''];
    const { rows: parsed } = parseInviteCsv([headers.join(','), row.join(',')].join('\n'));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].email).toBe('dana@example.com');
    expect(parsed[0].roleRaw).toBe('gm');
    expect(parsed[0].positionTagRaw).toBe('GM');
    expect(parsed[0].storeRaw).toBe('Ardmore');
    expect(parsed[0].accessTypeRaw).toBe('Time Off only');
  });
});

describe('resolveRoleId', () => {
  it('matches a role id directly, case-insensitively', () => { expect(resolveRoleId('GM')).toBe('gm'); });
  it('matches a role label exactly', () => { expect(resolveRoleId('Manager')).toBe('manager'); });
  it('returns null for an unrecognized value, never a guess', () => { expect(resolveRoleId('Supreme Leader')).toBeNull(); });
  it('returns null for an empty value', () => { expect(resolveRoleId('')).toBeNull(); expect(resolveRoleId(null)).toBeNull(); });
});

describe('resolveStoreTokens', () => {
  it('"All" short-circuits to scope all', () => {
    expect(resolveStoreTokens('All', STORE_NAMES)).toEqual({ scope: 'all', locs: [] });
    expect(resolveStoreTokens('all stores', STORE_NAMES)).toEqual({ scope: 'all', locs: [] });
  });
  it('matches a single store by exact name -> scope own', () => {
    const res = resolveStoreTokens('Ardmore-Broadway', STORE_NAMES);
    expect(res.scope).toBe('own');
    expect(res.locs).toEqual(['3708']);
  });
  it('matches a bare loc number directly against STORE_NAMES\' own unpadded keys', () => {
    expect(resolveStoreTokens('3708', STORE_NAMES).locs).toEqual(['3708']);
  });
  it('also matches a zero-padded loc number against the same unpadded key', () => {
    expect(resolveStoreTokens('0003708', STORE_NAMES).locs).toEqual(['3708']);
  });
  it('matches multiple stores -> scope custom', () => {
    const res = resolveStoreTokens('Ardmore-Broadway; Chickasha-So 4th', STORE_NAMES);
    expect(res.scope).toBe('custom');
    expect(res.locs.sort()).toEqual(['3708', '5183']);
  });
  it('leaves an unmatched token unresolved rather than guessing', () => {
    const res = resolveStoreTokens('Nonexistent Store', STORE_NAMES);
    expect(res.scope).toBe('unresolved');
    expect(res.unresolvedTokens).toEqual(['Nonexistent Store']);
  });
  it('empty text is unresolved, not "all"', () => {
    expect(resolveStoreTokens('', STORE_NAMES)).toEqual({ scope: 'unresolved', locs: [] });
  });
});

describe('desiredLocsFor', () => {
  it('"all" always resolves to null regardless of locs', () => { expect(desiredLocsFor('all', ['3708'])).toBeNull(); });
  it('"own" collapses to the single first loc', () => { expect(desiredLocsFor('own', ['3708', '5183'])).toEqual(['3708']); });
  it('"own" with no locs falls back to null (never a wrong store)', () => { expect(desiredLocsFor('own', [])).toBeNull(); });
  it('"custom" passes the explicit list through, deduped', () => { expect(desiredLocsFor('custom', ['3708', '3708', '5183'])).toEqual(['3708', '5183']); });
  it('"custom" with nothing picked stays an explicit empty array (never silently null)', () => { expect(desiredLocsFor('custom', [])).toEqual([]); });
});

describe('positionTagHintFromRoleHint', () => {
  it('maps the known org_email_directory roleHint values', () => {
    expect(positionTagHintFromRoleHint('gm')).toBe('GM');
    expect(positionTagHintFromRoleHint('supervisor')).toBe('AS');
    expect(positionTagHintFromRoleHint('operator')).toBe('Owner');
  });
  it('never suggests a role from an ambiguous/high-privilege hint -- only a tag', () => {
    expect(positionTagHintFromRoleHint('directory_contact')).toBe('');
    expect(positionTagHintFromRoleHint('manual_invite')).toBe('');
    expect(positionTagHintFromRoleHint(undefined)).toBe('');
  });
});

describe('buildProfileEmailMap / buildPendingEmailMap', () => {
  it('normalizes raw snake_case profile rows, keyed by lowercased email', () => {
    const m = buildProfileEmailMap([{ id: 'u1', email: 'Dana@Example.com', role: 'gm', accessible_locs: ['3708'], position_tag: 'GM' }]);
    expect(m.get('dana@example.com')).toEqual({ id: 'u1', role: 'gm', accessibleLocs: ['3708'], positionTag: 'GM' });
  });
  it('skips rows with no email', () => { expect(buildProfileEmailMap([{ id: 'u1' }]).size).toBe(0); });
  it('excludes consumed pending_invites rows -- those are a profiles match now, not a pending one', () => {
    const m = buildPendingEmailMap([
      { email: 'a@x.com', role: 'manager', accessibleLocs: null, positionTag: null, consumedAt: null },
      { email: 'b@x.com', role: 'gm', accessibleLocs: null, positionTag: null, consumedAt: '2026-12-08' },
    ]);
    expect(m.has('a@x.com')).toBe(true);
    expect(m.has('b@x.com')).toBe(false);
  });
});

describe('diffAgainstExisting', () => {
  it('returns no diffs when nothing exists to compare against', () => {
    expect(diffAgainstExisting({ role: 'gm', accessibleLocs: null, positionTag: '' }, null)).toEqual([]);
  });
  it('returns no diffs when every field matches, INCLUDING loc-padding-insensitive store match', () => {
    const existing = { role: 'manager', accessibleLocs: ['0003708'], positionTag: 'AM' };
    const desired = { role: 'manager', accessibleLocs: ['3708'], positionTag: 'AM' };
    expect(diffAgainstExisting(desired, existing, { storeNames: STORE_NAMES })).toEqual([]);
  });
  it('flags a real role change', () => {
    const diffs = diffAgainstExisting(
      { role: 'gm', accessibleLocs: null, positionTag: '' },
      { role: 'manager', accessibleLocs: null, positionTag: '' },
    );
    expect(diffs).toEqual([{ field: 'role', label: 'Role', from: 'Manager', to: 'GM (General Manager)' }]);
  });
  it('flags a real store-scope change', () => {
    const diffs = diffAgainstExisting(
      { role: 'manager', accessibleLocs: null, positionTag: '' },
      { role: 'manager', accessibleLocs: ['3708'], positionTag: '' },
      { storeNames: STORE_NAMES },
    );
    expect(diffs).toEqual([{ field: 'accessibleLocs', label: 'Store scope', from: 'Ardmore-Broadway', to: 'All stores' }]);
  });
  it('flags a real position-tag change but not two blank tags', () => {
    expect(diffAgainstExisting({ role: 'manager', accessibleLocs: null, positionTag: 'GM' }, { role: 'manager', accessibleLocs: null, positionTag: '' }))
      .toEqual([{ field: 'positionTag', label: 'Position tag', from: '(none)', to: 'GM' }]);
    expect(diffAgainstExisting({ role: 'manager', accessibleLocs: null, positionTag: '' }, { role: 'manager', accessibleLocs: null, positionTag: '' }))
      .toEqual([]);
  });
});

describe('classifySeedRow -- the "never noisy for an untouched field" rule', () => {
  const profilesByEmail = buildProfileEmailMap([{ id: 'u1', email: 'dana@example.com', role: 'manager', accessible_locs: ['3708'], position_tag: 'AM' }]);
  const pendingByEmail = new Map();

  it('a brand-new row falls back to the documented baseline defaults', () => {
    const seed = classifySeedRow({ name: 'New Hire', email: 'new@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    expect(seed.matchType).toBe('new');
    expect(seed.role).toBe('manager');
    expect(seed.accessType).toBe('timeoff_only');
    expect(seed.positionTag).toBe('');
    expect(seed.storeScope).toBe('custom');
    expect(seed.locs).toEqual([]);
  });

  it('a CSV-specified Account Access value overrides the timeoff_only default', () => {
    const full = classifySeedRow({ name: 'New Hire', email: 'new2@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '', accessTypeRaw: 'Full access' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    expect(full.accessType).toBe('full');
    const timeOffOnly = classifySeedRow({ name: 'New Hire', email: 'new3@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '', accessTypeRaw: 'Time Off only' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    expect(timeOffOnly.accessType).toBe('timeoff_only');
  });
  it('an unrecognized Account Access value falls back to the same timeoff_only default, not a guess', () => {
    const seed = classifySeedRow({ name: 'New Hire', email: 'new4@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '', accessTypeRaw: 'gibberish' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    expect(seed.accessType).toBe('timeoff_only');
  });

  it('an EXISTING match with a blank CSV seeds from the existing values -- zero diff, no noise', () => {
    const seed = classifySeedRow({ name: '', email: 'dana@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    expect(seed.matchType).toBe('profile');
    expect(seed.role).toBe('manager');
    expect(seed.positionTag).toBe('AM');
    expect(seed.storeScope).toBe('own');
    expect(seed.locs).toEqual(['3708']);
    expect(liveDiffForRow(seed, STORE_NAMES)).toEqual([]);
  });

  it('an EXISTING match where the CSV explicitly specifies a different role DOES produce a diff', () => {
    const seed = classifySeedRow({ name: '', email: 'dana@example.com', roleRaw: 'gm', positionTagRaw: '', storeRaw: '' }, { profilesByEmail, pendingByEmail, storeNames: STORE_NAMES });
    const diffs = liveDiffForRow(seed, STORE_NAMES);
    expect(diffs).toHaveLength(1);
    expect(diffs[0].field).toBe('role');
  });

  it('matches an un-consumed pending_invites row over profiles when both could apply, and only one does', () => {
    const pend = buildPendingEmailMap([{ email: 'pending@example.com', role: 'area_supervisor', accessibleLocs: null, positionTag: 'AS', consumedAt: null }]);
    const seed = classifySeedRow({ name: '', email: 'pending@example.com', roleRaw: '', positionTagRaw: '', storeRaw: '' }, { profilesByEmail, pendingByEmail: pend, storeNames: STORE_NAMES });
    expect(seed.matchType).toBe('pending');
    expect(seed.role).toBe('area_supervisor');
  });
});

describe('parseInviteCsv', () => {
  it('parses a full CSV with a header row', () => {
    const { rows, hasHeader } = parseInviteCsv('Name,Email,Role,Position Tag,Store(s),Account Access\nDana Lee,dana@example.com,gm,GM,Ardmore-Broadway,Full access\n');
    expect(hasHeader).toBe(true);
    expect(rows).toEqual([{ name: 'Dana Lee', email: 'dana@example.com', roleRaw: 'gm', positionTagRaw: 'GM', storeRaw: 'Ardmore-Broadway', accessTypeRaw: 'Full access' }]);
  });
  it('a missing optional column leaves that field blank, never a hard failure', () => {
    const { rows } = parseInviteCsv('Name,Email\nDana Lee,dana@example.com');
    expect(rows[0]).toMatchObject({ roleRaw: '', positionTagRaw: '', storeRaw: '', accessTypeRaw: '' });
  });
  it('collapses duplicate emails to the LAST occurrence and reports them', () => {
    const { rows, duplicateEmails } = parseInviteCsv('Name,Email,Role\nDana,dana@example.com,manager\nDana Lee,DANA@example.com,gm');
    expect(rows).toHaveLength(1);
    expect(rows[0].roleRaw).toBe('gm');
    expect(duplicateEmails).toEqual(['dana@example.com']);
  });
  it('treats row 0 as data when there is no recognizable header at all', () => {
    const { rows, hasHeader } = parseInviteCsv('Dana Lee,dana@example.com');
    expect(hasHeader).toBe(false);
    expect(rows[0]).toMatchObject({ name: 'Dana Lee', email: 'dana@example.com' });
  });
  it('an empty file returns no rows, not an error', () => {
    expect(parseInviteCsv('').rows).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// BulkImportTool component
// ════════════════════════════════════════════════════════════════════════════

const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
const stagePendingInvite = vi.fn().mockResolvedValue({ ok: true });
const loadPendingInvites = vi.fn().mockResolvedValue([]);
const loadOrgEmailDirectory = vi.fn().mockResolvedValue([]);
const savePanelAccessOverridesBatch = vi.fn().mockResolvedValue({ error: null, rows: [] });
const markPendingInviteSent = vi.fn().mockResolvedValue(undefined);
const inviteMessageMock = vi.fn();
const profilesUpdateMock = vi.fn().mockResolvedValue({ error: null });
const profilesMaybeSingleMock = vi.fn().mockResolvedValue({ data: null });

const fromMock = vi.fn((table) => {
  if (table === 'profiles') {
    return {
      // v6.166: updateProfileAsAdmin selects the written row, so the chain is update().eq().select().
      update: (patch) => ({ eq: (col, val) => { const r = profilesUpdateMock(patch, col, val); return { select: () => Promise.resolve(r).then(x => (x && x.error) ? x : { data: [{ id: val }], error: null }) }; } }),
      select: () => ({ eq: () => ({ maybeSingle: () => profilesMaybeSingleMock() }) }),
    };
  }
  // v6.318: the batch message is saved on the invites before they go out; the standing message is read from settings.
  if (table === 'pending_invites') return { update: (patch) => ({ in: (col, emails) => ({ select: async () => { inviteMessageMock(emails, patch.invite_message); return { data: emails.map(email => ({ email })), error: null }; } }) }) };
  if (table === 'time_off_comm_settings') return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
  throw new Error('unexpected table ' + table);
});

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signInWithOtp: (...a) => signInWithOtp(...a) }, from: (...a) => fromMock(...a) },
  stagePendingInvite: (...a) => stagePendingInvite(...a),
  loadPendingInvites: (...a) => loadPendingInvites(...a),
  loadOrgEmailDirectory: (...a) => loadOrgEmailDirectory(...a),
  savePanelAccessOverridesBatch: (...a) => savePanelAccessOverridesBatch(...a),
  markPendingInviteSent: (...a) => markPendingInviteSent(...a),
}));

import { BulkImportTool } from '../views/bulk-import.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

function setValue(el, value) {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function click(el) { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }

beforeEach(() => {
  signInWithOtp.mockClear(); stagePendingInvite.mockClear(); stagePendingInvite.mockResolvedValue({ ok: true });
  loadPendingInvites.mockClear(); loadPendingInvites.mockResolvedValue([]);
  loadOrgEmailDirectory.mockClear(); loadOrgEmailDirectory.mockResolvedValue([]);
  savePanelAccessOverridesBatch.mockClear();
  markPendingInviteSent.mockClear(); markPendingInviteSent.mockResolvedValue(undefined);
  profilesUpdateMock.mockClear(); profilesUpdateMock.mockResolvedValue({ error: null });
  profilesMaybeSingleMock.mockClear(); profilesMaybeSingleMock.mockResolvedValue({ data: null });
  fromMock.mockClear();
  localStorage.clear(); // the new crash-survival draft (DRAFT_KEY) would otherwise leak between tests
});

async function parseIn(container, csv) {
  const textarea = container.querySelector('textarea');
  await act(async () => { setValue(textarea, csv); });
  const parseBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Parse & Review');
  await act(async () => { click(parseBtn); });
}

describe('BulkImportTool', () => {
  it('parses a CSV, stages a brand-new row with ZERO emails sent', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged, onClose: () => {} }));
    await parseIn(container, 'Name,Email,Role,Store(s)\nNew Hire,new@example.com,gm,Ardmore-Broadway');
    const stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Stage All'));
    expect(stageBtn.textContent).toBe('Stage All (1)');
    await act(async () => { click(stageBtn); });
    expect(stagePendingInvite).toHaveBeenCalledTimes(1);
    expect(stagePendingInvite.mock.calls[0][0]).toMatchObject({
      email: 'new@example.com', role: 'gm', accessibleLocs: ['3708'], accessType: 'timeoff_only',
    });
    expect(signInWithOtp).not.toHaveBeenCalled(); // Stage All never sends
    expect(onChanged).toHaveBeenCalled();
  });

  it('an existing-profile match with real changes is excluded from Stage All until acknowledged, then writes directly to profiles (not pending_invites)', async () => {
    const profiles = [{ id: 'u1', email: 'dana@example.com', role: 'manager', accessible_locs: ['3708'], position_tag: '' }];
    const { container } = await mount(React.createElement(BulkImportTool, { profiles, onChanged: vi.fn(), onClose: () => {} }));
    await parseIn(container, 'Name,Email,Role\nDana Lee,dana@example.com,gm');

    // Not yet acknowledged -- Stage All's count excludes this row.
    let stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Stage All'));
    expect(stageBtn.textContent).toBe('Stage All (0)');
    expect(stageBtn.disabled).toBe(true);

    const ackBox = [...container.querySelectorAll('input[type="checkbox"]')].find(i => i.closest('div')?.textContent?.includes('Apply this change'));
    await act(async () => { ackBox.click(); });

    stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Stage All'));
    expect(stageBtn.textContent).toBe('Stage All (1)');
    await act(async () => { click(stageBtn); });

    expect(stagePendingInvite).not.toHaveBeenCalled(); // would be a silent no-op for a real existing user
    expect(profilesUpdateMock).toHaveBeenCalledTimes(1);
    expect(profilesUpdateMock.mock.calls[0]).toMatchObject([{ role: 'gm', accessible_locs: ['3708'], position_tag: null }, 'id', 'u1']);
  });

  it('an existing-profile match with NO real changes needs no acknowledgment and is skipped (no write at all)', async () => {
    const profiles = [{ id: 'u1', email: 'dana@example.com', role: 'manager', accessible_locs: ['3708'], position_tag: 'AM' }];
    const { container } = await mount(React.createElement(BulkImportTool, { profiles, onChanged: vi.fn(), onClose: () => {} }));
    await parseIn(container, 'Name,Email\nDana Lee,dana@example.com');
    expect(container.textContent).toContain('Existing user — up to date');
    const stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Stage All'));
    expect(stageBtn.disabled).toBe(true); // nothing eligible -- it's a no-op, correctly excluded from the ready count
  });

  it('a new row with no resolvable store is blocked from staging rather than silently granted All Stores', async () => {
    const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
    await parseIn(container, 'Name,Email\nNew Hire,new@example.com');
    expect(container.textContent).toContain('Pick at least one store, or choose');
    const stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Stage All'));
    expect(stageBtn.textContent).toBe('Stage All (0)');
  });

  it('Send Selected sends a magic link only for checked staged rows, and applies Time Off only lockdown when staged that way', async () => {
    loadPendingInvites.mockResolvedValue([
      { email: 'ready@example.com', role: 'manager', accessibleLocs: ['3708'], positionTag: '', accessType: 'timeoff_only', consumedAt: null },
      { email: 'alreadysent@example.com', role: 'manager', accessibleLocs: null, positionTag: '', accessType: 'full', consumedAt: '2026-12-01' },
    ]);
    profilesMaybeSingleMock.mockResolvedValue({ data: { id: 'u9' } });
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged, onClose: () => {} }));
    expect(container.textContent).toContain('Already sent (1)');
    const checkbox = [...container.querySelectorAll('input[type="checkbox"]')][0];
    await act(async () => { checkbox.click(); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Send Selected'));
    // sendSelected() awaits a real 1.5s delay (same post-send poll pattern sendRosterInvite()
    // uses -- schema.sql's handle_new_user() trigger runs asynchronously, not synchronously with
    // signInWithOtp's own promise) before checking for the new profile row, so this waits it out
    // rather than mocking timers (which would need unwinding through several nested awaits).
    await act(async () => { click(sendBtn); await new Promise(r => setTimeout(r, 1700)); });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp.mock.calls[0][0].email).toBe('ready@example.com');
    expect(inviteMessageMock).toHaveBeenCalledWith(['ready@example.com'], null);
    expect(savePanelAccessOverridesBatch).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalled();
  });

  // Review of #2491 (2026-12-16): invite-ensure-user creates the account (consuming the staged row) BEFORE the link is emailed, so a failed
  // link send must not drop the person into "Already sent" with no link ever sent.
  it('a failed link send keeps the person in the staged list (their row is already consumed server-side) so the send can be retried', async () => {
    loadPendingInvites
      .mockResolvedValueOnce([{ email: 'flaky@example.com', role: 'manager', accessibleLocs: null, positionTag: '', accessType: 'full', consumedAt: null, invitedAt: null }])
      .mockResolvedValue([{ email: 'flaky@example.com', role: 'manager', accessibleLocs: null, positionTag: '', accessType: 'full', consumedAt: '2026-12-16', invitedAt: null }]);
    signInWithOtp.mockResolvedValueOnce({ error: { message: 'email rate limit exceeded' } });
    const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
    const checkbox = container.querySelector('input[type="checkbox"]');
    await act(async () => { checkbox.click(); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Send Selected'));
    await act(async () => { click(sendBtn); });
    expect(markPendingInviteSent).not.toHaveBeenCalled();
    expect(container.textContent).toContain('1 staged, not sent');
    expect(container.textContent).not.toContain('Already sent (1)');
    expect(container.textContent).toContain('email rate limit exceeded');
  });

  // Bulk Import scale audit, 2026-12-08: consumed_at alone (set only by a REAL first sign-in)
  // can't tell "never sent" apart from "sent, but nobody has signed in yet" -- a reload between
  // waves of a real multi-wave batch left an admin with no way to tell which rows had already
  // been emailed. pending_invites.invited_at (schema-pending-invites-invited-at-2026-12-08.sql)
  // closes that gap.
  it('marks a row invited_at on a successful send, and a reload shows it as "Invited ... ago" rather than looking never-sent', async () => {
    loadPendingInvites.mockResolvedValue([
      { email: 'ready@example.com', role: 'manager', accessibleLocs: null, positionTag: '', accessType: 'full', consumedAt: null, invitedAt: null },
    ]);
    const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
    const checkbox = container.querySelector('input[type="checkbox"]');
    await act(async () => { checkbox.click(); });
    const sendBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Send Selected'));
    await act(async () => { click(sendBtn); });
    expect(markPendingInviteSent).toHaveBeenCalledWith('ready@example.com');

    // Simulate the reload this whole gap was about: a fresh mount, same email, now carrying
    // invitedAt from the DB (as markPendingInviteSent's real write would produce).
    loadPendingInvites.mockResolvedValue([
      { email: 'ready@example.com', role: 'manager', accessibleLocs: null, positionTag: '', accessType: 'full', consumedAt: null, invitedAt: new Date().toISOString() },
    ]);
    const { container: c2 } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
    expect(c2.textContent).toContain('Invited');
    expect(c2.textContent).toContain('resend?');
  });

  // Owner report, 2026-12-08: the first real bulk upload (40 rows) got wiped by an app logout
  // mid-review, before Stage All was ever clicked -- Step 2 was pure in-memory React state with
  // no recovery path. This covers the localStorage draft added to fix that.
  describe('crash-survival draft', () => {
    it('persists the review table to localStorage as rows are parsed/edited', async () => {
      const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
      await parseIn(container, 'Name,Email,Role,Store(s)\nNew Hire,new@example.com,gm,Ardmore-Broadway');
      const draft = JSON.parse(localStorage.getItem('mf_bulk_import_draft_v1'));
      expect(draft.rows).toHaveLength(1);
      expect(draft.rows[0].email).toBe('new@example.com');
    });

    it('a fresh mount (simulating a reload mid-review) restores the draft with a dismissible notice, not an empty Step 1', async () => {
      const { container: c1 } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
      await parseIn(c1, 'Name,Email,Role,Store(s)\nNew Hire,new@example.com,gm,Ardmore-Broadway');
      c1.remove(); // a real reload tears down the old DOM entirely -- don't leave it coexisting with c2

      const { container: c2 } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
      expect(c2.textContent).toContain('Restored your in-progress review');
      expect(c2.textContent).toContain('Review 1 person');
      expect(c2.querySelector('input[type="email"]').value).toBe('new@example.com');
    });

    it('Start over clears the draft so the next mount shows a clean Step 1', async () => {
      const { container } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
      await parseIn(container, 'Name,Email,Role,Store(s)\nNew Hire,new@example.com,gm,Ardmore-Broadway');
      expect(localStorage.getItem('mf_bulk_import_draft_v1')).not.toBeNull();

      const startOverBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Start over');
      await act(async () => { click(startOverBtn); });
      expect(localStorage.getItem('mf_bulk_import_draft_v1')).toBeNull();

      const { container: c2 } = await mount(React.createElement(BulkImportTool, { profiles: [], onChanged: vi.fn(), onClose: () => {} }));
      expect(c2.textContent).toContain('Upload or paste a CSV');
      expect(c2.textContent).not.toContain('Restored your in-progress review');
    });
  });
});
