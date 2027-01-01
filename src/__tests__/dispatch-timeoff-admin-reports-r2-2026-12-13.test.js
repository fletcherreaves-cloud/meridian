// @vitest-environment happy-dom
// @ts-nocheck
// PM onboarding dispatch, round 2 (owner-approved 2026-12-13, Rowan's reports-scoping pass) --
// four items on top of the Invite Status + Payroll Entry List reports that shipped 2026-12-12:
//   1. CSV/PDF export added to those same two reports (they shipped with none).
//   2. At-Risk-of-Forfeiture promoted out of Balances Report's own collapsed banner into its own
//      scope-tiered report tab.
//   3. Admin Actions -- an admin-initiated-only filter over the same audit log, scoped by
//      location tier + date range.
//   4. Manager Response Time -- time-to-decision per approver.
// Pure-logic tests for the new engine/time-off.js functions first (the self-service/admin split
// and the turnaround-time math are the parts most likely to silently regress), then rendered
// checks that AdminReportsTab actually wires every new tab in -- not just that the engine
// functions work in isolation (this repo's own "would this verification still pass if the wiring
// were deleted?" standing rule).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { afterEach as _afterEachRealTimers } from 'vitest';
_afterEachRealTimers(() => { vi.useRealTimers(); });
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  isAdminInitiatedAuditEntry, timeOffAdminActionReport, timeOffAdminActionReportCsvRows,
  managerResponseTimeReport, managerResponseTimeReportCsvRows,
  inviteAcceptanceReportCsvRows, payrollManualEntryListCsvRows, timeOffAtRiskReportCsvRows,
  timeOffUtilizationReport, timeOffDetailReport,
} from '../engine/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

// ── Pure engine tests ─────────────────────────────────────────────────────────────────────────

describe('isAdminInitiatedAuditEntry', () => {
  it('excludes the three pure self-service actions', () => {
    expect(isAdminInitiatedAuditEntry({ action: 'request.submit' })).toBe(false);
    expect(isAdminInitiatedAuditEntry({ action: 'request.draft_save' })).toBe(false);
    expect(isAdminInitiatedAuditEntry({ action: 'request.draft_expired' })).toBe(false);
  });

  it('includes manual grants, overrides, auto-grants, staged awards, and settings/account edits', () => {
    for (const action of [
      'request.approve', 'request.deny', 'request.reopen', 'request.override_approve',
      'request.approve_bucket_override', 'request.award', 'balance.adjust', 'balance.auto_grant',
      'balance_change.propose', 'balance_change.approve', 'balance_change.deny',
      'admin.grant', 'admin.revoke', 'admin.force_relogin',
      'account.mark_transfer', 'account.deactivate', 'account.reactivate',
      'exception.dismiss', 'exception.dismiss_undo',
      'routing.edit', 'routing.mass_edit', 'temp_coverage.edit', 'blackout.edit',
      'benefit_tier.edit', 'policy.edit',
    ]) {
      expect(isAdminInitiatedAuditEntry({ action })).toBe(true);
    }
  });

  it('request.cancel is admin-initiated only when the actor differs from the subject', () => {
    expect(isAdminInitiatedAuditEntry({ action: 'request.cancel', actorId: 'p1' }, 'p1')).toBe(false); // self-cancel
    expect(isAdminInitiatedAuditEntry({ action: 'request.cancel', actorId: 'admin1' }, 'p1')).toBe(true); // admin cancelled someone else's
  });

  it('request.cancel with no resolvable subject defaults to showing it, never silently hiding it', () => {
    expect(isAdminInitiatedAuditEntry({ action: 'request.cancel', actorId: 'admin1' }, null)).toBe(true);
  });
});

describe('timeOffAdminActionReport', () => {
  const requests = [
    { id: 'req1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-10', daysRequested: 1, status: 'cancelled', createdAt: '2026-12-01T10:00:00Z' },
    { id: 'req2', personId: 'p2', loc: '0005183', bucket: 'pto', startDate: '2026-12-15', endDate: '2026-12-15', daysRequested: 1, status: 'cancelled', createdAt: '2026-12-03T10:00:00Z' },
  ];
  const roster = [{ personId: 'p1', name: 'Alice', loc: '0003708' }, { personId: 'p2', name: 'Bob', loc: '0005183' }];
  const auditLog = [
    { id: 'a1', actorId: 'p1', action: 'request.submit', targetId: 'req1', after: { person_id: 'p1' }, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'a2', actorId: 'admin1', action: 'balance.adjust', targetId: 'p1:vacation:2026', after: { grantedDays: 10 }, createdAt: '2026-12-02T09:00:00Z' },
    { id: 'a3', actorId: 'p1', action: 'request.cancel', targetId: 'req1', createdAt: '2026-12-02T10:00:00Z' }, // self-cancel
    { id: 'a4', actorId: 'admin1', action: 'request.cancel', targetId: 'req2', createdAt: '2026-12-04T10:00:00Z' }, // cancelled on someone else's behalf
    { id: 'a5', actorId: 'admin1', action: 'request.award', targetId: 'req3', after: { person_id: 'p2', loc: '5183' }, createdAt: '2026-12-05T10:00:00Z' },
  ];

  it('excludes self-service rows and the self-cancel, includes every other admin-initiated row', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster });
    const ids = report.rows.map(r => r.id);
    expect(ids).not.toContain('a1'); // request.submit -- self-service
    expect(ids).not.toContain('a3'); // self-cancel
    expect(ids.sort()).toEqual(['a2', 'a4', 'a5']);
    expect(report.count).toBe(3);
  });

  it('resolves a location for balance.adjust (no loc in its own payload) via the roster', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster });
    expect(report.rows.find(r => r.id === 'a2').loc).toBe('3708');
  });

  it('resolves a location for request.cancel (no payload at all) via the underlying request', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster });
    expect(report.rows.find(r => r.id === 'a4').loc).toBe('5183');
  });

  it('scopeLocs filters to the resolved location', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster, scopeLocs: ['3708'] });
    expect(report.rows.map(r => r.id)).toEqual(['a2']);
  });

  it('scopePersonId filters to the resolved subject', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster, scopePersonId: 'p2' });
    expect(report.rows.map(r => r.id).sort()).toEqual(['a4', 'a5']);
  });

  it('dateFrom/dateTo restrict by createdAt', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster, dateFrom: '2026-12-04', dateTo: '2026-12-04' });
    expect(report.rows.map(r => r.id)).toEqual(['a4']);
  });

  it('sorts newest first', () => {
    const report = timeOffAdminActionReport({ auditLog, requests, roster });
    expect(report.rows.map(r => r.id)).toEqual(['a5', 'a4', 'a2']);
  });
});

describe('timeOffAdminActionReportCsvRows', () => {
  it('produces a flat row per entry plus a trailing generated-at row', () => {
    const report = { rows: [{ id: 'a1', createdAt: '2026-12-02T09:00:00Z', actorId: 'admin1', action: 'balance.adjust', subjectId: 'p1', loc: '3708', targetId: 'p1:vacation:2026', after: { grantedDays: 10 } }] };
    const nameOf = id => ({ admin1: 'Admin One', p1: 'Alice' }[id] || id);
    const { headers, rows } = timeOffAdminActionReportCsvRows(report, { nameOf, storeLabelOf: l => `Store ${l}`, generatedAt: '2026-12-13 9:00 AM' });
    expect(headers).toEqual(['When', 'Admin / approver', 'Action', 'Subject', 'Location', 'What changed']);
    expect(rows[0][1]).toBe('Admin One');
    expect(rows[0][2]).toBe('Balance adjusted');
    expect(rows[0][3]).toBe('Alice');
    expect(rows[0][4]).toBe('Store 3708');
    expect(rows[rows.length - 1][0]).toContain('Generated: 2026-12-13 9:00 AM');
  });
});

describe('managerResponseTimeReport', () => {
  const requests = [
    { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-10', daysRequested: 1, status: 'approved', createdAt: '2026-12-01T10:00:00Z', decidedAt: '2026-12-01T14:00:00Z' },
    { id: 'r2', personId: 'p2', loc: '0003708', bucket: 'pto', startDate: '2026-12-15', endDate: '2026-12-15', daysRequested: 1, status: 'denied', createdAt: '2026-12-02T10:00:00Z', decidedAt: '2026-12-06T14:00:00Z' },
    { id: 'r3', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-20', endDate: '2026-12-20', daysRequested: 1, status: 'pending', createdAt: '2026-12-07T10:00:00Z' },
    { id: 'r4', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-22', endDate: '2026-12-22', daysRequested: 1, status: 'cancelled', createdAt: '2026-12-08T10:00:00Z', decidedAt: '2026-12-08T11:00:00Z' },
  ];
  const auditLog = [
    { targetId: 'r1', action: 'request.approve', actorId: 'admin1' },
    { targetId: 'r2', action: 'request.deny', actorId: 'admin1', after: { comment: 'blackout' } },
    { targetId: 'r4', action: 'request.cancel', actorId: 'p1' },
  ];

  it('includes only approved/denied rows with a real decidedByActorId -- pending and cancelled are excluded', () => {
    const report = managerResponseTimeReport({ requests, auditLog });
    expect(report.count).toBe(2);
    expect(report.rows.map(r => r.id).sort()).toEqual(['r1', 'r2']);
  });

  it('computes exact turnaround hours (4h and 100h) and groups both under the one approver', () => {
    const report = managerResponseTimeReport({ requests, auditLog });
    expect(report.byApprover).toHaveLength(1);
    const g = report.byApprover[0];
    expect(g.approverId).toBe('admin1');
    expect(g.count).toBe(2);
    expect(g.avgHours).toBeCloseTo(52, 5); // (4 + 100) / 2
    expect(g.medianHours).toBeCloseTo(52, 5);
    expect(g.maxHours).toBeCloseTo(100, 5);
  });

  it('flags a turnaround slower than the threshold', () => {
    const report = managerResponseTimeReport({ requests, auditLog, slowHoursThreshold: 72 });
    expect(report.byApprover[0].slowCount).toBe(1); // only the 100h one
  });

  it('a custom slowHoursThreshold changes which rows count as slow', () => {
    const report = managerResponseTimeReport({ requests, auditLog, slowHoursThreshold: 1 });
    expect(report.byApprover[0].slowCount).toBe(2); // both 4h and 100h now exceed a 1h bar
  });

  it('scopeLocs/scopePersonId pass straight through to the same timeOffDetailReport join Detail uses', () => {
    const scoped = managerResponseTimeReport({ requests, auditLog, scopePersonId: 'p2' });
    expect(scoped.rows.map(r => r.id)).toEqual(['r2']);
  });

  it('agrees with timeOffDetailReport on which rows are decided -- same underlying join, not a parallel one', () => {
    const report = managerResponseTimeReport({ requests, auditLog });
    const detail = timeOffDetailReport({ requests, auditLog, statusFilter: ['approved', 'denied'] });
    expect(report.rows.length).toBe(detail.rows.filter(r => r.decidedByActorId).length);
  });
});

describe('managerResponseTimeReportCsvRows', () => {
  it('one row per approver plus an overall total row', () => {
    const report = { slowHoursThreshold: 72, count: 2, overallAvgHours: 52, overallMedianHours: 52, byApprover: [{ approverId: 'admin1', count: 2, avgHours: 52, medianHours: 52, maxHours: 100, slowCount: 1 }] };
    const { headers, rows } = managerResponseTimeReportCsvRows(report, { nameOf: id => ({ admin1: 'Admin One' }[id] || id) });
    expect(headers[0]).toBe('Approver');
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- two trailing '' columns (no
    // jobTitleCodeByPersonId/roleByPersonId supplied here).
    expect(rows[0]).toEqual(['Admin One', 2, 52, 52, 100, 1, '', '']);
    expect(rows[1][0]).toBe('TOTAL / overall');
  });
});

describe('inviteAcceptanceReportCsvRows / payrollManualEntryListCsvRows / timeOffAtRiskReportCsvRows -- shape', () => {
  it('inviteAcceptanceReportCsvRows maps every row and applies the injected status label', () => {
    const report = { rows: [{ name: 'Alice', email: 'alice@x.com', role: 'gm', invitedAt: '2026-12-01T00:00:00Z', acceptedAt: null, lastLogin: null, status: 'stale', daysSinceInvite: 10 }] };
    const { headers, rows } = inviteAcceptanceReportCsvRows(report, { statusLabelOf: s => ({ stale: 'Overdue' }[s] || s) });
    expect(headers).toContain('Status');
    // + Location column after Email (2026-12-19); this row has no location, so it is blank.
    expect(rows[0]).toEqual(['Alice', 'alice@x.com', '', 'gm', '2026-12-01', '', '', 'Overdue', 10, 'alice@x.com']);
  });

  it('payrollManualEntryListCsvRows includes the chosen pay period and a flat row per request', () => {
    const list = { periodStart: '2026-12-01', periodEnd: '2026-12-14', count: 1, rows: [{ personId: 'p1', loc: '3708', bucket: 'vacation', daysRequested: 2, startDate: '2026-12-05', endDate: '2026-12-06', requestedAt: '2026-11-20T10:00:00Z' }] };
    const { rows } = payrollManualEntryListCsvRows(list, { nameOf: () => 'Alice', storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies: null });
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- two trailing '' columns.
    expect(rows[0]).toEqual(['Alice', 'Store 3708', 'vacation', '2 days', '2026-12-05', '2026-12-06', '2026-11-20', '', '']);
    expect(rows.some(r => String(r[0]).includes('Pay period'))).toBe(true);
  });

  it('timeOffAtRiskReportCsvRows lists each at-risk person plus a TOTAL row', () => {
    const report = { atRisk: [{ personId: 'p1', loc: '3708', available: 5, atRiskDays: 5 }, { personId: 'p2', loc: null, available: 2, atRiskDays: 2 }], carryoverRule: 'use_it_or_lose_it' };
    const { rows } = timeOffAtRiskReportCsvRows(report, { nameOf: id => ({ p1: 'Alice', p2: 'Bob' }[id] || id), storeLabelOf: l => `Store ${l}` });
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- two trailing '' columns.
    expect(rows[0]).toEqual(['Alice', 'Store 3708', 5, 5, '', '']);
    expect(rows[1]).toEqual(['Bob', 'District/patch', 2, 2, '', '']);
    expect(rows.find(r => r[0] === 'TOTAL')[3]).toBe(7);
  });
});

// ── Rendered integration: AdminReportsTab actually wires every new tab in ───────────────────────
vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadTimeOffDecisionLog: async (...a) => (await import('../lib/supabase.js')).loadTimeOffAuditLog(...a),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadQsrPayPeriods: vi.fn().mockResolvedValue([]),
  // Payroll Entry List trailing-hours feature (owner ask, 2026-12-14) -- see the matching note
  // in dispatch-timeoff-admin-reports-2026-12-12.test.js's own mock.
  loadQsrGeidLinks: vi.fn().mockResolvedValue([]),
  loadQsrPayPeriodHistoryForGeids: vi.fn().mockResolvedValue([]),
}));

const exportReportCSV = vi.fn();
let exportReportPDF = vi.fn().mockResolvedValue(undefined);
vi.mock('../utils/report-export.js', () => ({
  exportReportCSV: (...a) => exportReportCSV(...a),
  exportReportPDF: (...a) => exportReportPDF(...a),
  printReportHTML: vi.fn(),
}));

describe('AdminReportsTab -- new tabs (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }
  function clickTab(container, label) {
    const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith(label));
    expect(b, `no tab button found for "${label}"`).toBeTruthy();
    return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }
  function clickText(container, text) {
    const b = [...container.querySelectorAll('button')].find(x => x.textContent.includes(text));
    expect(b, `no button found containing "${text}"`).toBeTruthy();
    return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }

  beforeEach(() => {
    exportReportCSV.mockClear();
    exportReportPDF = vi.fn().mockResolvedValue(undefined);
  });

  it('Invite Status has CSV/PDF export, wired to the real inviteAcceptanceReport rows', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const profiles = [{ id: 'p1', email: 'alice@example.com', name: 'Alice', role: 'gm' }];
    const pendingInvites = [{ email: 'alice@example.com', invitedAt: '2026-12-01T00:00:00Z', consumedAt: '2026-12-02T00:00:00Z' }];
    const admin = { id: 'p1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster: [{ personId: 'p1', name: 'Alice' }], me: admin, requests: [],
      profilesById: { p1: profiles[0] }, profiles, pendingInvites,
    }));
    await clickTab(container, 'Invite Status');
    await clickText(container, 'Export CSV');
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const call = exportReportCSV.mock.calls[0][0];
    expect(call.filename).toContain('time-off-invite-status');
    expect(call.rows.some(r => r[0] === 'Alice')).toBe(true);

    { const pdfBtn = [...container.querySelectorAll('button')].find(x => x.textContent === 'PDF'); expect(pdfBtn).toBeTruthy(); await act(async () => { pdfBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); }
    expect(exportReportPDF).toHaveBeenCalledTimes(1);
    expect(exportReportPDF.mock.calls[0][0].title).toBe('Invite Status');
  });

  it('Payroll Entry List has CSV/PDF export once a period has rows', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const requests = [
      { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-05', endDate: '2026-12-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z' },
    ];
    const admin = { id: 'admin1', role: 'admin' };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster: [{ personId: 'p1', name: 'Alice' }],
      me: admin, requests, profilesById: {}, profiles: [],
    }));
    await clickTab(container, 'Payroll Entry List');
    // No real pay-period data -> falls back to manual Start/End date inputs (per that tab's own
    // header comment) -- set Start to a date the fixture request overlaps.
    const startInput = [...container.querySelectorAll('input[type=date]')][0];
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(startInput, '2026-12-01');
      startInput.dispatchEvent(new Event('input', { bubbles: true }));
      startInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Alice');
    await clickText(container, 'Export CSV');
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportCSV.mock.calls[0][0].filename).toContain('time-off-payroll-entry');
  });

  it('At Risk of Forfeiture promotes the same report.atRisk data Balances Report already computes, with its own export', async () => {
    // Forfeiture warnings only show in the last quarter of the current year (2026-12-20); pin the
    // clock to November of the report year so this at-risk case is in that window.
    { const _y = timeOffCurrentYear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(_y, 10, 15, 12)); }
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const YEAR = timeOffCurrentYear();
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    ];
    const roster = [{ personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }];
    const { container } = await mount(h(AdminReportsTab, {
      balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: { id: 'admin1', role: 'admin' }, requests: [],
    }));
    await clickTab(container, 'At Risk of Forfeiture');
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('8.0 day'); // 10 granted - 2 used = 8 available, all at risk under use-it-or-lose-it
    await clickText(container, 'Export CSV');
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportCSV.mock.calls[0][0].filename).toContain('time-off-at-risk');
  });

  it('Admin Actions shows admin-initiated rows and excludes a self-service submission', async () => {
    const { loadTimeOffAuditLog } = await import('../lib/supabase.js');
    loadTimeOffAuditLog.mockResolvedValue([
      { id: 'a1', actorId: 'p1', action: 'request.submit', targetId: 'req1', after: { person_id: 'p1' }, createdAt: '2026-12-01T10:00:00Z' },
      { id: 'a2', actorId: 'admin1', action: 'balance.adjust', targetId: 'p1:vacation:2026', after: { grantedDays: 10 }, createdAt: '2026-12-02T09:00:00Z' },
    ]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const roster = [{ personId: 'p1', name: 'Alice', loc: '0003708' }];
    const profilesById = { admin1: { id: 'admin1', name: 'Admin One' } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster, me: { id: 'admin1', role: 'admin' }, requests: [], profilesById,
    }));
    await clickTab(container, 'Admin Actions');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('Balance adjusted');
    expect(container.textContent).toContain('Admin One');
    expect(container.textContent).not.toContain('Request submitted');

    await clickText(container, 'Export CSV');
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportCSV.mock.calls[0][0].filename).toContain('time-off-admin-actions');
  });

  it('Manager Response Time groups decided requests by approver and flags a slow turnaround', async () => {
    const { loadTimeOffAuditLog } = await import('../lib/supabase.js');
    loadTimeOffAuditLog.mockResolvedValue([
      { id: 'a1', targetId: 'r1', action: 'request.approve', actorId: 'admin1', createdAt: '2026-12-01T14:00:00Z' },
      { id: 'a2', targetId: 'r2', action: 'request.deny', actorId: 'admin1', after: { comment: 'x' }, createdAt: '2026-12-06T14:00:00Z' },
    ]);
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const requests = [
      { id: 'r1', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-10', daysRequested: 1, status: 'approved', createdAt: '2026-12-01T10:00:00Z', decidedAt: '2026-12-01T14:00:00Z' },
      { id: 'r2', personId: 'p2', loc: '0003708', bucket: 'pto', startDate: '2026-12-15', endDate: '2026-12-15', daysRequested: 1, status: 'denied', createdAt: '2026-12-02T10:00:00Z', decidedAt: '2026-12-06T14:00:00Z' },
    ];
    const roster = [{ personId: 'p1', name: 'Alice' }, { personId: 'p2', name: 'Bob' }];
    const profilesById = { admin1: { id: 'admin1', name: 'Admin One' } };
    const { container } = await mount(h(AdminReportsTab, {
      balances: [], policies: {}, roster, me: { id: 'admin1', role: 'admin' }, requests, profilesById,
    }));
    await clickTab(container, 'Manager Response Time');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain('Admin One');
    expect(container.textContent).toContain('Requests decided');

    await clickText(container, 'Export CSV');
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    expect(exportReportCSV.mock.calls[0][0].filename).toContain('time-off-manager-response-time');
  });
});
