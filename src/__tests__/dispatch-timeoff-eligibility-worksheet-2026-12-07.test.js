// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Reports > Eligibility (owner ask, live, 2026-12-07): "who, by data we have, is
// eligible for time off benefits and what they are, by location and patch... a useable
// worksheet to manage with overrides... bulk update (where did that go by the way)." This tab
// (AdminEligibilityTab, src/views/time-off.js) is the per-title benefit-guide computation
// (autoGrantForRosterRow/GRANT_TABLE_BY_JOB_CODE, already proven by time-off-grants.test.js)
// surfaced as its own worksheet over EVERY roster row, with override + bulk-apply + print.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const saveTimeOffBalance = vi.fn().mockResolvedValue({ error: null });
const applyAutoGrant = vi.fn().mockResolvedValue({ error: null, applied: true });
const printReportHTML = vi.fn();

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: null,
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffBalance: (...a) => saveTimeOffBalance(...a),
  applyAutoGrant: (...a) => applyAutoGrant(...a),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
}));
vi.mock('../utils/report-export.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, printReportHTML: (...a) => printReportHTML(...a) };
});

import { AdminReportsTab, setTimeOffEnabledStates } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const year = timeOffCurrentYear();
const policies = { carryoverRule: 'use_it_or_lose_it' };

// Alex: Certified Shift Manager (00647), hired 3 years ago -- clearly eligible, 1 week vacation.
// Bailey: General Manager (00641) at a different store, hired this calendar year -- not yet eligible.
// Casey: Backup Maintenance (00670) -- NOT in the benefit guide at all, no fallback set.
// Dana: already has a manual balance on file -- shows "Granted", not a re-computed auto number.
const hireDates = [
  { personKey: 'lz-alex', hireDate: `${year - 3}-01-01` },
  { personKey: 'lz-bailey', hireDate: `${year}-03-01` },
];
const roster = [
  { key: 'p-alex', personId: 'p-alex', personKey: 'lz-alex', lifelenzPersonKey: 'lz-alex', name: 'Alex Rivera', role: 'sm_am_dm', loc: '3708', jobTitleCode: '00647' },
  { key: 'p-bailey', personId: 'p-bailey', personKey: 'lz-bailey', lifelenzPersonKey: 'lz-bailey', name: 'Bailey Shaw', role: 'gm', loc: '6178', jobTitleCode: '00641' },
  { key: 'p-casey', personId: 'p-casey', personKey: 'lz-casey', lifelenzPersonKey: 'lz-casey', name: 'Casey Lee', role: 'manager', loc: '3708', jobTitleCode: '00670' },
  { key: 'p-dana', personId: 'p-dana', personKey: 'lz-dana', lifelenzPersonKey: 'lz-dana', name: 'Dana Kim', role: 'gm', loc: '6178', jobTitleCode: '00641' },
];
const balances = [
  { personId: 'p-dana', loc: '6178', bucket: 'vacation', year, grantedDays: 15, carriedInDays: 0, adjustedDays: 0, usedDays: 0, grantSource: 'manual' },
  { personId: 'p-dana', loc: '6178', bucket: 'pto', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0, grantSource: 'manual' },
];

async function pickYear(container, y) {
  const pill = [...container.querySelectorAll('[data-elig-year] button')].find(b => b.textContent.trim() === String(y));
  await act(async () => { pill.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

// The worksheet opens on next year during December (2026-12-19); these tests pin the current
// year explicitly so they read the same whatever month they run in.
async function openEligibility(container, y = year) {
  const tab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eligibility');
  await act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await pickYear(container, y);
}

describe('Reports > Eligibility worksheet', () => {
  it('shows up as its own Reports sub-tab, alongside Snapshot/Utilization/Detail', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.trim() === 'Eligibility')).toBe(true);
  });

  it('computes eligibility from job title + hire date, per real roster row', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    expect(container.textContent).toContain('Eligibility Worksheet');
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).toContain('Eligible');
    expect(container.textContent).toContain('Bailey Shaw');
    // Hired this calendar year: the benefit guide's calendar-year rule starts it next year.
    expect(container.textContent).toContain(`Starts ${year + 1}`);
  });

  it('flags a job code the benefit guide does not cover as "Not in benefit guide", never a guessed number', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    expect(container.textContent).toContain('Casey Lee');
    expect(container.textContent).toContain('Not in benefit guide');
    // The open-gap banner names this explicitly, rather than silently rendering a number.
    expect(container.textContent).toMatch(/not in the per-title benefit guide/i);
  });

  it('a person with an existing manual balance shows "Granted" and their real number, not a recomputed auto suggestion', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    const danaRow = [...container.querySelectorAll('div')].find(d => d.textContent.includes('Dana Kim') && d.textContent.includes('Granted'));
    expect(danaRow).toBeTruthy();
    expect(container.textContent).toContain('15 days');
  });

  it('"Override" opens an editable form and Save writes via saveTimeOffBalance for both buckets', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    const overrideBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Override' && b.closest('div').textContent.includes('Alex Rivera'));
    await act(async () => { overrideBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save');
    await act(async () => { saveBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffBalance).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-alex', bucket: 'vacation' }));
    expect(saveTimeOffBalance).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-alex', bucket: 'pto' }));
  });

  it('"Apply Auto Grants" calls applyAutoGrant for eligible people, skips not-yet-eligible/unmapped/already-granted', async () => {
    applyAutoGrant.mockClear();
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    const applyBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants'));
    await act(async () => { applyBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Alex (eligible, real match) gets both buckets applied; Bailey (not yet eligible), Casey
    // (unmapped job code, no fallback) and Dana (already has a manual balance) are all skipped.
    expect(applyAutoGrant).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-alex', bucket: 'vacation' }));
    expect(applyAutoGrant).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-alex', bucket: 'pto' }));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-bailey' }));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-casey' }));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-dana' }));
  });

  it('narrows with the shared scope card (Custom multi-select), same as every other Reports sub-tab', async () => {
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    expect(container.textContent).toContain('Bailey Shaw'); // all 4, org-wide default

    const customTab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Custom');
    await act(async () => { customTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store row instead.
    const row3708 = [...container.querySelectorAll('[role="checkbox"][data-kind="store"]')]
      .find(r => r.textContent.includes('3708'));
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // Store 3708 only: Alex and Casey, not Bailey/Dana (store 6178).
    expect(container.textContent).toContain('Alex Rivera');
    expect(container.textContent).not.toContain('Bailey Shaw');
  });

  it('Print builds a headers/rows report via printReportHTML', async () => {
    printReportHTML.mockClear();
    const { container } = await mount(React.createElement(AdminReportsTab, { balances, policies, roster, hireDates, onChanged: vi.fn() }));
    await openEligibility(container);
    const printBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Print'));
    await act(async () => { printBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(printReportHTML).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Time Off Eligibility Worksheet',
      headers: expect.arrayContaining(['Name', 'Job Title', 'Status']),
    }));
  });
});
