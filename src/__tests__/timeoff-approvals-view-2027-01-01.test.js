// @ts-nocheck
// @vitest-environment happy-dom
// Owner list, 2027-01-01: every approval in one report, everyone coming up, above-store people no longer dropped, one color
// per type on the calendar, and an Audit Log in plain words.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const { exportReportCSV, printReportHTML, decisionLog, auditLog } = vi.hoisted(() => ({ exportReportCSV: vi.fn(), printReportHTML: vi.fn(), decisionLog: vi.fn(), auditLog: vi.fn(async () => []) }));
vi.mock('../utils/report-export.js', async (orig) => ({ ...(await orig()), exportReportCSV, printReportHTML }));
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), loadTimeOffDecisionLog: decisionLog, loadTimeOffAuditLog: auditLog }));
import { upcomingTimeOff, approvalsReport } from '../engine/time-off-approvals.js';
import { tidyAuditLog, timeOffAuditEntrySummary, timeOffAuditDetails, timeOffDetailReport, inReportScope } from '../engine/time-off.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const profiles = [
  { id: 'adm', name: 'Ada Admin', role: 'office_staff', accessible_locs: ['99999'] }, { id: 'dir', name: 'Dirk Director', role: 'do', accessible_locs: ['3708'] },
  { id: 'tech', name: 'Tia Tech', role: 'it_tech', accessible_locs: [] }, { id: 'crew', name: 'Cam Crew', role: 'manager', accessible_locs: ['0003708'] },
];
const name = id => profiles.find(p => p.id === id)?.name || id;
const req = (id, personId, loc, bucket, startDate, endDate, status) => ({ id, personId, loc, bucket, startDate, endDate, status, daysRequested: 1, createdAt: '2026-12-29T15:00:00Z', decidedAt: '2026-12-30T15:00:00Z' });
const requests = [
  req('r1', 'tech', '', 'holiday', '2099-05-14', '2099-05-14', 'approved'), req('r2', 'crew', '0003708', 'pto', '2099-04-01', '2099-04-02', 'approved'),
  req('r3', 'crew', '0003708', 'vacation', '2099-06-01', '2099-06-01', 'pending'), req('r4', 'crew', '0003708', 'pto', '2099-07-01', '2099-07-01', 'cancelled'),
  req('r5', 'crew', '0003708', 'pto', '2099-08-01', '2099-08-01', 'cancelled'), req('r6', 'crew', '0003708', 'pto', '2020-01-01', '2020-01-01', 'approved'),
  req('r7', 'crew', '0003708', 'pto', '2099-09-01', '2099-09-01', 'denied'),
];
const ok = (id, who, at) => ({ id: 'a' + id, action: 'request.approve', targetId: id, actorId: who, createdAt: at });
const log = [ok('r1', 'dir', '2026-12-30T22:25:00Z'), ok('r2', 'adm', '2026-12-31T15:58:00Z'), ok('r2', 'dir', '2026-12-31T10:00:00Z'), ok('r5', 'adm', '2026-12-20T10:00:00Z')];

describe('approvals, pure', () => {
  it('one row per approval, newest first, newest approver wins; approved then cancelled stays, never-approved does not', () => {
    const { rows } = approvalsReport({ requests, log });
    expect(rows.map(r => [r.id, r.approverId, r.status])).toEqual([['r2', 'adm', 'approved'], ['r1', 'dir', 'approved'], ['r6', null, 'approved'], ['r5', 'adm', 'cancelled']]);
  });
  it('someone above the stores is in the office scope, not in a store scope', () => {
    expect(approvalsReport({ requests, log, scopeLocs: ['3708', '99999'] }).rows.map(r => r.id)).toContain('r1');
    expect(approvalsReport({ requests, log, scopeLocs: ['3708'] }).rows.map(r => r.id)).not.toContain('r1');
    expect(timeOffDetailReport({ requests, auditLog: log, scopeLocs: ['3708', '99999'] }).rows.find(r => r.requestId === 'r1' || r.id === 'r1' || r.personId === 'tech')).toBeTruthy();
    expect([inReportScope('', ['99999']), inReportScope('', ['3708']), inReportScope('0003708', ['3708']), inReportScope('', null)]).toEqual([true, false, true, true]);
  });
  it('coming up: approved and waiting, soonest first, nothing finished, denied or cancelled', () => {
    expect(upcomingTimeOff(requests, '2027-01-01').map(r => r.id)).toEqual(['r2', 'r1', 'r3']);
  });
});

describe('Audit Log in plain words', () => {
  const T = '2026-12-30T22:25:02.000Z', T2 = '2026-12-30T22:25:02.400Z';
  const raw = { id: 'r1', loc: '', paid: true, bucket: 'holiday', person_id: 'tech', start_date: '2027-05-14', end_date: '2027-05-14', days_requested: 1 };
  const bal = used => ({ loc: '99999', used_days: used, granted_days: 3, adjusted_days: 0, carried_in_days: 0, grant_source: 'auto' });
  const rows = [
    { id: '1', actorId: 'dir', action: 'request.approve', targetId: 'r1', before: { ...raw, status: 'pending' }, after: { status: 'approved', comment: null }, deviceInfo: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7)', createdAt: T },
    { id: '2', actorId: 'dir', action: 'db.request.update', targetId: 'r1', before: { ...raw, status: 'pending' }, after: { ...raw, status: 'approved' }, createdAt: T2 },
    { id: '3', actorId: 'dir', action: 'db.balance.change', targetId: 'tech:holiday:2027', before: bal(0), after: bal(1), createdAt: T2 },
    { id: '4', actorId: null, action: 'db.balance.change', targetId: 'crew:pto:2027', before: bal(0), after: bal(2), createdAt: '2026-12-31T01:00:00Z' },
    { id: '5', actorId: null, action: 'db.balance.change', targetId: 'adm:pto:2027', before: null, after: bal(0), createdAt: '2026-12-29T01:00:00Z' },
    { id: '6', actorId: null, action: 'db.balance.change', targetId: 'adm:vacation:2027', before: null, after: { ...bal(0), granted_days: 10 }, createdAt: '2026-12-29T01:00:00Z' },
    { id: '7', actorId: 'crew', action: 'request.draft_save', targetId: 'crew', after: {}, createdAt: '2026-12-28T18:01:00Z' },
    { id: '8', actorId: 'crew', action: 'request.draft_save', targetId: 'crew', after: {}, createdAt: '2026-12-28T18:00:00Z' },
    { id: '9', actorId: 'dir', action: 'db.request.update', targetId: 'r9', before: { ...raw, status: 'pending' }, after: { ...raw, status: 'approved' }, createdAt: T },
  ];
  const o = { nameOf: name, storeLabelOf: l => `Store ${l}`, fmtDate: d => d };
  const tidy = tidyAuditLog(rows);
  it('the database echoes fold into the approval; a change with no matching entry stays', () => {
    expect(tidy.map(e => e.id)).toEqual(['1', '4', '5', '7', '9']);
    expect(rows).toHaveLength(9);
  });
  it('another person acting in the same minute is never folded in', () => {
    expect(tidyAuditLog([rows[0], { ...rows[2], actorId: 'adm' }])).toHaveLength(2);
  });
  it('every line is a sentence', () => {
    expect(tidy.map(e => timeOffAuditEntrySummary(e, o))).toEqual([
      "Approved Tia Tech's Holiday request (2027-05-14)", "Cam Crew's 2027 PTO balance: used went from 0 to 2 days",
      "Set up Ada Admin's 2027 balances: PTO 3, Vacation 10 days", 'Cam Crew saved an in-progress request draft',
      "Changed Tia Tech's Holiday request (2027-05-14) from pending to approved",
    ]);
  });
  it('details are words: no ids, table names, NaN or "(not set)"', () => {
    const d = timeOffAuditDetails(tidy[0], o);
    expect(Object.fromEntries(d.map(x => [x.label, x.text]))).toEqual({ Who: 'Tia Tech', Store: 'Above store', Type: 'Holiday', Dates: '2027-05-14', Days: '1', Status: 'pending → approved', '2027 Holiday': 'used went from 0 to 1 days', 'Done on': 'iPhone' });
    expect(JSON.stringify(tidy.map(e => timeOffAuditDetails(e, o)))).not.toMatch(/NaN|not set|undefined|time_off_|person_id|r1|Mozilla/);
  });
});

describe('on screen', () => {
  let container, root;
  beforeEach(() => { decisionLog.mockResolvedValue(log); exportReportCSV.mockClear(); printReportHTML.mockClear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
  const button = t => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t));
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
  async function openReport(props = {}) {
    const { AdminReportsTab } = await import('../views/time-off.js');
    await import('../views/time-off-approvals.js');
    await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies: {}, roster: [], me: { id: 'adm', role: 'admin' }, requests, profiles, profilesById: Object.fromEntries(profiles.map(p => [p.id, p])), routing: [], admins: [], ...props })); });
    const tab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approvals');
    if (tab) { await act(async () => { tab.click(); }); await settle(); }
    return tab;
  }
  it('Reports > Approvals lists everyone, above-store people included, filters by approver, and files what is showing', async () => {
    await openReport();
    expect([...container.querySelectorAll('[data-approval-row]')].map(e => e.dataset.approvalRow)).toEqual(['r2', 'r1', 'r6', 'r5']);
    expect(container.querySelector('[data-approval-row="r1"]').textContent).toMatch(/Tia Tech.*Above store.*Holiday.*Dirk Director.*Approved/);
    expect(container.querySelector('[data-approval-row="r5"]').textContent).toContain('Cancelled later');
    const pick = container.querySelector('select[aria-label="Approved by"]');
    await act(async () => { pick.value = 'dir'; pick.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { button('Export CSV').click(); button('Print').click(); });
    expect(exportReportCSV.mock.calls[0][0].rows.map(r => [r[0], r[7]])).toEqual([['Tia Tech', 'Dirk Director']]);
    expect(printReportHTML.mock.calls[0][0].rows).toHaveLength(1);
  });
  it('says so when the approver names cannot be loaded, instead of looking complete', async () => {
    decisionLog.mockResolvedValue(null);
    await openReport();
    expect(container.textContent).toContain('could not be loaded');
  });
  it('view-only owners do not get it: the decision log is admin-only', async () => {
    expect(await openReport({ viewOnly: true })).toBeUndefined();
  });
  it('Coming up shows all by month with the approver, and a name opens the person', async () => {
    const { UpcomingList } = await import('../views/time-off-approvals.js');
    const onOpenPerson = vi.fn();
    await act(async () => { root.render(React.createElement(UpcomingList, { requests, today: '2027-01-01', nameOf: name, storeOf: l => l || 'Above store', typeOf: b => b, colorOf: () => '#000', rangeOf: r => r.startDate, onOpenPerson })); });
    await settle();
    expect([...container.querySelectorAll('[data-upcoming-row]')].map(e => e.dataset.upcomingRow)).toEqual(['r2', 'r1', 'r3']);
    expect(container.querySelector('[data-upcoming-row="r1"]').textContent).toContain('Approved by Dirk Director');
    expect(container.querySelector('[data-upcoming-row="r3"]').textContent).toContain('Waiting');
    await act(async () => { button('Tia Tech').click(); });
    expect(onOpenPerson).toHaveBeenCalledWith('tech');
  });
  it('the Approvals tab has the "See all" button and it opens that list', async () => {
    const { ApprovalsTab } = await import('../views/time-off.js');
    const byId = Object.fromEntries(profiles.map(p => [p.id, p]));
    await act(async () => { root.render(React.createElement(ApprovalsTab, { me: { id: 'adm', role: 'admin' }, requests, profilesById: byId, profiles, balances: [], routing: [], tempCoverage: [], blackouts: [], roster: [], admins: [{ personId: 'adm', superAdmin: true }], isAdmin: true, isTimeOffAdmin: true, policies: {}, onDecided: async () => {}, onOpenPerson: () => {} })); });
    await settle();
    const see = document.querySelector('[data-see-upcoming]');
    expect(see.textContent).toContain('See all 3 coming up');
    await act(async () => { see.click(); });
    await settle();
    expect(document.querySelectorAll('[data-upcoming-row]')).toHaveLength(3);
  });
  it('the Approvals tab says where each person works: on the cards, in Needs action now and in Coming up', async () => {
    const { ApprovalsTab } = await import('../views/time-off.js');
    const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const rows = [req('p1', 'crew', '0003708', 'pto', '2099-06-01', '2099-06-01', 'pending'), req('p2', 'tech', '', 'pto', '2099-06-02', '2099-06-02', 'pending'), req('c1', 'crew', '0003708', 'vacation', soon, soon, 'approved')];
    await act(async () => { root.render(React.createElement(ApprovalsTab, { me: { id: 'adm', role: 'admin' }, requests: rows, profilesById: Object.fromEntries(profiles.map(p => [p.id, p])), isAdmin: true, policies: {}, onDecided: () => {} })); });
    await settle();
    const at = id => [...container.querySelectorAll(`[data-request-store="${id}"]`)].map(e => e.textContent);
    expect(at('p1')).toHaveLength(2); // Needs action now, and its card
    expect(at('p1').every(t => t.includes('Ardmore-Broadway'))).toBe(true);
    expect(at('p2')).toEqual(['Above store', 'Above store']);
    expect(container.querySelector('[data-coming-up] [data-request-store="c1"]').textContent).toContain('Ardmore-Broadway');
  });
  // Owner, 2027-01-01: a request for Oct 1 showed "SEP 1" on its little calendar. The month was read in the phone's time zone.
  it('the little calendar shows the right month for the first of a month, in Central time', async () => {
    const { DateChip } = await import('../components/PersonBadge.js');
    const tz = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      expect(new Date('2027-10-01T00:00:00Z').getDate()).toBe(30); // really running in Central time
      const shows = async iso => { await act(async () => { root.render(React.createElement(DateChip, { iso })); }); return container.textContent; };
      expect(await shows('2027-10-01')).toBe('Oct1');
      expect(await shows('2027-01-01')).toBe('Jan1');
      expect(await shows('2027-06-18')).toBe('Jun18');
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });
});
