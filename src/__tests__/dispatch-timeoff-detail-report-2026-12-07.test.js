// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Detail report (owner ask, 2026-12-07: "create a report that goes into detail by scope
// of days off by individual with date as well... columns for requested date, approved date...
// select pending, denied (with reason), approved and canceled (noting who canceled it, user or
// someone else)"). Pure-logic tests for engine/time-off.js's timeOffDetailReport/
// timeOffDetailReportCsvRows -- the join-to-audit-log logic (who denied/approved/cancelled, and
// for a cancellation specifically whether it was the requester themself) is the part most likely
// to silently regress, so it's exercised directly rather than only through a rendered component --
// plus a rendered check that AdminReportsTab's new "Detail" tab actually wires up (loads the
// audit log lazily on first open, status chips filter, rows render), not just that the engine
// function works in isolation.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { timeOffDetailReport, timeOffDetailReportCsvRows } from '../engine/time-off.js';

const requests = [
  { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-12', daysRequested: 3, status: 'denied', createdAt: '2026-12-01T10:00:00Z', decidedAt: '2026-12-02T10:00:00Z' },
  { id: 'r2', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-20', endDate: '2026-12-21', daysRequested: 2, status: 'cancelled', createdAt: '2026-12-03T10:00:00Z', decidedAt: '2026-12-04T10:00:00Z' },
  { id: 'r3', personId: 'p2', loc: '0003708', bucket: 'pto', startDate: '2026-12-15', endDate: '2026-12-15', daysRequested: 1, status: 'cancelled', createdAt: '2026-12-05T10:00:00Z', decidedAt: '2026-12-06T10:00:00Z' },
  { id: 'r4', personId: 'p2', loc: '0005183', bucket: 'pto', startDate: '2026-12-25', endDate: '2026-12-26', daysRequested: 2, status: 'pending', createdAt: '2026-12-07T10:00:00Z' },
  { id: 'r5', personId: 'p3', loc: '0003708', bucket: 'vacation', startDate: '2026-12-01', endDate: '2026-12-01', daysRequested: 1, status: 'approved', createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-21T10:00:00Z' },
];
const auditLog = [
  { targetId: 'r1', action: 'request.deny', actorId: 'admin1', after: { comment: 'blackout period' } },
  { targetId: 'r2', action: 'request.cancel', actorId: 'p1' }, // self-cancelled
  { targetId: 'r3', action: 'request.cancel', actorId: 'admin1' }, // cancelled by someone else
  { targetId: 'r5', action: 'request.override_approve', actorId: 'admin1' },
];

describe('timeOffDetailReport', () => {
  it('returns every request when no scope/status filter is given, newest-requested first', () => {
    const report = timeOffDetailReport({ requests, auditLog });
    expect(report.count).toBe(5);
    expect(report.rows.map(r => r.id)).toEqual(['r4', 'r3', 'r2', 'r1', 'r5']);
  });

  it('scopeLocs filters to only requests at those (unpadded) locations', () => {
    const report = timeOffDetailReport({ requests, auditLog, scopeLocs: ['3708'] });
    expect(report.rows.map(r => r.id).sort()).toEqual(['r1', 'r2', 'r3', 'r5']);
  });

  it('scopePersonId filters to one person, overriding scopeLocs', () => {
    const report = timeOffDetailReport({ requests, auditLog, scopeLocs: ['5183'], scopePersonId: 'p1' });
    expect(report.rows.map(r => r.id).sort()).toEqual(['r1', 'r2']);
  });

  it('statusFilter restricts to the named statuses only', () => {
    const report = timeOffDetailReport({ requests, auditLog, statusFilter: ['denied', 'cancelled'] });
    expect(report.rows.map(r => r.id).sort()).toEqual(['r1', 'r2', 'r3']);
    expect(report.statusFilter).toEqual(['denied', 'cancelled']);
  });

  it('a denied request carries its denial reason and who denied it', () => {
    const report = timeOffDetailReport({ requests, auditLog, scopePersonId: 'p1' });
    const r1 = report.rows.find(r => r.id === 'r1');
    expect(r1.denyReason).toBe('blackout period');
    expect(r1.decidedByActorId).toBe('admin1');
  });

  it('a self-cancelled request is distinguished from one cancelled by someone else', () => {
    const report = timeOffDetailReport({ requests, auditLog });
    const r2 = report.rows.find(r => r.id === 'r2'); // p1 cancelled their own
    const r3 = report.rows.find(r => r.id === 'r3'); // admin1 cancelled p2's
    expect(r2.cancelledBySelf).toBe(true);
    expect(r3.cancelledBySelf).toBe(false);
    expect(r3.decidedByActorId).toBe('admin1');
  });

  it('cancelledBySelf is null (not false) for a non-cancelled row -- no cancel decision to compare', () => {
    const report = timeOffDetailReport({ requests, auditLog, statusFilter: ['pending', 'denied', 'approved'] });
    for (const r of report.rows) expect(r.cancelledBySelf).toBeNull();
  });

  it('an override-approve (ApprovalsTab\'s second approve path) resolves the same as a plain approve', () => {
    const report = timeOffDetailReport({ requests, auditLog, scopePersonId: 'p3' });
    expect(report.rows[0].decidedByActorId).toBe('admin1');
  });

  it('a request with no matching audit entry yet (e.g. still pending) has null decision fields, not a crash', () => {
    const report = timeOffDetailReport({ requests, auditLog, scopePersonId: 'p2', statusFilter: ['pending'] });
    expect(report.rows[0]).toMatchObject({ decidedByActorId: null, denyReason: null, decidedAt: null });
  });
});

describe('timeOffDetailReportCsvRows', () => {
  const nameOf = id => ({ p1: 'Alice', p2: 'Bob', p3: 'Casey', admin1: 'Dana Admin' }[id] || id);

  it('"Decided by" reads Self (employee) for a self-cancel and the actor\'s name for someone else', () => {
    const report = timeOffDetailReport({ requests, auditLog });
    const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf });
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- 'JTC'/'Job Title' appended.
    expect(headers).toEqual(['Name', 'Location', 'Type', 'Status', 'Start', 'End', 'Days', 'Requested', 'Decided', 'Decided by', 'Note', 'JTC', 'Job Title']);
    const decidedByCol = headers.indexOf('Decided by');
    const r2Row = rows.find(r => r[0] === 'Alice' && r[headers.indexOf('Start')] === '2026-12-20');
    const r3Row = rows.find(r => r[0] === 'Bob' && r[headers.indexOf('Start')] === '2026-12-15');
    expect(r2Row[decidedByCol]).toBe('Self (employee)');
    expect(r3Row[decidedByCol]).toBe('Dana Admin');
  });

  it('carries the deny reason into the Note column', () => {
    const report = timeOffDetailReport({ requests, auditLog, statusFilter: ['denied'] });
    const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf });
    expect(rows[0][headers.indexOf('Note')]).toBe('blackout period');
  });

  it('appends a trailing "Generated: <timestamp>" row when generatedAt is given, and omits it otherwise', () => {
    const report = timeOffDetailReport({ requests, auditLog, statusFilter: ['pending'] });
    const withTs = timeOffDetailReportCsvRows(report, { nameOf, generatedAt: '2026-12-07 1:00 PM' });
    expect(withTs.rows[withTs.rows.length - 1][0]).toBe('Generated: 2026-12-07 1:00 PM');
    const withoutTs = timeOffDetailReportCsvRows(report, { nameOf });
    expect(withoutTs.rows.some(r => String(r[0]).startsWith('Generated:'))).toBe(false);
  });
});

// Rendered integration: AdminReportsTab's new "Detail" tab actually wires the engine function
// in -- loads the audit log lazily (only once the tab is opened, same convention
// AdminDenialsTab's own effect already uses), filters by status, and shows real rows.
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadTimeOffDecisionLog: async (...a) => (await import('../lib/supabase.js')).loadTimeOffAuditLog(...a),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([
    { id: 'a1', targetId: 'req-denied', action: 'request.deny', actorId: 'admin1', after: { comment: 'blackout period' } },
  ]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
}));

describe('AdminReportsTab > Detail tab (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }

  it('switching to Detail loads the audit log and renders a scoped, status-filtered request list', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const detailRequests = [
      { id: 'req-denied', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-11', daysRequested: 2, status: 'denied', createdAt: '2026-12-01T10:00:00Z', decidedAt: '2026-12-02T10:00:00Z' },
      { id: 'req-pending', personId: 'p2', loc: '0003708', bucket: 'pto', startDate: '2026-12-20', endDate: '2026-12-20', daysRequested: 1, status: 'pending', createdAt: '2026-12-03T10:00:00Z' },
    ];
    const profilesById = { p1: { id: 'p1', name: 'Alice' }, p2: { id: 'p2', name: 'Bob' } };
    const roster = [{ personId: 'p1', name: 'Alice' }, { personId: 'p2', name: 'Bob' }];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: detailRequests, profilesById,
    }));

    const detailTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Detail');
    expect(detailTabBtn).toBeTruthy();
    await act(async () => { detailTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Audit log load is async -- flush it before asserting on the joined row.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('Bob');
    expect(container.textContent).toContain('blackout period');

    const deniedChip = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Denied');
    const pendingChip = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Pending');
    expect(deniedChip).toBeTruthy();
    expect(pendingChip).toBeTruthy();
    // Deselect every status except Denied -- Bob's pending row should disappear, Alice's stays.
    for (const chip of [...container.querySelectorAll('button')]) {
      const label = chip.textContent.trim();
      if (['Pending', 'Approved', 'Cancelled'].includes(label)) await act(async () => { chip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    }
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).not.toContain('Bob');
  });
});

describe('AdminDetailReportTab -- view modes (table/calendar/combo)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }
  // Dynamic, not hardcoded dates (standing rule) -- an approved request covering TODAY so the
  // default current-month calendar view has something real to show regardless of when this runs.
  const todayKey = new Date().toISOString().slice(0, 10);
  const viewModeRequests = [
    { id: 'rv1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: todayKey, endDate: todayKey, daysRequested: 1, status: 'approved', createdAt: todayKey },
  ];
  it('defaults to Table, and switching to Calendar shows a month grid with the approved person\'s name on today\'s cell', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const profilesById = { p1: { id: 'p1', name: 'Alice' } };
    const roster = [{ personId: 'p1', name: 'Alice' }];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: viewModeRequests, profilesById,
    }));
    const detailTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Detail');
    await act(async () => { detailTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Alice'))).toBe(true); // table row

    const calendarToggle = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Calendar');
    expect(calendarToggle).toBeTruthy();
    await act(async () => { calendarToggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    expect(container.textContent).toContain('Alice');
    // Table rows (clickable buttons with the person's name) should no longer render in pure Calendar mode.
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Alice'))).toBe(false);
  });

  it('Combo mode shows both the calendar grid and the table at once', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const profilesById = { p1: { id: 'p1', name: 'Alice' } };
    const roster = [{ personId: 'p1', name: 'Alice' }];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: viewModeRequests, profilesById,
    }));
    const detailTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Detail');
    await act(async () => { detailTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    const comboToggle = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Combo');
    await act(async () => { comboToggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    // The table row (a clickable button) is present alongside the calendar.
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Alice'))).toBe(true);
  });

  it('month navigation (←/→) moves the calendar view without touching the status filter or table', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const profilesById = { p1: { id: 'p1', name: 'Alice' } };
    const roster = [{ personId: 'p1', name: 'Alice' }];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: viewModeRequests, profilesById,
    }));
    const detailTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Detail');
    await act(async () => { detailTabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const calendarToggle = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Calendar');
    await act(async () => { calendarToggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const currentLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    expect(container.textContent).toContain(currentLabel);
    const nextBtn = [...container.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Next month');
    await act(async () => { nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).not.toContain(currentLabel);
  });
});
