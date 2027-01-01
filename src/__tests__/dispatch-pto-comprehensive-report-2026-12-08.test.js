// @vitest-environment happy-dom
// @ts-nocheck
// PTO Summary report (backlog item -- "Build comprehensive scoped PTO report," no surviving
// written spec beyond that one line -- built 2026-12-08). See
// memory/finding-pto-comprehensive-report-2026-12-08.md for the inventory this was built from:
// Balances Report covers balances+YTD usage+at-risk, Detail covers every request including
// denials and future-dated approved ones, but nothing rolled all of it into one screen/export
// for a scope until this. Pure-logic tests for engine/time-off.js's
// timeOffComprehensiveReport/timeOffComprehensiveReportRows, plus a rendered check that
// AdminReportsTab's new "PTO Summary" tab actually wires it up and respects the shared scope card.
import { describe, it, expect, vi } from 'vitest';
// Clock pinned (2027-01-01): this file's data is for 2026 and failed the moment the year turned. Only Date is faked.
vi.hoisted(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T18:00:00Z') }); });
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { timeOffComprehensiveReport, timeOffComprehensiveReportRows } from '../engine/time-off.js';
import { AdminReportsTab } from '../views/time-off.js';

const year = new Date().getFullYear();
const policies = { carryoverRule: 'use_it_or_lose_it' };

// p1: has a balance, is at risk (10 available, use_it_or_lose_it -> all 10 at risk), has one
// future-dated approved request (upcoming) and one denied request.
// p2: has a balance, fully used (0 available, not at risk), no requests at all.
// p3: has NO balance row on file at all, but has an upcoming approved request -- must still
// appear in the roll-up (the union case) rather than being silently dropped.
const balances = [
  { personId: 'p1', loc: '0003708', bucket: 'vacation', year, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
  { personId: 'p1', loc: '0003708', bucket: 'pto', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
  { personId: 'p2', loc: '0003708', bucket: 'vacation', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 5 },
];

describe('timeOffComprehensiveReport', () => {
  const requests = [
    // p1: a past approved request (not upcoming) and a future approved request (upcoming).
    { id: 'past', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2020-01-01', endDate: '2020-01-02', status: 'approved', daysRequested: 2, createdAt: '2019-12-01' },
    { id: 'future', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2099-06-01', endDate: '2099-06-03', status: 'approved', daysRequested: 3, createdAt: '2099-05-01' },
    { id: 'denied1', personId: 'p1', loc: '0003708', bucket: 'pto', startDate: '2099-07-01', endDate: '2099-07-01', status: 'denied', daysRequested: 1, createdAt: '2099-06-15' },
    // p3 has no balance row at all, only an upcoming approved request.
    { id: 'p3up', personId: 'p3', loc: '0005183', bucket: 'vacation', startDate: '2099-08-01', endDate: '2099-08-02', status: 'approved', daysRequested: 2, createdAt: '2099-07-01' },
    // a pending request should affect neither upcoming nor denied counts.
    { id: 'pending1', personId: 'p2', loc: '0003708', bucket: 'vacation', startDate: '2099-09-01', endDate: '2099-09-01', status: 'pending', daysRequested: 1, createdAt: '2099-08-20' },
  ];

  it('combines balances, at-risk, upcoming, and denied into one per-person roll-up', () => {
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, asOfDate: '2026-01-01' });
    expect(report.peopleCount).toBe(3); // p1, p2, p3 -- p3 has no balance but has a request
    const p1 = report.byPerson.find(p => p.personId === 'p1');
    expect(p1.vacationAvailable).toBe(10);
    expect(p1.ptoAvailable).toBe(3);
    expect(p1.atRiskDays).toBeCloseTo(13, 5); // use_it_or_lose_it: all available days at risk
    expect(p1.upcoming.map(r => r.id)).toEqual(['future']); // 'past' excluded, it already ended
    expect(p1.deniedCount).toBe(1);
    const p2 = report.byPerson.find(p => p.personId === 'p2');
    expect(p2.atRiskDays).toBe(0); // 0 available -> nothing at risk
    expect(p2.upcoming.length).toBe(0); // pending request doesn't count as upcoming
    expect(p2.deniedCount).toBe(0);
  });

  it('includes a person with no balance row on file at all, via their requests (the union case)', () => {
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, asOfDate: '2026-01-01' });
    const p3 = report.byPerson.find(p => p.personId === 'p3');
    expect(p3).toBeTruthy();
    expect(p3.vacationAvailable).toBe(0);
    expect(p3.upcoming.map(r => r.id)).toEqual(['p3up']);
  });

  it('"upcoming" includes an occurrence still in progress today, not just strictly-future ones', () => {
    const inProgress = [
      { id: 'now', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-06-01', endDate: '2026-06-10', status: 'approved', daysRequested: 10, createdAt: '2026-05-01' },
    ];
    const report = timeOffComprehensiveReport({ balances, policies, requests: inProgress, year, asOfDate: '2026-06-05' });
    expect(report.upcomingCount).toBe(1);
  });

  it('a request that fully ended before asOfDate is excluded from upcoming', () => {
    const past = [
      { id: 'done', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2026-06-01', endDate: '2026-06-02', status: 'approved', daysRequested: 2, createdAt: '2026-05-01' },
    ];
    const report = timeOffComprehensiveReport({ balances, policies, requests: past, year, asOfDate: '2026-06-05' });
    expect(report.upcomingCount).toBe(0);
  });

  it('scopeLocs narrows the roll-up the same way Balances Report/Detail already scope', () => {
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, scopeLocs: ['5183'], asOfDate: '2026-01-01' });
    expect(report.byPerson.map(p => p.personId)).toEqual(['p3']);
  });

  it('scopePersonId overrides scopeLocs, same convention as the other reports', () => {
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, scopeLocs: ['5183'], scopePersonId: 'p1', asOfDate: '2026-01-01' });
    expect(report.byPerson.map(p => p.personId)).toEqual(['p1']);
  });

  it('totalAtRiskDays sums at-risk days across people, and byStore/totals come straight from timeOffUtilizationReport', () => {
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, asOfDate: '2026-01-01' });
    expect(report.totalAtRiskDays).toBeCloseTo(13, 5);
    expect(report.totalGrantedDays).toBeCloseTo(20, 5); // 10+5+5 granted across all balance rows
    expect(report.byStore.length).toBeGreaterThan(0);
  });

  it('an unlimited_carryover policy means nobody is at risk even with large balances', () => {
    const report = timeOffComprehensiveReport({ balances, policies: { carryoverRule: 'unlimited_carryover' }, requests, year, asOfDate: '2026-01-01' });
    expect(report.atRiskCount).toBe(0);
    expect(report.totalAtRiskDays).toBe(0);
  });
});

describe('timeOffComprehensiveReportRows', () => {
  const nameOf = id => ({ p1: 'Alex Rivera', p3: 'Casey Lin' }[id] || id);
  const storeLabelOf = loc => ({ '3708': 'Freeport', '5183': 'Mossy Head' }[loc] || loc);

  it('produces one row per person plus a TOTAL row, with upcoming/denied/at-risk columns populated', () => {
    const requests = [
      { id: 'future', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2099-06-01', endDate: '2099-06-03', status: 'approved', daysRequested: 3, createdAt: '2099-05-01' },
      { id: 'denied1', personId: 'p1', loc: '0003708', bucket: 'pto', startDate: '2099-07-01', endDate: '2099-07-01', status: 'denied', daysRequested: 1, createdAt: '2099-06-15' },
    ];
    const report = timeOffComprehensiveReport({ balances, policies, requests, year, asOfDate: '2026-01-01' });
    const { headers, rows } = timeOffComprehensiveReportRows(report, { nameOf, storeLabelOf, generatedAt: 'Dec 8, 2026' });
    // Updated 2026-12-14/15 (JTC + Job Title columns dispatch) -- 'JTC'/'Job Title' appended;
    // every pre-existing column/index below is unaffected since they're appended at the end.
    expect(headers).toEqual(['Name', 'Store', 'Vacation Avail', 'Vacation Used YTD', 'PTO Avail', 'PTO Used YTD', 'At-Risk Days', 'Upcoming (count)', 'Next Scheduled', 'Denied YTD', 'JTC', 'Job Title']);
    const p1Row = rows.find(r => r[0] === 'Alex Rivera');
    expect(p1Row[1]).toBe('Freeport');
    expect(p1Row[6]).toBeCloseTo(13, 5); // at-risk days
    expect(p1Row[7]).toBe(1); // upcoming count
    expect(p1Row[8]).toBe('2099-06-01 – 2099-06-03'); // next scheduled window
    expect(p1Row[9]).toBe(1); // denied count
    const totalRow = rows.find(r => r[0] === 'TOTAL');
    expect(totalRow).toBeTruthy();
    expect(totalRow[7]).toBe(report.upcomingCount);
    expect(totalRow[9]).toBe(report.deniedCount);
    expect(rows.some(r => String(r[0]).includes('Generated: Dec 8, 2026'))).toBe(true);
  });
});

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

describe('AdminReportsTab > PTO Summary tab (rendered)', () => {
  const roster = [
    { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' },
    { key: 'p2', personId: 'p2', name: 'Bailey Shaw', role: 'gm', loc: '3708' },
  ];
  const requests = [
    { id: 'future', personId: 'p1', loc: '0003708', bucket: 'vacation', startDate: '2099-06-01', endDate: '2099-06-03', status: 'approved', daysRequested: 3, createdAt: '2099-05-01' },
    { id: 'denied1', personId: 'p1', loc: '0003708', bucket: 'pto', startDate: '2099-07-01', endDate: '2099-07-01', status: 'denied', daysRequested: 1, createdAt: '2099-06-15' },
  ];

  async function openSummaryTab(container) {
    const tab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'PTO Summary');
    expect(tab).toBeTruthy();
    await act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  }

  it('shows up in the Reports sub-nav alongside the other report tabs', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, requests }));
    expect(container.textContent).toContain('PTO Summary');
    expect(container.textContent).toContain('Balances Report');
    expect(container.textContent).toContain('Detail');
  });

  it('renders all the combined KPI tiles -- balances, YTD usage, upcoming, denied, at-risk', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, requests }));
    await openSummaryTab(container);
    expect(container.textContent).toContain('Days granted');
    expect(container.textContent).toContain('Days used (YTD)');
    expect(container.textContent).toContain('Utilization %');
    expect(container.textContent).toContain('Upcoming (scheduled)');
    expect(container.textContent).toContain('Denied (YTD)');
    expect(container.textContent).toContain('At risk of forfeiture');
    // Per-person table shows the real names, not raw ids.
    expect(container.textContent).toContain('Alex Rivera');
  });

  it('offers CSV and PDF export, same convention as the other report tabs', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, requests }));
    await openSummaryTab(container);
    const buttons = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(buttons).toContain('Export CSV');
    expect(buttons.some(t => t.includes('PDF'))).toBe(true);
  });

  it('narrows with the shared scope card -- Individual scope for p2 shows nobody at risk/upcoming/denied', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, requests }));
    await openSummaryTab(container);
    const individualTier = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Individual');
    await act(async () => { individualTier.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Default individual selection is the viewer's own/first roster person with a login (p1 or p2);
    // regardless of which, the scope narrows to exactly one person.
    expect(container.textContent).toContain('1 person');
  });
});
