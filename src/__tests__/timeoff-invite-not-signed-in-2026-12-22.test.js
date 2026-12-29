// "Who still hasn't signed in" by store/patch with one-click re-invite (owner ask 2026-12-21/22).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inviteAcceptanceReport, inviteStatusByGroup } from '../engine/time-off.js';

const now = '2026-12-22T12:00:00Z';
const profiles = [
  { id: 'a', email: 'a@example.com', name: 'A' },
  { id: 'b', email: 'b@example.com', name: 'B' },
  { id: 'c', email: 'c@example.com', name: 'C' },
];
const pendingInvites = [
  // sent, account created at send time (consumedAt), and signed in
  { email: 'a@example.com', stagedLoc: '3708', invitedAt: '2026-12-20T00:00:00Z', consumedAt: '2026-12-20T00:00:00Z' },
  // sent, account created, never signed in, link still good
  { email: 'b@example.com', stagedLoc: '3708', invitedAt: '2026-12-20T00:00:00Z', consumedAt: '2026-12-20T00:00:00Z' },
  // sent 10 days ago, never signed in: link expired
  { email: 'c@example.com', stagedLoc: '5183', invitedAt: '2026-12-12T00:00:00Z', consumedAt: '2026-12-12T00:00:00Z' },
  // staged, never sent
  { email: 'd@example.com', stagedLoc: '5183', invitedAt: null, consumedAt: null },
  // no store
  { email: 'e@example.com', stagedLoc: null, invitedAt: '2026-12-21T00:00:00Z', consumedAt: null },
];
const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins: { a: '2026-12-20T15:00:00Z' }, now });

describe('signed in means a real login, not account creation', () => {
  it('statuses', () => {
    const by = Object.fromEntries(report.rows.map(r => [r.email, r.status]));
    expect(by).toEqual({ 'a@example.com': 'accepted', 'b@example.com': 'pending', 'c@example.com': 'stale', 'd@example.com': 'not_sent', 'e@example.com': 'pending' });
  });
});

describe('inviteStatusByGroup', () => {
  it('by store: counts and who a re-invite goes to', () => {
    const g = Object.fromEntries(inviteStatusByGroup(report, { groupBy: 'store', storeLabel: l => `S${l}` }).map(x => [x.label, x]));
    expect(g.S3708).toMatchObject({ total: 2, signedIn: 1, notSignedIn: 1, linkExpired: 0, notSent: 0, reinviteEmails: ['b@example.com'] });
    expect(g.S5183).toMatchObject({ total: 2, signedIn: 0, notSignedIn: 2, linkExpired: 1, notSent: 1, reinviteEmails: ['c@example.com'] });
    expect(g['No store']).toMatchObject({ total: 1, reinviteEmails: ['e@example.com'] });
  });
  it('by patch uses the store supervisor', () => {
    const groups = inviteStatusByGroup(report, { groupBy: 'patch', patchOf: l => (l === '3708' ? 'North' : 'South') });
    expect(groups.map(x => x.label).sort()).toEqual(['No store', 'North patch', 'South patch']);
  });
  it('never offers a re-invite to someone who has signed in or was never sent', () => {
    const all = inviteStatusByGroup(report).flatMap(x => x.reinviteEmails);
    expect(all).not.toContain('a@example.com');
    expect(all).not.toContain('d@example.com');
  });
});

describe('wiring', () => {
  const view = readFileSync(resolve(__dirname, '..', 'views', 'time-off.js'), 'utf8');
  it('re-invite uses the same staged-invite sender as the Users panel and is admin-only', () => {
    expect(view).toContain("const { sendStagedInvites } = await import('../lib/staged-invite-send.js');");
    expect(view).toContain('canReinvite: !scopeLock && !viewOnly, pendingInvites');
    // a re-invite never re-applies the staged admin grant (could undo a later promotion)
    expect(view).toContain('stagedName: i.stagedName, grantAdmin: false, superAdmin: false');
    expect(view).toContain("{ id: 'people', label: 'People' }, { id: 'store', label: 'By store' }, { id: 'patch', label: 'By patch' }");
  });
});

describe('a reminder restarts the link clock', () => {
  it('counts from the last reminder, not the first invite', () => {
    const r = inviteAcceptanceReport({
      pendingInvites: [{ email: 'z@example.com', stagedLoc: '3708', invitedAt: '2026-12-10T00:00:00Z', lastReminderAt: '2026-12-20T00:00:00Z', consumedAt: '2026-12-10T00:00:00Z' }],
      profiles: [{ id: 'z', email: 'z@example.com', name: 'Z' }], lastLogins: {}, now: '2026-12-22T12:00:00Z',
    });
    expect(r.rows[0].status).toBe('pending');
    expect(r.rows[0].daysSinceInvite).toBe(2);
  });
  it('the loader selects last_reminder_at', () => {
    const lib = readFileSync(resolve(__dirname, '..', 'lib', 'supabase.js'), 'utf8');
    expect(lib).toContain('consumed_at, invited_at, last_reminder_at, staged_name');
  });
});
