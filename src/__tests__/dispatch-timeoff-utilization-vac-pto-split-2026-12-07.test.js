// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Reports > Utilization (owner ask, live, 2026-12-07): "make sure it distinguishes
// vacation from pto. make it clean appearance. use a table if it helps." Before this, every
// number in the report (KPI tiles, By-store, All employees) blended vacation+pto into one
// figure. Additive engine change: timeOffUtilizationReport() now ALSO returns per-bucket totals
// (vacationGrantedDays/ptoGrantedDays etc.) and per-person/per-store bucket breakdowns, without
// changing the meaning of any existing combined field (covered by the pre-existing describe
// block's own tests, re-run unchanged in this PR). This file covers the new split itself.
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { timeOffUtilizationReport, timeOffReportCsvRows } from '../engine/time-off.js';
import { AdminReportsTab } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const YEAR = timeOffCurrentYear();

describe('timeOffUtilizationReport -- vacation/PTO split (pure)', () => {
  const balances = [
    { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    { personId: 'p1', loc: '3708', bucket: 'pto', year: YEAR, grantedDays: 4, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
    { personId: 'p2', loc: '6178', bucket: 'vacation', year: YEAR, grantedDays: 6, carriedInDays: 0, adjustedDays: 0, usedDays: 6 },
  ];

  it('splits totals into vacationGrantedDays/ptoGrantedDays etc., without changing the combined totals', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    // Combined totals unchanged (same math this report always did).
    expect(r.totalGrantedDays).toBeCloseTo(10 + 4 + 6, 5);
    expect(r.totalUsedDays).toBeCloseTo(2 + 1 + 6, 5);
    // New, additive bucket split.
    expect(r.vacationGrantedDays).toBeCloseTo(16, 5); // p1's 10 + p2's 6
    expect(r.vacationUsedDays).toBeCloseTo(8, 5);
    expect(r.vacationUtilizationPct).toBeCloseTo(8 / 16, 5);
    expect(r.ptoGrantedDays).toBeCloseTo(4, 5);
    expect(r.ptoUsedDays).toBeCloseTo(1, 5);
    expect(r.ptoUtilizationPct).toBeCloseTo(1 / 4, 5);
  });

  it('a bucket with zero granted days reports utilizationPct as null, not NaN/Infinity', () => {
    const r = timeOffUtilizationReport({ balances: [balances[0]], policies: null, year: YEAR }); // vacation only
    expect(r.ptoGrantedDays).toBe(0);
    expect(r.ptoUtilizationPct).toBeNull();
  });

  it('byPerson rows carry their own vacation/pto breakdown alongside the existing combined fields', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    const p1 = r.byPerson.find(p => p.personId === 'p1');
    expect(p1.granted).toBeCloseTo(14, 5); // unchanged combined field
    expect(p1.vacationGranted).toBeCloseTo(10, 5);
    expect(p1.vacationUsed).toBeCloseTo(2, 5);
    expect(p1.vacationAvailable).toBeCloseTo(8, 5);
    expect(p1.ptoGranted).toBeCloseTo(4, 5);
    expect(p1.ptoUsed).toBeCloseTo(1, 5);
    expect(p1.ptoAvailable).toBeCloseTo(3, 5);
  });

  it('byStore rows also carry the bucket breakdown', () => {
    const r = timeOffUtilizationReport({ balances, policies: null, year: YEAR });
    const store3708 = r.byStore.find(g => g.loc === '3708');
    expect(store3708.vacationGranted).toBeCloseTo(10, 5);
    expect(store3708.ptoGranted).toBeCloseTo(4, 5);
  });
});

describe('timeOffReportCsvRows -- vacation/PTO split in the All-employees export', () => {
  it('writes one row per bucket per person, labeled, within the existing 5-column shape', () => {
    const report = timeOffUtilizationReport({
      balances: [
        { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
        { personId: 'p1', loc: '3708', bucket: 'pto', year: YEAR, grantedDays: 4, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
      ],
      policies: null, year: YEAR,
    });
    const { rows } = timeOffReportCsvRows(report, { nameOf: id => `Name-${id}`, storeLabelOf: loc => `Store-${loc}`, includeAllEmployees: true });
    // p1 also appears in the earlier "at risk of forfeiture" sub-section (same name, different
    // columns) -- find the specific row this All-employees section wrote, not just any row
    // carrying p1's name.
    const vacRowIdx = rows.findIndex(r => r[0] === 'Name-p1' && r[2] === 'Vacation: 10');
    expect(vacRowIdx).toBeGreaterThanOrEqual(0);
    expect(rows[vacRowIdx][2]).toBe('Vacation: 10');
    expect(rows[vacRowIdx][3]).toBe('2 used / 8 avail');
    // The very next row is the same person's PTO line -- blank name/store so it reads as a pair.
    const ptoRow = rows[vacRowIdx + 1];
    expect(ptoRow[0]).toBe('');
    expect(ptoRow[1]).toBe('');
    expect(ptoRow[2]).toBe('PTO: 4');
    expect(ptoRow[3]).toBe('1 used / 3 avail');
  });
});

describe('Reports > Utilization tab -- vacation/PTO rendered distinctly', () => {
  const balances = [
    { personId: 'p1', loc: '3708', bucket: 'vacation', year: YEAR, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 },
    { personId: 'p1', loc: '3708', bucket: 'pto', year: YEAR, grantedDays: 4, carriedInDays: 0, adjustedDays: 0, usedDays: 1 },
  ];
  const roster = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }];

  it('shows a Vacation vs. PTO breakdown table with both buckets and their own numbers', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster }));
    expect(container.textContent).toContain('Vacation, PTO and Holiday');
    expect(container.textContent).toContain('Vacation');
    expect(container.textContent).toContain('PTO');
  });

  it('"Per-person balance detail" table has granted/carried-in/used/adjusted/available columns, both buckets, for each person', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster }));
    const viewPeopleBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('View people') && b.closest('div').parentElement.textContent.includes('Per-person balance detail'));
    await act(async () => { viewPeopleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Granted');
    expect(container.textContent).toContain('Carried-in');
    expect(container.textContent).toContain('Used');
    expect(container.textContent).toContain('Adjusted');
    expect(container.textContent).toContain('Available');
    expect(container.textContent).toContain('Vacation');
    expect(container.textContent).toContain('PTO');
    expect(container.textContent).toContain('Alex Rivera');
  });
});
