// @vitest-environment happy-dom
// @ts-nocheck
// Eligibility Worksheet, owner ask 2026-12-19: show holidays, filter out job titles (such as
// maintenance), and make "not eligible" read as the benefit guide's calendar-year rule. Also
// lets the worksheet show next year's grants (the ones being staged in December).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const saveTimeOffBalance = vi.fn().mockResolvedValue({ error: null });
const applyAutoGrant = vi.fn().mockResolvedValue({ error: null, applied: true });
const printReportHTML = vi.fn();

vi.mock('../lib/supabase.js', () => ({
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

import { AdminReportsTab, defaultEligibilityYear } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js'; // Time Off's first year is 2027 (2026 not used)

const year = timeOffCurrentYear();
const policies = { carryoverRule: 'use_it_or_lose_it' };
const hireDates = [
  { personKey: 'lz-gm', hireDate: `${year}-03-01` },       // GM, started this year
  { personKey: 'lz-maint', hireDate: `${year - 4}-01-01` }, // Backup Maintenance, not in the guide
  { personKey: 'lz-csm', hireDate: `${year - 3}-01-01` },  // Certified Shift Manager
];
const roster = [
  { key: 'p-gm', personId: 'p-gm', personKey: 'lz-gm', lifelenzPersonKey: 'lz-gm', name: 'Gale Morton', role: 'gm', loc: '3708', jobTitleCode: '00641' },
  { key: 'p-maint', personId: 'p-maint', personKey: 'lz-maint', lifelenzPersonKey: 'lz-maint', name: 'Mo Tran', role: 'manager', loc: '3708', jobTitleCode: '00670' },
  { key: 'p-csm', personId: 'p-csm', personKey: 'lz-csm', lifelenzPersonKey: 'lz-csm', name: 'Cy Shaw', role: 'sm_am_dm', loc: '3708', jobTitleCode: '00647' },
];

let container;
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies, roster, hireDates, onChanged: vi.fn() })); });
  const tab = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eligibility');
  await act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
const click = async (el) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const yearPill = (y) => [...container.querySelectorAll('[data-elig-year] button')].find(b => b.textContent.trim() === String(y));
const rowOf = (name) => [...container.querySelectorAll('div')].filter(d => d.style.display === 'grid' && d.textContent.includes(name)).pop();

beforeEach(() => {
  try { localStorage.clear(); } catch { /* ignore */ }
  applyAutoGrant.mockClear(); saveTimeOffBalance.mockClear(); printReportHTML.mockClear();
  document.body.innerHTML = '';
});

describe('Eligibility Worksheet: grant year', () => {
  it('opens on next year in December, this year otherwise', () => {
    expect(defaultEligibilityYear(new Date(2026, 11, 19))).toBe(2027);
    expect(defaultEligibilityYear(new Date(2027, 0, 2))).toBe(2027);
    expect(defaultEligibilityYear(new Date(2027, 5, 1))).toBe(2027);
  });

  it('someone who started this year shows "Starts next year" this year, and Eligible with holidays next year', async () => {
    await mount();
    await click(yearPill(year));
    expect(rowOf('Gale Morton').textContent).toContain(`Starts ${year + 1}`);
    expect(container.querySelector('[data-elig-rule]').textContent).toMatch(/LifeLenz/);
    expect(container.querySelector('[data-elig-rule]').textContent).toMatch(/calendar year after the hire or promotion date/);
    await click(yearPill(year + 1));
    const gm = rowOf('Gale Morton');
    expect(gm.textContent).toContain('Eligible');
    expect(gm.querySelector('[data-elig-holiday]').textContent).toBe('3 days (auto)');
    // A tier with no holidays shows a dash, not 0.
    expect(rowOf('Cy Shaw').querySelector('[data-elig-holiday]').textContent).toBe('—');
  });

  it('Apply Auto Grants writes the selected year, holidays included', async () => {
    await mount();
    await click(yearPill(year + 1));
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants')));
    expect(applyAutoGrant).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-gm', bucket: 'holiday', year: year + 1, grantedDays: 3 }));
    expect(applyAutoGrant).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-gm', bucket: 'vacation', year: year + 1 }));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-csm', bucket: 'holiday' }));
    expect(applyAutoGrant.mock.calls.every(([a]) => a.year === year + 1)).toBe(true);
  });

  it('Override saves holidays for the selected year', async () => {
    await mount();
    await click(yearPill(year + 1));
    await click([...rowOf('Gale Morton').querySelectorAll('button')].find(b => b.textContent.trim() === 'Override'));
    const hol = container.querySelector('input[aria-label="Holidays"]');
    expect(hol.value).toBe('3');
    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save'));
    expect(saveTimeOffBalance).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-gm', bucket: 'holiday', year: year + 1, grantedDays: 3 }));
  });

  it('Print includes a Holiday column', async () => {
    await mount();
    await click(yearPill(year + 1));
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Print')));
    const arg = printReportHTML.mock.calls[0][0];
    expect(arg.headers).toContain('Holiday');
    const gmRow = arg.rows.find(r => r[0] === 'Gale Morton');
    expect(gmRow[arg.headers.indexOf('Holiday')]).toBe('3 days');
  });
});

describe('Eligibility Worksheet: hide job titles', () => {
  it('lists each job title with its head count; hiding one drops those people from the table, Print and Apply Auto Grants', async () => {
    await mount();
    await click(yearPill(year + 1));
    await click([...container.querySelectorAll('[data-elig-titles] button')].find(b => b.textContent.startsWith('Job titles')));
    const chips = [...container.querySelectorAll('[data-elig-title]')].map(b => b.textContent);
    // Same title names as the Job Title column.
    expect(chips).toEqual(['Backup Maintenance Person (1)', 'Cert. Swing Mgr. (1)', 'General Manager (1)']);
    const maintChip = [...container.querySelectorAll('[data-elig-title]')].find(b => /Maintenance/.test(b.textContent));
    expect(maintChip).toBeTruthy();
    await click(maintChip);
    expect(rowOf('Mo Tran')).toBeUndefined();
    expect(container.textContent).toMatch(/Hiding 1 person/);
    // Remembered in this browser for next time.
    expect(JSON.parse(localStorage.getItem('mf_to_elig_hidden_titles_v1'))).toEqual([maintChip.getAttribute('data-elig-title')]);

    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Print')));
    expect(printReportHTML.mock.calls[0][0].rows.some(r => r[0] === 'Mo Tran')).toBe(false);
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants')));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-maint' }));

    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Show all'));
    expect(rowOf('Mo Tran')).toBeTruthy();
  });
});

describe('Eligibility Worksheet: location scope', () => {
  it('narrowing to a store keeps a supervisor who covers it (no home store of their own)', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const withSup = [...roster,
      { key: 'p-sup', personId: 'p-sup', name: 'Sam Ortiz', role: 'area_supervisor', loc: null, accessibleLocs: ['3708', '6178'] },
      { key: 'p-far', personId: 'p-far', name: 'Far Away', role: 'area_supervisor', loc: null, accessibleLocs: ['6178'] },
    ];
    await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies, roster: withSup, hireDates, onChanged: vi.fn() })); });
    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eligibility'));
    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Custom'));
    await click([...container.querySelectorAll('[role="checkbox"][data-kind="store"]')].find(r => r.textContent.includes('3708')));
    expect(container.textContent).toContain('Sam Ortiz');
    expect(container.textContent).not.toContain('Far Away');
    expect(container.textContent).toContain('Gale Morton');
  });
});

describe('Owners are exempt from allotments; admins are not', () => {
  it('get nothing from a role tier or the org-wide default, and show as Exempt', async () => {
    const { computeAutoGrantEntitlement } = await import('../engine/time-off-grants.js');
    const gm = { label: 'GM', vacationSchedule: [{ weeks: 2, afterYears: 1 }], ptoDaysPerYear: 5, holidaysPerYear: 3 };
    const roleTable = { owner: gm, admin: gm };
    const r = computeAutoGrantEntitlement({ role: 'owner', roleTable, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 5 }, asOfYear: year });
    expect(r).toMatchObject({ eligible: false, reason: 'exempt', vacationDays: 0, ptoDaysPerYear: 0, holidaysPerYear: 0 });
    // Admins keep the package their tier gives them.
    expect(computeAutoGrantEntitlement({ role: 'admin', roleTable, asOfYear: year })).toMatchObject({ eligible: true, vacationDays: 10, ptoDaysPerYear: 5, holidaysPerYear: 3 });
    // An unmapped non-exempt role still gets the org-wide default.
    expect(computeAutoGrantEntitlement({ role: 'manager', fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 5 }, asOfYear: year }).eligible).toBe(true);

    container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const withOwner = [...roster, { key: 'p-own', personId: 'p-own', name: 'Olive Owner', role: 'owner', loc: '3708' }];
    await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies: { ...policies, vacationDaysPerYear: 10, ptoDaysPerYear: 5 }, roster: withOwner, hireDates, onChanged: vi.fn() })); });
    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eligibility'));
    expect(rowOf('Olive Owner').textContent).toContain('Exempt');
    await click([...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply Auto Grants')));
    expect(applyAutoGrant).not.toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-own' }));
  });
});

describe('Eligibility Worksheet: start dates, invite status, newest promotions', () => {
  const rosterX = [
    { key: 'a', personId: 'a', personKey: 'pa', name: 'Ann Account', role: 'gm', loc: '3708', jobTitleCode: '00641' },
    { key: 'i', personId: null, staged: true, invitedAt: '2026-12-18T10:00:00Z', name: 'Ivy Invited', role: 'sm_am_dm', loc: '3708', jobTitleCode: '00647' },
    { key: 'n', personId: null, staged: true, invitedAt: null, name: 'Nat Notyet', role: 'sm_am_dm', loc: '3708', jobTitleCode: '00647' },
  ];
  const profileRosterDates = [{ personId: 'a', hireDate: `${year - 6}-02-01`, jobTitleStartedAt: `${year}-12-10`, jobTitleCode: '00641' }];
  async function mountX() {
    container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(React.createElement(AdminReportsTab, { balances: [], policies, roster: rosterX, hireDates: [], profileRosterDates, onChanged: vi.fn() })); });
    await click([...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eligibility'));
  }
  const pill = label => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === label);

  it('shows Org Start Date and Job Title Start Date as separate columns', async () => {
    await mountX();
    const ann = rowOf('Ann Account');
    expect(ann.querySelector('[data-org-start]').textContent).toMatch(String(year - 6));
    expect(ann.querySelector('[data-title-start]').textContent).toMatch(String(year));
    expect(container.textContent).toContain('Org Start Date');
    expect(container.textContent).toContain('Job Title Start Date');
  });

  it('filters by invite status: signed in, invited, not invited', async () => {
    await mountX();
    await click(pill('Signed in'));
    expect(rowOf('Ann Account')).toBeTruthy(); expect(rowOf('Ivy Invited')).toBeUndefined(); expect(rowOf('Nat Notyet')).toBeUndefined();
    await click(pill('Invited'));
    expect(rowOf('Ivy Invited')).toBeTruthy(); expect(rowOf('Ann Account')).toBeUndefined();
    await click(pill('Not invited'));
    expect(rowOf('Nat Notyet')).toBeTruthy(); expect(rowOf('Ivy Invited')).toBeUndefined();
  });

  it('"Newest title start" puts the most recent promotion first', async () => {
    await mountX();
    await click(pill('Newest title start'));
    const names = [...container.querySelectorAll('[data-title-start]')].map(el => el.parentElement.textContent);
    expect(names[0]).toContain('Ann Account');
  });
});
