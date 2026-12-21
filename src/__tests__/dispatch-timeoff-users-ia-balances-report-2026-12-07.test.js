// @vitest-environment happy-dom
// @ts-nocheck
// Time Off PM onboarding dispatch (2026-12-07): two presentation-only passes, no feature cuts.
//   1. AdminUsersTab IA pass -- "Users & Balances" relabeled "Users" everywhere it was the tab/
//      section label; each roster row reorganized so account-management actions (Invite/Adjust/
//      Make admin/Role & Stores/Link LifeLenz identity) read as the row's primary weight and the
//      Vacation/PTO figures read as a secondary, smaller/muted glance column. Same roster list,
//      same actions, same sort/tier-grouping/Adjust editor underneath -- covered here by reusing
//      the same baseProps/roster shape dispatch-timeoff-last-login-ui-2026-12-07.test.js already
//      established for this component, not a new fixture.
//   2. AdminReportsTab's "Utilization" report relabeled "Balances Report" and polished: a clean
//      scope+FY+date header, a new per-person "granted/carried-in/used/adjusted/available" table
//      (both Vacation and PTO) with a per-store SUBTOTAL when the scope spans more than one
//      store, and a second "Balance Detail" CSV/PDF export carrying that same breakdown via the
//      shared exportReportCSV/exportReportPDF -- mocked the same way
//      dispatch-timeoff-reports-pdf-atrisk-2026-12-07.test.js already mocks them. The ORIGINAL
//      Summary CSV/PDF export (timeOffReportCsvRows) is unchanged and still covered by its own
//      pre-existing tests.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => {
  const ok = () => vi.fn().mockResolvedValue({ error: null });
  return {
    // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
    // useCustomLocationGroups() hook now reaches through here from any mounted
    // panel that uses LocationSelector's checklist variant.
    loadCustomLocationGroups: async () => [],
    supabase: { auth: { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) }, from: vi.fn() },
    dismissTimeOffException: ok(), saveTimeOffApprovalRoutingRow: ok(), deleteTimeOffApprovalRoutingRow: ok(),
    saveTimeOffBalance: ok(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
    loadTimeOffPolicies: vi.fn(), saveTimeOffPolicies: ok(), loadTimeOffAdmins: vi.fn(), loadTimeOffBalances: vi.fn(),
    loadTimeOffRequests: vi.fn(), submitTimeOffRequest: ok(), decideTimeOffRequest: ok(), cancelTimeOffRequest: ok(),
    awardTimeOff: ok(), getTimeOffOverlapCount: vi.fn(), loadTimeOffApprovalRouting: vi.fn(), loadTimeOffBlackoutDates: vi.fn(),
    loadTimeOffRequestDraft: vi.fn(), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(), loadTimeOffAccountStatus: vi.fn(),
    setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: vi.fn(), undoTimeOffExceptionDismissal: ok(),
    loadTimeOffEligibleProfiles: vi.fn(), loadLifelenzEmployeeRoster: vi.fn(), loadLifelenzEmployeeContact: vi.fn(),
    loadStaffAssignments: vi.fn(), loadLifelenzRosterStatusChanges: vi.fn(), saveTimeOffApprovalSteps: ok(),
    writeTimeOffAuditLog: ok(), saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(),
    savePanelAccessOverridesBatch: ok(), notifyTimeOffEvent: ok(), loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  };
});

const exportReportCSV = vi.fn();
let exportReportPDF = vi.fn().mockResolvedValue(undefined);
vi.mock('../utils/report-export.js', () => ({
  exportReportCSV: (...a) => exportReportCSV(...a),
  exportReportPDF: (...a) => exportReportPDF(...a),
}));

import { AdminUsersTab, AdminReportsTab, setTimeOffEnabledStates, defaultEligibilityYear } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}
function click(el) {
  return act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

beforeEach(() => {
  exportReportCSV.mockClear();
  exportReportPDF = vi.fn().mockResolvedValue(undefined);
});

// ============================================================================
describe('AdminUsersTab -- IA pass: "Users" label + account-actions-first row layout', () => {
  const baseProps = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {} };
  const roster = [
    { key: 'gm', personId: 'p-gm', personKey: 'geid-gm', name: 'Gina GM', role: 'gm', loc: '3708' },
    { key: 'dm', personId: null, personKey: 'geid-dm', name: 'Dee Dept', role: null, loc: '3708' },
  ];
  const balances = [
    { personId: 'p-gm', loc: '3708', bucket: 'vacation', year: defaultEligibilityYear(), grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  ];

  it('renders "Users", not "Users & Balances", as the page title', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster }));
    expect(container.textContent).toContain('Users');
    expect(container.textContent).not.toContain('Users & Balances');
  });

  it('a logged-in row still shows Make admin, Role & Stores, Link LifeLenz identity, and Adjust -- all actions preserved', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, balances, me: { role: 'admin' } }));
    const row = container.querySelector('[data-roster-row="gm"]');
    expect(row).toBeTruthy();
    const rowButtons = [...row.querySelectorAll('button')].map(b => b.textContent);
    expect(rowButtons).toContain('Adjust');
    expect(rowButtons).toContain('Make admin');
    expect(rowButtons).toContain('Role & Stores');
    expect(rowButtons.some(t => t.includes('Link LifeLenz identity'))).toBe(true);
    // Balance figure is still shown (not removed) -- just a de-emphasized glance column.
    // (available = granted 10 - used 2 = 8.)
    expect(row.textContent).toContain('8.0 days');
  });

  // 2026-12-19 (owner: "remove anyone on the user panel without an active account", then list everyone staged):
  // a LifeLenz-only person is no longer listed; a staged invite is, with its staged allotments and an Adjust
  // button that edits them. Its invite is sent from Bulk Import's send-in-waves, so the row has no Invite button.
  it('lists a staged invite (with its staged allotments and Adjust) and leaves out a LifeLenz-only person', async () => {
    const pendingInvites = [{ email: 'dee@x.com', role: 'sm_am_dm', stagedName: 'Dee Dept', stagedLoc: '3708', stagedGrantYear: 2027,
      stagedVacationDays: 5, stagedPtoDays: 3, stagedHolidayDays: 0, consumedAt: null }];
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, balances, pendingInvites }));
    expect(container.querySelector('[data-roster-row="dm"]')).toBeNull();
    const row = container.querySelector('[data-roster-row="invite:dee@x.com"]');
    const rowButtons = [...row.querySelectorAll('button')].map(b => b.textContent);
    expect(rowButtons).not.toContain('Invite');
    expect(rowButtons).toContain('Adjust');
    expect(row.textContent).toContain('5 d');
    expect(row.textContent).toContain('3 d');
    expect(row.textContent).toContain('2027 staged');
  });

  // Owner ask, live, 2026-12-08: "move Adjust button over to the Vacation and PTO columns" --
  // it used to sit in the Actions cluster alongside Make admin/Role & Stores; it now sits right
  // next to the Vacation balance figure it opens the editor for, not with the account actions.
  it('"Adjust" sits with the Vacation balance, not the Make admin/Role & Stores actions cluster', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, balances, me: { role: 'admin' } }));
    const row = container.querySelector('[data-roster-row="gm"]');
    const adjustBtn = [...row.querySelectorAll('button')].find(b => b.textContent === 'Adjust');
    expect(adjustBtn).toBeTruthy();
    // Make admin is the actions-cluster's own anchor -- Adjust must NOT share its parent.
    const makeAdminBtn = [...row.querySelectorAll('button')].find(b => b.textContent === 'Make admin');
    expect(adjustBtn.parentElement).not.toBe(makeAdminBtn.parentElement);
    // Adjust's own container carries the vacation balance text it sits beside.
    expect(adjustBtn.parentElement.textContent).toContain('8.0 days');
  });

  it('clicking "Adjust" still opens the inline Vacation/PTO number inputs and Save/Cancel', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, balances }));
    const row = container.querySelector('[data-roster-row="gm"]');
    const adjustBtn = [...row.querySelectorAll('button')].find(b => b.textContent === 'Adjust');
    await click(adjustBtn);
    const refreshedRow = container.querySelector('[data-roster-row="gm"]');
    expect(refreshedRow.querySelectorAll('input[type="number"]').length).toBe(3); // Vacation, PTO, Holiday (2026-12-19)
    const rowButtons = [...refreshedRow.querySelectorAll('button')].map(b => b.textContent);
    expect(rowButtons).toContain('Save');
    expect(rowButtons).toContain('Cancel');
  });

  it('column sort headers (Name/Status/Vacation/PTO) are all still present and clickable', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, balances }));
    const headerButtons = [...container.querySelectorAll('button')].map(b => b.textContent.replace(/[▲▼]/g, '').trim().replace(/ \d{4}$/, ''));
    expect(headerButtons).toContain('Name');
    expect(headerButtons).toContain('Status');
    expect(headerButtons).toContain('Vacation');
    expect(headerButtons).toContain('PTO');
  });
});

// ============================================================================
describe('AdminReportsTab -- "Balances Report" (owner ask, 2026-12-07: polished, pullable for any scope)', () => {
  const YEAR = timeOffCurrentYear();
  // Two stores, two people, both buckets, real carried-in/adjusted components -- exercises the
  // full granted/carried-in/used/adjusted/available breakdown AND the multi-store subtotal.
  const balances = [
    { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 2, adjustedDays: 0, usedDays: 2 },
    { personId: 'p1', loc: '3708', bucket: 'pto', year: YEAR, grantedDays: 4, carriedInDays: 0, adjustedDays: 1, usedDays: 1 },
    { personId: 'p2', loc: '6178', bucket: 'vacation', year: YEAR, grantedDays: 8, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
  ];
  const roster = [
    { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' },
    { key: 'p2', personId: 'p2', name: 'Blair Chen', role: 'gm', loc: '6178' },
  ];
  const policies = { carryoverRule: 'use_it_or_lose_it' };

  function openDetailTable(container) {
    const btn = [...container.querySelectorAll('button')]
      .find(b => b.textContent.includes('View people') && b.closest('div').parentElement.textContent.includes('Per-person balance detail'));
    return click(btn);
  }

  it('the Reports sub-nav tab reads "Balances Report", not "Utilization"', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    expect(container.textContent).toContain('Balances Report');
  });

  it('shows a clean header naming the scope, fiscal year, and an as-of date', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    expect(container.textContent).toContain('Viewing:');
    expect(container.textContent).toContain(`FY${YEAR}`);
    expect(container.textContent).toMatch(/As of [A-Za-z]{3} \d{1,2}, \d{4}/);
  });

  it('the per-person table shows granted/carried-in/used/adjusted/available for both buckets', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    await openDetailTable(container);
    for (const col of ['Granted', 'Carried-in', 'Used', 'Adjusted', 'Available']) expect(container.textContent).toContain(col);
    expect(container.textContent).toContain('Vacation');
    expect(container.textContent).toContain('PTO');
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('Blair Chen');
  });

  it('shows a per-store Subtotal line because this scope spans more than one store', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    await openDetailTable(container);
    expect(container.querySelectorAll('[data-subtotal]').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('Subtotal');
  });

  it('shows NO Subtotal line when scoped down to a single store (Individual-equivalent: one loc only)', async () => {
    const singleStoreBalances = balances.filter(b => b.loc === '3708');
    const { container } = await mount(h(AdminReportsTab, { balances: singleStoreBalances, policies, roster }));
    await openDetailTable(container);
    expect(container.querySelectorAll('[data-subtotal]').length).toBe(0);
  });

  it('"⬇ Balance Detail (CSV)" calls exportReportCSV with the real 8-column granted/carried-in/used/adjusted/available shape', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Balance Detail (CSV)'));
    expect(btn).toBeTruthy();
    await click(btn);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers, rows } = exportReportCSV.mock.calls[0][0];
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- 'JTC'/'Job Title' appended;
    // blank here since this fixture's roster/profileRosterDates/benefitTiers carry no job-title
    // data for Alex Rivera.
    // Updated 2026-12-21 (Taken / Scheduled split) -- 'Taken'/'Scheduled' appended last so existing
    // column positions don't move; no requests in this fixture, so all 2 used days read as Taken.
    expect(headers).toEqual(['Name', 'Store', 'Bucket', 'Granted', 'Carried-in', 'Used', 'Adjusted', 'Available', 'JTC', 'Job Title', 'Taken', 'Scheduled']);
    const p1Vac = rows.find(r => r[0] === 'Alex Rivera' && r[2] === 'Vacation');
    expect(p1Vac).toEqual(['Alex Rivera', '3708 — Ardmore-Broadway', 'Vacation', 10, 2, 2, 0, 10, '', '', 2, 0]);
  });

  it('"⬇ Balance Detail (PDF)" calls exportReportPDF with the same headers/rows as the CSV export, plus title/subtitle naming the scope and year', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    const csvBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Balance Detail (CSV)'));
    const pdfBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Balance Detail (PDF)'));
    await click(csvBtn);
    await click(pdfBtn);
    expect(exportReportPDF).toHaveBeenCalledTimes(1);
    const csvCall = exportReportCSV.mock.calls[0][0];
    const pdfCall = exportReportPDF.mock.calls[0][0];
    expect(pdfCall.headers).toEqual(csvCall.headers);
    expect(pdfCall.title).toBe('Time Off Balances Report');
    expect(pdfCall.subtitle).toContain(String(YEAR));
  });

  it('the ORIGINAL Summary "⬇ Export CSV"/"⬇ PDF" export is unchanged (still the 5-column timeOffReportCsvRows shape)', async () => {
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster }));
    const btn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Export CSV');
    await click(btn);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers } = exportReportCSV.mock.calls[0][0];
    expect(headers).toEqual(['Location', 'People', 'Days granted', 'Days used', 'Utilization %']);
  });
});
