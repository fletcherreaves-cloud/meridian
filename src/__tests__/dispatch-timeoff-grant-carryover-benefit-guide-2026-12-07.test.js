// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Grant & Carryover screen redesign (owner report, live, 2026-12-07: "need the grant and
// carryover screen to be more intuitive as well please. Ideally we will front load time off
// awards based on job title and referenced against benefit guide allotment. it is not a one size
// fits all"). Measured before building: the per-job-title grant engine (engine/time-off-grants.js's
// GRANT_TABLE_BY_JOB_CODE) already existed and was already wired into Users & Balances' "Apply
// Auto Grants" -- this is NOT new. What was actually missing/wrong: (1) the Grant & Carryover
// Settings screen never showed that real per-title table at all, and (2) its flat org-wide
// "Annual grant" vacation/PTO numbers were read by NOTHING else in the app -- an admin editing
// them was changing a number with zero effect. Covers: grantTableSummary()'s grouping, the new
// "Per-title benefit guide" card rendering it, the relabeled "Org-wide default" card, and the
// fallback actually being read by applyAutoGrantsTo (AdminUsersTab) for an unmapped job code.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { grantTableSummary, GRANT_TABLE_BY_JOB_CODE, autoGrantForRosterRow } from '../engine/time-off-grants.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

describe('grantTableSummary (pure)', () => {
  const rows = grantTableSummary();

  it('groups job codes sharing the same label+schedule+PTO into one row each', () => {
    // 10001/10002 are both "Hourly Assistant/Dept Manager" with the same schedule -- one row.
    const hourly = rows.find(r => r.label === 'Hourly Assistant/Dept Manager');
    expect(hourly).toBeTruthy();
    expect(hourly.jobTitleCodes.sort()).toEqual(['10001', '10002']);
  });

  it('every real job code in GRANT_TABLE_BY_JOB_CODE appears in exactly one summary row', () => {
    const allCodes = Object.keys(GRANT_TABLE_BY_JOB_CODE);
    const summarizedCodes = rows.flatMap(r => r.jobTitleCodes);
    expect(summarizedCodes.sort()).toEqual(allCodes.sort());
    // No duplicate: every code appears in exactly one row.
    const counts = {};
    for (const c of summarizedCodes) counts[c] = (counts[c] || 0) + 1;
    for (const c of allCodes) expect(counts[c]).toBe(1);
  });

  it('builds a human-readable multi-tier schedule string in ascending-year order', () => {
    const salariedAM = rows.find(r => r.label === 'Salaried Assistant Manager (FT/Open Availability)');
    expect(salariedAM.scheduleText).toBe('1 wk after 1 yr, then 2 wks after 5 yrs');
  });

  it('a single-tier schedule has no "then"', () => {
    const gm = rows.find(r => r.label === 'GM / Area Supervisor (Dept 30)');
    expect(gm.scheduleText).toBe('2 wks after 1 yr');
  });

  it('rows are sorted by label', () => {
    const labels = rows.map(r => r.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });
});

describe('AdminGrantCarryoverTab -- redesigned screen', () => {
  async function mountTab(policies) {
    vi.resetModules();
    const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });
    vi.doMock('../lib/supabase.js', () => ({ saveTimeOffPolicies }));
    const { AdminGrantCarryoverTab } = await import('../views/time-off.js');
    return mount(React.createElement(AdminGrantCarryoverTab, { policies, onChanged: () => {} }));
  }

  it('shows the real per-title benefit guide table, not just the flat org-wide number', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5 });
    expect(container.textContent).toContain('Per-title benefit guide');
    expect(container.textContent).toContain('GM / Area Supervisor (Dept 30)');
    expect(container.textContent).toContain('Certified Shift Manager');
    expect(container.textContent).toContain('2 wks after 1 yr');
    expect(container.textContent).toContain('JTC 00045');
  });

  it('relabels the flat vacation/PTO fields as the unmapped-title fallback, not the main policy', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5 });
    expect(container.textContent).toContain('Org-wide default (unmapped job titles only)');
    expect(container.textContent).toContain("isn't in the benefit guide table above");
  });

  it('still renders Carryover rule, New-hire proration, and Display units unchanged', async () => {
    const { container } = await mountTab({ vacationDaysPerYear: 10, ptoDaysPerYear: 5, carryoverRule: 'use_it_or_lose_it' });
    expect(container.textContent).toContain('Carryover rule');
    expect(container.textContent).toContain('New-hire proration');
    expect(container.textContent).toContain('Display units');
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Save defaults'))).toBe(true);
  });
});

describe('Fallback actually wired into the exact call applyAutoGrantsTo (AdminUsersTab) makes', () => {
  it('an unmapped job code with no fallback configured stays ineligible (unchanged behavior)', () => {
    const out = autoGrantForRosterRow({ jobTitleCode: '00999', personKey: 'p1' }, {
      hireDateByKey: { p1: '2020-01-01' }, asOfYear: 2026,
      fallback: { vacationDaysPerYear: undefined, ptoDaysPerYear: undefined },
    });
    expect(out.eligible).toBe(false);
  });

  it('an unmapped job code WITH the Grant & Carryover screen\'s own fallback numbers is now eligible -- those numbers finally do something', () => {
    const row = { jobTitleCode: '00999', personKey: 'p1' };
    const policies = { vacationDaysPerYear: 10, ptoDaysPerYear: 2 };
    const out = autoGrantForRosterRow(row, {
      hireDateByKey: { p1: '2020-01-01' }, asOfYear: 2026,
      fallback: { vacationDaysPerYear: policies.vacationDaysPerYear, ptoDaysPerYear: policies.ptoDaysPerYear },
    });
    expect(out.eligible).toBe(true);
    expect(out.usedFallback).toBe(true);
    expect(out.vacationDays).toBe(10);
    expect(out.ptoDaysPerYear).toBe(2);
  });
});
