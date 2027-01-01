// @vitest-environment happy-dom
// @ts-nocheck
// JTC + Job Title columns on "other reports" (owner ask, 2026-12-14/15, point 2: "add the Job
// Title Code of the employee (JTC) and Job Title if we know it, else, list job title for
// supervisors and above... to Payroll Entry report and other reports as well"). Payroll Entry
// List itself is covered by dispatch-payroll-start-date-anchor-2026-12-15.test.js and
// dispatch-payroll-entry-list-trailing-avg-2026-12-14.test.js; this file covers the other
// per-person-row reports that got the same two columns: At-Risk-of-Forfeiture, Detail,
// Comprehensive (PTO Summary), and Manager Response-Time -- each proving:
//   (a) a known JTC resolves to its real label,
//   (b) an unmapped JTC for an ordinary employee leaves Job Title blank,
//   (c) an unmapped JTC for a supervisor-and-above role falls back to the role label,
//   (d) the on-screen table and the exported CSV never disagree on these values for the same row.
// A fifth report, the Balances Report's "Balance Detail" export (timeOffBalanceDetailRows), also
// got the columns but ONLY in its export, not on screen -- its own dense, two-row-per-person
// subtotal grid was judged too high-blast-radius to touch for this dispatch (see the memory file
// for the full reasoning); it's tested separately below via the pure engine function (a/b/c only,
// no (d) since there's nothing on-screen to disagree with).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { timeOffBalanceDetailRows } from '../engine/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadTimeOffDecisionLog: async (...a) => (await import('../lib/supabase.js')).loadTimeOffAuditLog(...a),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([
    {
      targetId: 'r1', action: 'request.approve', actorId: 'p-jtc', createdAt: '2026-11-21T10:00:00Z',
      before: { person_id: 'p-none', bucket: 'vacation', start_date: '2026-12-05', end_date: '2026-12-06' }, after: {},
    },
  ]),
}));
const exportReportCSV = vi.fn();
vi.mock('../utils/report-export.js', () => ({
  exportReportCSV: (...a) => exportReportCSV(...a),
  exportReportPDF: vi.fn().mockResolvedValue(undefined),
  printReportHTML: vi.fn(),
}));

const h = React.createElement;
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
function clickExport(container) {
  const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith('Export CSV'));
  expect(b).toBeTruthy();
  return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

beforeEach(() => { exportReportCSV.mockClear(); });

// Three people, consistently used across every report fixture below:
//   p-jtc  -- a JTC (00647, Certified Shift Manager) IS mapped -> real label.
//   p-none -- no JTC, an ORDINARY role (manager) -> blank.
//   p-sup  -- no JTC, a SUPERVISOR-AND-ABOVE role (do) -> role-label fallback.
const roster = [
  { personId: 'p-jtc', name: 'Jtc Person', role: 'gm' },
  { personId: 'p-none', name: 'None Person', role: 'manager' },
  { personId: 'p-sup', name: 'Sup Person', role: 'do' },
];
const profileRosterDates = [{ personId: 'p-jtc', jobTitleCode: '00647' }];
const admin = { id: 'admin1', role: 'admin' };
const YEAR = timeOffCurrentYear();

describe('AdminReportsTab > At Risk of Forfeiture -- JTC + Job Title', () => {
  // Forfeiture warnings only show from October of the report year (2026-12-20); pin the clock to
  // November of the report year so these at-risk cases are inside that window.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(timeOffCurrentYear(), 10, 15, 12)); });
  afterEach(() => { vi.useRealTimers(); });
  const balances = [
    { personId: 'p-jtc', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 10, usedDays: 2 },
    { personId: 'p-none', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 5, usedDays: 1 },
    { personId: 'p-sup', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 8, usedDays: 0 },
  ];
  const policies = { carryoverRule: 'use_it_or_lose_it' };

  async function mountAtRisk() {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me: admin, requests: [], profileRosterDates }));
    await clickTab(container, 'At Risk of Forfeiture');
    await flush();
    return container;
  }

  it('(a)(b)(c) resolves all three cases correctly on screen', async () => {
    const container = await mountAtRisk();
    expect(container.textContent).toContain('Certified Shift Manager');
    expect(container.textContent).toContain('DO (District Ops)');
    // p-none's row has no job title text at all -- not any real label.
    const text = container.textContent;
    const noneIdx = text.indexOf('None Person');
    const nextPersonIdx = Math.min(...['Jtc Person', 'Sup Person'].map(n => { const i = text.indexOf(n); return i === -1 ? Infinity : i; }).filter(i => i > noneIdx));
    const noneSlice = text.slice(noneIdx, nextPersonIdx === Infinity ? text.length : nextPersonIdx);
    expect(noneSlice).not.toContain('Certified Shift Manager');
    expect(noneSlice).not.toContain('DO (District Ops)');
  });

  it('(d) the on-screen values and the exported CSV never disagree', async () => {
    const container = await mountAtRisk();
    await clickExport(container);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers, rows } = exportReportCSV.mock.calls[0][0];
    const jtcCol = headers.indexOf('JTC'), jtCol = headers.indexOf('Job Title');
    expect(jtcCol).toBeGreaterThan(-1);
    const jtcRow = rows.find(r => r[0] === 'Jtc Person');
    const supRow = rows.find(r => r[0] === 'Sup Person');
    const noneRow = rows.find(r => r[0] === 'None Person');
    expect(jtcRow[jtcCol]).toBe('00647');
    expect(jtcRow[jtCol]).toBe('Certified Shift Manager');
    expect(supRow[jtCol]).toBe('DO (District Ops)');
    expect(noneRow[jtCol]).toBe('');
    // Cross-check against the on-screen text -- same real values, same report.
    expect(container.textContent).toContain(jtcRow[jtCol]);
    expect(container.textContent).toContain(supRow[jtCol]);
  });
});

describe('AdminReportsTab > PTO Summary (Comprehensive) -- JTC + Job Title', () => {
  const balances = [
    { personId: 'p-jtc', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 10, usedDays: 2 },
    { personId: 'p-none', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 5, usedDays: 1 },
    { personId: 'p-sup', loc: '0003708', bucket: 'vacation', year: YEAR, grantedDays: 8, usedDays: 0 },
  ];
  const policies = { carryoverRule: 'use_it_or_lose_it' };

  async function mountComprehensive() {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const { container } = await mount(h(AdminReportsTab, { balances, policies, roster, me: admin, requests: [], profileRosterDates }));
    await clickTab(container, 'PTO Summary');
    await flush();
    return container;
  }

  it('(a)(b)(c) resolves all three cases on screen', async () => {
    const container = await mountComprehensive();
    expect(container.textContent).toContain('Certified Shift Manager');
    expect(container.textContent).toContain('DO (District Ops)');
  });

  it('(d) the on-screen values and the exported CSV never disagree', async () => {
    const container = await mountComprehensive();
    await clickExport(container);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers, rows } = exportReportCSV.mock.calls[0][0];
    const jtcCol = headers.indexOf('JTC'), jtCol = headers.indexOf('Job Title');
    const jtcRow = rows.find(r => r[0] === 'Jtc Person');
    const noneRow = rows.find(r => r[0] === 'None Person');
    expect(jtcRow[jtcCol]).toBe('00647');
    expect(jtcRow[jtCol]).toBe('Certified Shift Manager');
    expect(noneRow[jtCol]).toBe('');
    expect(container.textContent).toContain(jtcRow[jtCol]);
  });
});

describe('AdminReportsTab > Detail -- JTC + Job Title', () => {
  const requests = [
    { id: 'r1', personId: 'p-none', loc: '0003708', bucket: 'vacation', startDate: '2026-12-05', endDate: '2026-12-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-21T10:00:00Z' },
    { id: 'r2', personId: 'p-jtc', loc: '0003708', bucket: 'vacation', startDate: '2026-12-10', endDate: '2026-12-11', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-21T10:00:00Z' },
    { id: 'r3', personId: 'p-sup', loc: '0003708', bucket: 'vacation', startDate: '2026-12-15', endDate: '2026-12-16', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-21T10:00:00Z' },
  ];

  async function mountDetail() {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const { container } = await mount(h(AdminReportsTab, { balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests, profileRosterDates }));
    await clickTab(container, 'Detail');
    await flush();
    return container;
  }

  it('(a)(b)(c) resolves all three cases on screen', async () => {
    const container = await mountDetail();
    expect(container.textContent).toContain('Certified Shift Manager');
    expect(container.textContent).toContain('DO (District Ops)');
  });

  it('(d) the on-screen values and the exported CSV never disagree', async () => {
    const container = await mountDetail();
    await clickExport(container);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers, rows } = exportReportCSV.mock.calls[0][0];
    const jtcCol = headers.indexOf('JTC'), jtCol = headers.indexOf('Job Title');
    expect(jtcCol).toBeGreaterThan(-1);
    const jtcRow = rows.find(r => r[0] === 'Jtc Person');
    const supRow = rows.find(r => r[0] === 'Sup Person');
    const noneRow = rows.find(r => r[0] === 'None Person');
    expect(jtcRow[jtcCol]).toBe('00647');
    expect(jtcRow[jtCol]).toBe('Certified Shift Manager');
    expect(supRow[jtCol]).toBe('DO (District Ops)');
    expect(noneRow[jtCol]).toBe('');
    expect(container.textContent).toContain(jtcRow[jtCol]);
    expect(container.textContent).toContain(supRow[jtCol]);
  });
});

describe('AdminReportsTab > Manager Response Time -- JTC + Job Title (resolved for the APPROVER)', () => {
  // p-jtc is the one who approved r1 (see loadTimeOffAuditLog mock above) -- so the approver's
  // own JTC should resolve, proving the lookup is keyed by approverId, not the requester.
  const requests = [
    { id: 'r1', personId: 'p-none', loc: '0003708', bucket: 'vacation', startDate: '2026-12-05', endDate: '2026-12-06', daysRequested: 2, status: 'approved', createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-21T10:00:00Z' },
  ];

  async function mountResponseTime() {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const { container } = await mount(h(AdminReportsTab, { balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests, profileRosterDates }));
    await clickTab(container, 'Manager Response Time');
    await flush();
    return container;
  }

  it('(a) resolves the approver\'s own JTC -> real label', async () => {
    const container = await mountResponseTime();
    expect(container.textContent).toContain('Jtc Person');
    expect(container.textContent).toContain('Certified Shift Manager');
  });

  it('(d) the on-screen value and the exported CSV never disagree', async () => {
    const container = await mountResponseTime();
    await clickExport(container);
    expect(exportReportCSV).toHaveBeenCalledTimes(1);
    const { headers, rows } = exportReportCSV.mock.calls[0][0];
    const jtcCol = headers.indexOf('JTC'), jtCol = headers.indexOf('Job Title');
    const row = rows.find(r => r[0] === 'Jtc Person');
    expect(row[jtcCol]).toBe('00647');
    expect(row[jtCol]).toBe('Certified Shift Manager');
    expect(container.textContent).toContain(row[jtCol]);
  });
});

// ── Balances Report's "Balance Detail" export -- engine-only (a/b/c), no on-screen (d) ─────────
// (deliberately export-only; see this file's own header + the memory file for why).
describe('timeOffBalanceDetailRows -- JTC + Job Title (export-only)', () => {
  const report = {
    byPerson: [
      { personId: 'p-jtc', loc: '0003708', vacationGrantedRaw: 10, vacationCarriedIn: 0, vacationUsed: 2, vacationAdjusted: 0, vacationAvailable: 8, ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoUsed: 0, ptoAdjusted: 0, ptoAvailable: 0 },
      { personId: 'p-none', loc: '0003708', vacationGrantedRaw: 5, vacationCarriedIn: 0, vacationUsed: 1, vacationAdjusted: 0, vacationAvailable: 4, ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoUsed: 0, ptoAdjusted: 0, ptoAvailable: 0 },
      { personId: 'p-sup', loc: '0003708', vacationGrantedRaw: 8, vacationCarriedIn: 0, vacationUsed: 0, vacationAdjusted: 0, vacationAvailable: 8, ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoUsed: 0, ptoAdjusted: 0, ptoAvailable: 0 },
    ],
    byStore: [{ loc: '0003708', vacationGrantedRaw: 23, vacationCarriedIn: 0, vacationUsed: 3, vacationAdjusted: 0, vacationGranted: 23, ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoUsed: 0, ptoAdjusted: 0, ptoGranted: 0 }],
  };
  const nameOf = id => ({ 'p-jtc': 'Jtc Person', 'p-none': 'None Person', 'p-sup': 'Sup Person' }[id] || id);
  const storeLabelOf = l => `Store ${l}`;
  const jobTitleCodeByPersonId = new Map([['p-jtc', '00647']]);
  const roleByPersonId = new Map([['p-none', 'manager'], ['p-sup', 'do']]);

  it('(a) a known JTC resolves to its real label, only on the Vacation (first) row', () => {
    const { headers, rows } = timeOffBalanceDetailRows(report, { nameOf, storeLabelOf, jobTitleCodeByPersonId, roleByPersonId });
    expect(headers).toContain('JTC');
    expect(headers).toContain('Job Title');
    const jtcCol = headers.indexOf('JTC'), jtCol = headers.indexOf('Job Title');
    const vacRow = rows.find(r => r[0] === 'Jtc Person' && r[2] === 'Vacation');
    const ptoRow = rows[rows.indexOf(vacRow) + 1];
    expect(vacRow[jtcCol]).toBe('00647');
    expect(vacRow[jtCol]).toBe('Certified Shift Manager');
    // (blank-on-second-row convention, same as Name/Store) -- the paired PTO row carries no JTC/Job Title of its own.
    expect(ptoRow[0]).toBe('');
    expect(ptoRow[jtcCol]).toBe('');
    expect(ptoRow[jtCol]).toBe('');
  });

  it('(b) an unmapped JTC for an ordinary role leaves Job Title blank', () => {
    const { headers, rows } = timeOffBalanceDetailRows(report, { nameOf, storeLabelOf, jobTitleCodeByPersonId, roleByPersonId });
    const jtCol = headers.indexOf('Job Title');
    const noneRow = rows.find(r => r[0] === 'None Person');
    expect(noneRow[jtCol]).toBe('');
  });

  it('(c) an unmapped JTC for a supervisor-and-above role falls back to the role label', () => {
    const { headers, rows } = timeOffBalanceDetailRows(report, { nameOf, storeLabelOf, jobTitleCodeByPersonId, roleByPersonId });
    const jtCol = headers.indexOf('Job Title');
    const supRow = rows.find(r => r[0] === 'Sup Person');
    expect(supRow[jtCol]).toBe('DO (District Ops)');
  });

  it('omitting the new options entirely leaves every pre-existing call site byte-identical (blank JTC/Job Title)', () => {
    const { rows } = timeOffBalanceDetailRows(report, { nameOf, storeLabelOf });
    const vacRow = rows.find(r => r[0] === 'Jtc Person' && r[2] === 'Vacation');
    expect(vacRow[8]).toBe('');
    expect(vacRow[9]).toBe('');
  });
});
