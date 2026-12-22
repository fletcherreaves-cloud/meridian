// @vitest-environment happy-dom
// @ts-nocheck
// Two admin reports the owner asked for 2026-12-07 during Time Off onboarding, which fell
// through a context-compaction boundary and were never built -- confirmed cheap/low-risk by a
// separate scoping pass (Rowan) before this dispatch built them, 2026-12-12:
//   A. Invite-acceptance / account-creation report (who's invited, accepted, last login).
//   B. Payroll-cycle LifeLenz-manual-entry list (approved Time Off requests overlapping a pay
//      period, for Molly to key into LifeLenz by hand).
// Pure-logic tests for the three new engine/time-off.js functions first (the join/overlap/
// period-pick logic is the part most likely to silently regress), then a rendered check that
// AdminReportsTab actually wires both new tabs in -- not just that the engine functions work in
// isolation (per this repo's own "would this verification still pass if the wiring were
// deleted?" standing rule).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { inviteAcceptanceReport, payrollManualEntryList, currentOpenPayPeriod, timeOffDetailReport } from '../engine/time-off.js';

describe('inviteAcceptanceReport', () => {
  const profiles = [
    { id: 'p1', email: 'Alice@Example.com', name: 'Alice', role: 'gm' },
    { id: 'p2', email: 'bob@example.com', name: 'Bob', role: 'manager' },
    { id: 'p3', email: 'old-timer@example.com', name: 'Old Timer', role: 'gm' },
    // A merged-away duplicate -- must never appear as its own row (not a distinct person).
    { id: 'p4', email: 'dup@example.com', name: 'Dup', role: 'gm', merged_into: 'p1' },
  ];
  const pendingInvites = [
    // Accepted: consumed_at set -- a real first sign-in happened.
    { email: 'alice@example.com', invitedAt: '2026-12-01T00:00:00Z', consumedAt: '2026-12-02T00:00:00Z' },
    // Invited 10 days ago (> default staleDays=7), never accepted -- should flag stale.
    { email: 'bob@example.com', invitedAt: '2026-12-01T00:00:00Z', consumedAt: null },
    // Invited 2 days ago, never accepted -- within the window, not stale.
    { email: 'casey@example.com', invitedAt: '2026-12-09T00:00:00Z', consumedAt: null },
    // Staged but invitedAt never set -- nobody clicked Send yet.
    { email: 'dana@example.com', invitedAt: null, consumedAt: null },
    // A merged-away duplicate's invite row -- should resolve against nothing (p4 excluded above).
    { email: 'dup@example.com', invitedAt: '2026-12-01T00:00:00Z', consumedAt: '2026-12-02T00:00:00Z' },
  ];
  const lastLogins = { p1: '2026-12-05T12:00:00Z' };
  const now = '2026-12-11T00:00:00Z';

  it('joins an accepted invite to its profile and last login', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    const alice = report.rows.find(r => r.email === 'alice@example.com');
    expect(alice.status).toBe('accepted');
    expect(alice.profileId).toBe('p1');
    expect(alice.name).toBe('Alice');
    expect(alice.lastLogin).toBe('2026-12-05T12:00:00Z');
    // 2026-12-22: "accepted" now means signed in. acceptedAt is the sign-in; consumed_at (stamped when
    // the invite is sent and the account is created) is kept as accountCreatedAt.
    expect(alice.acceptedAt).toBe('2026-12-05T12:00:00Z');
    expect(alice.accountCreatedAt).toBe('2026-12-02T00:00:00Z');
  });

  it('an invite whose account exists but who never signed in is NOT accepted', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins: {}, now });
    const alice = report.rows.find(r => r.email === 'alice@example.com');
    expect(alice.status).not.toBe('accepted');
    expect(alice.acceptedAt).toBe(null);
  });

  it('flags an unaccepted invite older than staleDays as stale, with the right day count', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    const bob = report.rows.find(r => r.email === 'bob@example.com');
    expect(bob.status).toBe('stale');
    expect(bob.daysSinceInvite).toBe(10);
  });

  it('an unaccepted invite within the stale window is "pending", not "stale"', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    const casey = report.rows.find(r => r.email === 'casey@example.com');
    expect(casey.status).toBe('pending');
    expect(casey.daysSinceInvite).toBe(2);
  });

  it('a staged-but-never-sent invite is "not_sent" with no days-since-invite figure', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    const dana = report.rows.find(r => r.email === 'dana@example.com');
    expect(dana.status).toBe('not_sent');
    expect(dana.daysSinceInvite).toBeNull();
  });

  it('a profile with no pending_invites row at all surfaces as "no_record", not silently dropped', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    const oldTimer = report.rows.find(r => r.email === 'old-timer@example.com');
    expect(oldTimer.status).toBe('no_record');
    expect(oldTimer.hasInviteRecord).toBe(false);
    expect(oldTimer.profileId).toBe('p3');
  });

  it('a merged-away duplicate profile never appears as its own row, invite or no-record', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    expect(report.rows.find(r => r.email === 'dup@example.com')).toBeUndefined();
  });

  it('counts tally correctly across all five states', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    expect(report.counts).toMatchObject({ accepted: 1, stale: 1, pending: 1, notSent: 1, noRecord: 1 });
    expect(report.counts.total).toBe(5);
  });

  it('sorts stale first, then pending, then not_sent, then no_record, then accepted', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now });
    expect(report.rows.map(r => r.status)).toEqual(['stale', 'pending', 'not_sent', 'no_record', 'accepted']);
  });

  it('respects a custom staleDays threshold', () => {
    const report = inviteAcceptanceReport({ pendingInvites, profiles, lastLogins, now, staleDays: 1 });
    const casey = report.rows.find(r => r.email === 'casey@example.com'); // 2 days, now stale at threshold=1
    expect(casey.status).toBe('stale');
  });
});

describe('payrollManualEntryList', () => {
  const requests = [
    { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-12', daysRequested: 3, status: 'approved', createdAt: '2026-12-01T10:00:00Z' },
    { id: 'r2', personId: 'p2', loc: '0003708', bucket: 'pto', startDate: '2026-12-20', endDate: '2026-12-21', daysRequested: 2, status: 'approved', createdAt: '2026-12-03T10:00:00Z' },
    { id: 'r3', personId: 'p3', loc: '0005183', bucket: 'vacation', startDate: '2026-12-11', endDate: '2026-12-11', daysRequested: 1, status: 'pending', createdAt: '2026-12-05T10:00:00Z' },
    { id: 'r4', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-11-01', endDate: '2026-11-02', daysRequested: 2, status: 'approved', createdAt: '2026-10-20T10:00:00Z' },
  ];

  it('returns nothing with no periodStart', () => {
    expect(payrollManualEntryList({ requests }).count).toBe(0);
  });

  it('includes only APPROVED requests overlapping [periodStart, periodEnd]', () => {
    const list = payrollManualEntryList({ requests, periodStart: '2026-12-08', periodEnd: '2026-12-14' });
    expect(list.rows.map(r => r.id)).toEqual(['r1']); // r2 is outside the window, r3 is pending, r4 is in November
  });

  it('a null periodEnd is open-ended -- everything from periodStart forward counts', () => {
    const list = payrollManualEntryList({ requests, periodStart: '2026-12-08', periodEnd: null });
    expect(list.rows.map(r => r.id).sort()).toEqual(['r1', 'r2']);
  });

  it('a request that starts before the period but ends inside it still counts (real overlap, not just periodStart<=startDate)', () => {
    const list = payrollManualEntryList({ requests, periodStart: '2026-12-11', periodEnd: '2026-12-14' });
    expect(list.rows.map(r => r.id)).toEqual(['r1']); // r1 starts 12-10, ends 12-12 -- overlaps a period starting 12-11
  });

  it('agrees with timeOffDetailReport on what counts as approved -- same underlying join, not a parallel one', () => {
    const list = payrollManualEntryList({ requests, periodStart: '2026-01-01', periodEnd: '2026-12-31' });
    const detail = timeOffDetailReport({ requests, statusFilter: ['approved'] });
    expect(list.rows.length).toBe(detail.rows.length);
  });
});

describe('currentOpenPayPeriod', () => {
  const periods = [
    { start: '2026-11-15', end: '2026-11-28' },
    { start: '2026-11-29', end: '2026-12-12' },
    { start: '2026-12-13', end: '2026-12-26' },
  ];

  it('returns null for an empty period list (no pay-period data visible)', () => {
    expect(currentOpenPayPeriod([])).toBeNull();
  });

  it('picks the period whose range covers today', () => {
    expect(currentOpenPayPeriod(periods, '2026-12-05')).toEqual({ start: '2026-11-29', end: '2026-12-12' });
  });

  it('falls back to the most recent past period when there is a gap in the real data', () => {
    const withGap = [{ start: '2026-11-01', end: '2026-11-14' }, { start: '2026-12-01', end: '2026-12-14' }];
    expect(currentOpenPayPeriod(withGap, '2026-11-20')).toEqual({ start: '2026-11-01', end: '2026-11-14' });
  });

  it('picks the nearest upcoming period when every real period is still in the future', () => {
    const allFuture = [{ start: '2027-01-01', end: '2027-01-14' }, { start: '2027-01-15', end: '2027-01-28' }];
    expect(currentOpenPayPeriod(allFuture, '2026-12-01')).toEqual({ start: '2027-01-01', end: '2027-01-14' });
  });

  it('does not need the input pre-sorted or pre-deduped', () => {
    const messy = [periods[2], periods[0], periods[1], periods[1]];
    expect(currentOpenPayPeriod(messy, '2026-12-05')).toEqual({ start: '2026-11-29', end: '2026-12-12' });
  });
});

// ── Rendered integration: AdminReportsTab actually wires both new tabs in ─────────────────────
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadQsrPayPeriods: vi.fn().mockResolvedValue([{ start: '2026-12-01', end: '2026-12-14' }]),
  // Payroll Entry List trailing-hours feature (owner ask, 2026-12-14) -- AdminPayrollEntryTab
  // now also loads the geid link + pay-period history; both empty here is fine, same
  // degrade-to-flat-default posture as every other loader this tab already falls back from.
  loadQsrGeidLinks: vi.fn().mockResolvedValue([]),
  loadQsrPayPeriodHistoryForGeids: vi.fn().mockResolvedValue([]),
}));

describe('AdminReportsTab > Invite Status + Payroll Entry List tabs (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }
  function clickTab(container, label) {
    const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith(label));
    expect(b).toBeTruthy();
    return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }

  it('Invite Status tab renders the real join -- accepted, stale and no-record rows all show', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const profiles = [
      { id: 'p1', email: 'alice@example.com', name: 'Alice', role: 'gm' },
      { id: 'p2', email: 'old-timer@example.com', name: 'Old Timer', role: 'gm' },
    ];
    const pendingInvites = [
      { email: 'alice@example.com', invitedAt: '2026-12-01T00:00:00Z', consumedAt: '2026-12-02T00:00:00Z' },
      { email: 'bob@example.com', invitedAt: '2026-11-01T00:00:00Z', consumedAt: null },
    ];
    const roster = [{ personId: 'p1', name: 'Alice' }];
    const admin = { id: 'p1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: [],
      profilesById: { p1: profiles[0], p2: profiles[1] }, profiles, pendingInvites,
    }));
    await clickTab(container, 'Invite Status');
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('bob@example.com');
    expect(container.textContent).toContain('old-timer@example.com');
    expect(container.textContent).toContain('Link expired');
    expect(container.textContent).toContain('No invite record');
  });

  it('the Invite Status sub-nav label shows a live stale count', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const pendingInvites = [{ email: 'bob@example.com', invitedAt: '2026-11-01T00:00:00Z', consumedAt: null }];
    const admin = { id: 'p1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [], me: admin, requests: [], profilesById: {}, profiles: [], pendingInvites,
    }));
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Invite Status'));
    expect(tabBtn.textContent).toMatch(/Invite Status · 1/);
  });

  it('Payroll Entry List tab loads real pay periods, defaults to the open one, and lists an overlapping approved request', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const requests = [
      { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-05', endDate: '2026-12-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z' },
      { id: 'r2', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2027-01-05', endDate: '2027-01-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z' },
    ];
    const roster = [{ personId: 'p1', name: 'Alice' }];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    // loadQsrPayPeriods() resolves asynchronously -- flush before asserting the defaulted range.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).not.toContain('2027'); // the January request is outside the Dec period
  });
});
