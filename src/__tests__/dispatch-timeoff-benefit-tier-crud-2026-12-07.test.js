// @vitest-environment happy-dom
// @ts-nocheck
// Settings > Grant & Carryover "Per-title benefit guide" (owner ask, live, 2026-12-07, off a
// screenshot of the existing read-only table): "let's add ability to manage and create or edit
// and remove categories. include all options you have now." Until this change the per-title
// benefit guide was a hardcoded JS constant (engine/time-off-grants.js's GRANT_TABLE_BY_JOB_CODE)
// -- real and already wired into "Apply Auto Grants", but un-editable from the app. This covers
// both halves: the pure engine helpers that bridge the DB-backed shape to the same lookup the
// auto-grant engine already uses (time-off-grants.test.js already covers the hardcoded-constant
// path end to end; this file covers the NEW DB-backed path without duplicating that), and the
// new CRUD UI (AdminGrantCarryoverTab, src/views/time-off.js) -- add, edit, remove, and the
// read-only-fallback-vs-DB-backed source switch.
import { answerConfirm } from './helpers/confirm.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  scheduleTextOf, jobCodeTableFromTiers, benefitTierSummaryRows,
  computeAutoGrantEntitlement, GRANT_TABLE_BY_JOB_CODE,
} from '../engine/time-off-grants.js';

describe('scheduleTextOf', () => {
  it('renders a single-step schedule', () => {
    expect(scheduleTextOf([{ afterYears: 1, weeks: 2 }])).toBe('2 wks after 1 yr');
  });
  it('renders a stepped schedule, in order, joined by "then"', () => {
    expect(scheduleTextOf([{ afterYears: 1, weeks: 1 }, { afterYears: 5, weeks: 2 }]))
      .toBe('1 wk after 1 yr, then 2 wks after 5 yrs');
  });
  it('pluralizes "1" correctly on both sides (wk/wks, yr/yrs)', () => {
    expect(scheduleTextOf([{ afterYears: 1, weeks: 1 }])).toBe('1 wk after 1 yr');
  });
  it('is empty-safe', () => {
    expect(scheduleTextOf([])).toBe('');
    expect(scheduleTextOf(null)).toBe('');
  });
});

describe('jobCodeTableFromTiers', () => {
  const tiers = [
    { id: 't1', label: 'Shift Lead', jobTitleCodes: ['00900'], vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2 },
    { id: 't2', label: 'Ops Director', jobTitleCodes: ['00010', '00011'], vacationSchedule: [{ afterYears: 1, weeks: 3 }], ptoDaysPerYear: 7 },
  ];

  it('maps every job title code in a tier to the SAME tier entry', () => {
    const table = jobCodeTableFromTiers(tiers);
    expect(table['00010']).toEqual(table['00011']);
    expect(table['00010'].label).toBe('Ops Director');
    expect(table['00010'].ptoDaysPerYear).toBe(7);
  });

  it('is shaped identically to GRANT_TABLE_BY_JOB_CODE entries (label/vacationSchedule/ptoDaysPerYear/holidaysPerYear)', () => {
    const table = jobCodeTableFromTiers(tiers);
    // holidaysPerYear (2026-12-08) defaults to 0 when a tier row carries no such field --
    // Shift Lead isn't GM/Area Supervisor, so 0 is the real, correct answer here, not a stub.
    expect(table['00900']).toEqual({ label: 'Shift Lead', vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2, holidaysPerYear: 0 });
  });

  it('is empty-safe', () => {
    expect(jobCodeTableFromTiers([])).toEqual({});
    expect(jobCodeTableFromTiers(null)).toEqual({});
  });

  it('a code entered as admin whitespace/mixed-case still resolves (trimmed)', () => {
    const table = jobCodeTableFromTiers([{ label: 'X', jobTitleCodes: [' 00123 '], vacationSchedule: [], ptoDaysPerYear: 1 }]);
    expect(table['00123']).toBeDefined();
  });
});

describe('benefitTierSummaryRows', () => {
  it('attaches scheduleText and sorts by label, same ordering grantTableSummary() uses', () => {
    const rows = benefitTierSummaryRows([
      { id: 'b', label: 'Zeta Role', jobTitleCodes: ['1'], vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2 },
      { id: 'a', label: 'Alpha Role', jobTitleCodes: ['2'], vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 3 },
    ]);
    expect(rows.map(r => r.label)).toEqual(['Alpha Role', 'Zeta Role']);
    expect(rows[0].scheduleText).toBe('2 wks after 1 yr');
  });
});

describe('computeAutoGrantEntitlement with a custom jobCodeTable', () => {
  it('resolves a code that is ONLY in the passed table, not in GRANT_TABLE_BY_JOB_CODE at all', () => {
    const customTable = { '00900': { label: 'Shift Lead', vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2 } };
    expect(GRANT_TABLE_BY_JOB_CODE['00900']).toBeUndefined();
    const res = computeAutoGrantEntitlement({ jobTitleCode: '00900', hireDate: '2020-01-01', asOfYear: 2026, jobCodeTable: customTable });
    expect(res.matched).toBe(true);
    expect(res.eligible).toBe(true);
    expect(res.vacationDays).toBe(5);
    expect(res.ptoDaysPerYear).toBe(2);
  });

  it('omitting jobCodeTable still reads the real hardcoded constant (zero behavior change for every existing caller)', () => {
    const res = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2020-01-01', asOfYear: 2026 });
    expect(res.matched).toBe(true);
    expect(res.vacationDays).toBe(5); // Certified Shift Manager: 1 wk = 5 days
  });

  it('an admin-edited table can override an existing real code\'s numbers too', () => {
    const edited = { '00647': { label: 'Certified Shift Manager', vacationSchedule: [{ afterYears: 1, weeks: 3 }], ptoDaysPerYear: 9 } };
    const res = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2020-01-01', asOfYear: 2026, jobCodeTable: edited });
    expect(res.vacationDays).toBe(15);
    expect(res.ptoDaysPerYear).toBe(9);
  });
});

// ── CRUD UI ─────────────────────────────────────────────────────────────────────────────────────
const saveTimeOffBenefitTier = vi.fn().mockResolvedValue({ error: null });
const deleteTimeOffBenefitTier = vi.fn().mockResolvedValue({ error: null });
const saveTimeOffPolicies = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  saveTimeOffPolicies: (...a) => saveTimeOffPolicies(...a),
  saveTimeOffBenefitTier: (...a) => saveTimeOffBenefitTier(...a),
  deleteTimeOffBenefitTier: (...a) => deleteTimeOffBenefitTier(...a),
}));

import { AdminGrantCarryoverTab } from '../views/time-off.js';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

const dbTiers = [
  { id: 'tier-1', label: 'Certified Shift Manager', jobTitleCodes: ['00647'], vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2 },
  { id: 'tier-2', label: 'GM / Area Supervisor (Dept 30)', jobTitleCodes: ['00045', '00641'], vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5 },
];

function findButton(container, text) {
  return [...container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
}

// Setting el.value directly doesn't notify React's own value tracking in jsdom/happy-dom --
// same native-setter workaround this codebase's own tests already use (dispatch-time-off-
// admin-ia-reports-2026-12-06.test.js, command-palette.test.js, et al.) for a controlled input.
function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { vi.clearAllMocks(); });

describe('AdminGrantCarryoverTab: per-title benefit guide source switch', () => {
  it('renders the DB-backed benefitTiers rows when any exist', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: dbTiers }));
    expect(container.textContent).toContain('Certified Shift Manager');
    expect(container.textContent).toContain('GM / Area Supervisor (Dept 30)');
    expect(container.textContent).toContain('JTC 00647');
  });

  it('falls back to the hardcoded benefit-guide constant when benefitTiers is empty', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: [] }));
    // Same 4 real tiers grantTableSummary() produces off GRANT_TABLE_BY_JOB_CODE.
    expect(container.textContent).toContain('Hourly Assistant/Dept Manager');
    expect(container.textContent).toContain('Salaried Assistant Manager');
  });
});

describe('AdminGrantCarryoverTab: add a category', () => {
  it('saves a new tier with parsed JTC codes and a vacation schedule step', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged, benefitTiers: dbTiers }));

    const labelInput = container.querySelector('input[placeholder^="e.g. Certified"]');
    const jtcInput = container.querySelector('input[placeholder^="e.g. 00845"]');
    await act(async () => { setNativeValue(labelInput, 'Shift Lead'); });
    await act(async () => { setNativeValue(jtcInput, '00900, 00901'); });
    await act(async () => { findButton(container, '+ Add Category').dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffBenefitTier).toHaveBeenCalledWith(expect.objectContaining({
      id: undefined, label: 'Shift Lead', jobTitleCodes: ['00900', '00901'],
      vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 0,
    }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('refuses to save with no job title codes entered', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: dbTiers }));
    const labelInput = container.querySelector('input[placeholder^="e.g. Certified"]');
    await act(async () => { setNativeValue(labelInput, 'No Codes Role'); });
    await act(async () => { findButton(container, '+ Add Category').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffBenefitTier).not.toHaveBeenCalled();
    expect(container.textContent).toMatch(/enter at least one job title code/i);
  });

  it('a second vacation step can be added for a stepped tier, e.g. a raise at year 5', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: dbTiers }));
    await act(async () => { findButton(container, '+ Add vacation step (e.g. a raise at year 5)').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const removeStepBtns = [...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Remove step');
    expect(removeStepBtns.length).toBe(2);
  });
});

describe('AdminGrantCarryoverTab: edit a category', () => {
  it('clicking Edit on an existing DB-backed row loads it into the form and saving updates by id', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged, benefitTiers: dbTiers }));
    const editBtns = [...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Edit');
    await act(async () => { editBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Edit category');
    const labelInput = container.querySelector('input[placeholder^="e.g. Certified"]');
    expect(labelInput.value).toBe('Certified Shift Manager');

    await act(async () => { findButton(container, 'Save Changes').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffBenefitTier).toHaveBeenCalledWith(expect.objectContaining({ id: 'tier-1', label: 'Certified Shift Manager' }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('editing a hardcoded-fallback row (no id) stays in "add" mode -- saving creates its first real row rather than erroring', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: [] }));
    const editBtns = [...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Edit');
    await act(async () => { editBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // No real id to edit -- the form is pre-filled from the fallback row, but there is nothing
    // saved yet to call this an "edit" of, so it stays the add form.
    expect(container.textContent).toContain('Add a category');
    await act(async () => { findButton(container, '+ Add Category').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffBenefitTier).toHaveBeenCalledWith(expect.objectContaining({ id: undefined }));
  });
});

describe('AdminGrantCarryoverTab: remove a category', () => {
  it('clicking Remove on a DB-backed row deletes it by id', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged, benefitTiers: dbTiers }));
    const removeBtns = [...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Remove');
    await act(async () => { removeBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(deleteTimeOffBenefitTier).not.toHaveBeenCalled(); // the first tap only asks
    await answerConfirm(true);
    expect(deleteTimeOffBenefitTier).toHaveBeenCalledWith('tier-1');
    expect(onChanged).toHaveBeenCalled();
  });

  it('Remove is disabled for a hardcoded-fallback row that has nothing saved to delete yet', async () => {
    const { container } = await mount(React.createElement(AdminGrantCarryoverTab, { policies: {}, onChanged: vi.fn(), benefitTiers: [] }));
    const removeBtns = [...container.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Remove');
    expect(removeBtns.length).toBeGreaterThan(0);
    for (const b of removeBtns) expect(b.disabled).toBe(true);
    await act(async () => { removeBtns[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(deleteTimeOffBenefitTier).not.toHaveBeenCalled();
  });
});
